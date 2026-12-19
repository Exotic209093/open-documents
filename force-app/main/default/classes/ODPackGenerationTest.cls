/** Document packs from the Generate Document action, REST and ODGenerationService.generateAll. */
@IsTest
private class ODPackGenerationTest {
  private static Document_Pack__c pack(String name, Integer parts) {
    Document_Pack__c p = new Document_Pack__c(
      Name = name,
      Root_Object__c = 'Account',
      Active__c = true
    );
    insert p;
    List<Document_Pack_Item__c> items = new List<Document_Pack_Item__c>();
    for (Integer i = 0; i < parts; i++) {
      Document_Template__c t = ODTestFactory.template(
        name + ' part ' + i,
        'Account',
        '<p>' + i + ' {{Name}}</p>'
      );
      update new Document_Template__c(
        Id = t.Id,
        File_Name_Pattern__c = 'Part ' + i + ' {{Name}}'
      );
      items.add(
        new Document_Pack_Item__c(
          Pack__c = p.Id,
          Template__c = t.Id,
          Order__c = i
        )
      );
    }
    insert items;
    return p;
  }

  private static ODGenerateDocumentAction.Input packInput(
    String packName,
    Id packId,
    Id recordId
  ) {
    ODGenerateDocumentAction.Input i = new ODGenerateDocumentAction.Input();
    i.packName = packName;
    i.packId = packId;
    i.recordId = recordId;
    return i;
  }

  private static Map<String, Object> rest(String body) {
    RestRequest req = new RestRequest();
    req.requestURI = '/services/apexrest/opendocs/v1/generate';
    req.httpMethod = 'POST';
    req.requestBody = Blob.valueOf(body);
    RestContext.request = req;
    RestContext.response = new RestResponse();
    ODGenerateRest.generate();
    Map<String, Object> out = (Map<String, Object>) JSON.deserializeUntyped(
      RestContext.response.responseBody.toString()
    );
    out.put('_status', RestContext.response.statusCode);
    return out;
  }

  @IsTest
  static void actionGeneratesAPackByNameWithOneFilePerPart() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Flow Co');
      insert a;
      Document_Pack__c p = pack('Proposal pack', 3);
      ODTestFactory.FakeRenderer fake = new ODTestFactory.FakeRenderer();
      ODGenerationService.rendererOverride = fake;

      ODGenerateDocumentAction.Output o = ODGenerateDocumentAction.generate(
        new List<ODGenerateDocumentAction.Input>{
          packInput('proposal pack', null, a.Id)
        }
      )[0];

      Assert.isTrue(o.success, o.message);
      Assert.areEqual('Succeeded', o.status);
      Assert.areEqual(3, o.contentDocumentIds.size());
      Assert.areEqual(o.contentDocumentIds[0], o.contentDocumentId);
      Assert.isNotNull(o.generationId);
      Assert.isTrue(
        o.message.startsWith('Pack "Proposal pack": 3 files.'),
        o.message
      );
      Assert.isTrue(o.message.contains('Part 2 Flow Co.pdf'), o.message);
      Assert.areEqual(3, fake.calls);
      List<Document_Generation__c> rows = [
        SELECT Output_File_Id__c, Status__c
        FROM Document_Generation__c
        WHERE Pack__c = :p.Id
        ORDER BY CreatedDate, Id
      ];
      Assert.areEqual(3, rows.size());
      Set<Id> files = new Set<Id>();
      for (Document_Generation__c g : rows) {
        Assert.areEqual('Succeeded', g.Status__c);
        files.add((Id) g.Output_File_Id__c);
      }
      Assert.areEqual(new Set<Id>(o.contentDocumentIds), files);
      Assert.areEqual(
        3,
        [
          SELECT COUNT()
          FROM ContentDocumentLink
          WHERE LinkedEntityId = :a.Id
        ],
        'every part is saved to the record'
      );
    }
  }

  @IsTest
  static void packsAndTemplatesShareOneCallInInputOrder() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Mixed Co');
      insert a;
      Document_Pack__c p = pack('Mixed pack', 2);
      Document_Template__c single = ODTestFactory.template(
        'Single',
        'Account',
        '<p>{{Name}}</p>'
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      ODGenerateDocumentAction.Input t = new ODGenerateDocumentAction.Input();
      t.templateId = single.Id;
      t.recordId = a.Id;
      ODGenerateDocumentAction.Input both = packInput(null, p.Id, a.Id);
      both.templateName = 'Single';

      Integer q0 = Limits.getQueries();
      List<ODGenerateDocumentAction.Output> outs = ODGenerateDocumentAction.generate(
        new List<ODGenerateDocumentAction.Input>{
          packInput(null, p.Id, a.Id),
          both,
          t,
          packInput('Mixed pack', null, a.Id)
        }
      );
      Integer queries = Limits.getQueries() - q0;

      Assert.areEqual(4, outs.size());
      Assert.areEqual(2, outs[0].contentDocumentIds.size(), outs[0].message);
      Assert.isFalse(outs[1].success);
      Assert.areEqual('INVALID_REQUEST', outs[1].errorCode);
      Assert.areEqual('Give a template or a pack, not both.', outs[1].message);
      Assert.isTrue(outs[2].success, outs[2].message);
      Assert.areEqual(1, outs[2].contentDocumentIds.size());
      Assert.areEqual(outs[2].contentDocumentId, outs[2].contentDocumentIds[0]);
      Assert.areEqual(2, outs[3].contentDocumentIds.size(), outs[3].message);
      Assert.isTrue(queries <= 12, 'one pass for every input: ' + queries);
    }
  }

  @IsTest
  static void packErrorsAreReadable() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Error Co');
      insert a;
      Contact c = new Contact(LastName = 'Wrong', AccountId = a.Id);
      insert c;
      Document_Pack__c off = pack('Off pack', 1);
      off.Active__c = false;
      update off;
      Document_Pack__c ok = pack('Good pack', 1);
      Document_Pack__c empty = new Document_Pack__c(
        Name = 'Empty pack',
        Root_Object__c = 'Account',
        Active__c = true
      );
      insert empty;
      ODGenerateDocumentAction.Input mailed = packInput(null, ok.Id, a.Id);
      mailed.emailTo = new List<String>{ 'a@example.com' };

      List<ODGenerateDocumentAction.Output> outs = ODGenerateDocumentAction.generate(
        new List<ODGenerateDocumentAction.Input>{
          packInput(null, off.Id, a.Id),
          packInput(null, ok.Id, c.Id),
          packInput('No such pack', null, a.Id),
          packInput(null, empty.Id, a.Id),
          mailed
        }
      );

      Assert.areEqual('TEMPLATE_INACTIVE', outs[0].errorCode);
      Assert.areEqual('Pack "Off pack" is not active.', outs[0].message);
      Assert.areEqual('WRONG_OBJECT', outs[1].errorCode);
      Assert.areEqual(
        'Pack "Good pack" is for Account records, not Contact.',
        outs[1].message
      );
      Assert.areEqual('TEMPLATE_NOT_FOUND', outs[2].errorCode);
      Assert.isTrue(outs[2].message.contains('No such pack'), outs[2].message);
      Assert.areEqual('NO_PUBLISHED_VERSION', outs[3].errorCode);
      Assert.areEqual('INVALID_REQUEST', outs[4].errorCode);
      for (ODGenerateDocumentAction.Output o : outs) {
        Assert.isFalse(o.success);
        Assert.areEqual('Failed', o.status);
        Assert.isTrue(o.contentDocumentIds.isEmpty());
      }
      Assert.areEqual(0, [SELECT COUNT() FROM Document_Generation__c]);
    }
  }

  @IsTest
  static void aFailedPartFailsThePackAndKeepsTheSavedFiles() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Partial Co');
      insert a;
      Document_Pack__c p = pack('Partial pack', 2);
      Document_Pack_Item__c second = [
        SELECT Template__c
        FROM Document_Pack_Item__c
        WHERE Pack__c = :p.Id AND Order__c = 1
      ];
      update new Document_Template__c(
        Id = second.Template__c,
        Active__c = false
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      ODGenerationService.Request r = new ODGenerationService.Request();
      r.packId = p.Id;
      r.recordId = a.Id;

      ODGenerationService.Result res = ODGenerationService.generate(r);

      Assert.isFalse(res.success);
      Assert.areEqual('Failed', res.status);
      Assert.areEqual('TEMPLATE_INACTIVE', res.errorCode);
      Assert.isTrue(
        res.message.startsWith('Pack "Partial pack": 1 of 2 files saved.'),
        res.message
      );
      Assert.areEqual(1, res.contentDocumentIds.size());
      Assert.areEqual(2, res.parts.size());
      Assert.isTrue(res.parts[0].success);
      Assert.isFalse(res.parts[1].success);
    }
  }

  @IsTest
  static void restGeneratesAPackByIdOrName() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Rest Co');
      insert a;
      Document_Pack__c p = pack('Rest pack', 2);
      Document_Template__c t = ODTestFactory.template(
        'Rest single',
        'Account',
        '<p>{{Name}}</p>'
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();

      Map<String, Object> byId = rest(
        '{"packId":"' + p.Id + '","recordId":"' + a.Id + '"}'
      );
      Assert.areEqual(200, byId.get('_status'), String.valueOf(byId));
      Assert.areEqual(
        2,
        ((List<Object>) byId.get('contentDocumentIds')).size()
      );
      Assert.areEqual(2, ((List<Object>) byId.get('parts')).size());
      Assert.areEqual(
        ((List<Object>) byId.get('contentDocumentIds'))[0],
        byId.get('contentDocumentId')
      );

      Map<String, Object> byName = rest(
        '{"packName":"Rest pack","recordId":"' + a.Id + '"}'
      );
      Assert.areEqual(200, byName.get('_status'), String.valueOf(byName));

      Map<String, Object> both = rest(
        '{"packName":"Rest pack","templateId":"' +
          t.Id +
          '","recordId":"' +
          a.Id +
          '"}'
      );
      Assert.areEqual(400, both.get('_status'));
      Assert.areEqual('INVALID_REQUEST', both.get('errorCode'));

      Map<String, Object> missing = rest(
        '{"packName":"Nope","recordId":"' + a.Id + '"}'
      );
      Assert.areEqual(404, missing.get('_status'));

      Map<String, Object> single = rest(
        '{"templateId":"' + t.Id + '","recordId":"' + a.Id + '"}'
      );
      Assert.areEqual(200, single.get('_status'));
      Assert.isFalse(single.containsKey('parts'), 'templates have no parts');
    }
  }

  @IsTest
  static void packsUseTheHostedRendererWhenConfigured() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Hosted Co');
      insert a;
      Document_Pack__c p = pack('Hosted pack', 2);
      ODSettings.testOverride = ODTestFactory.hostedSettings();
      Test.setMock(HttpCalloutMock.class, new ODTestFactory.HostedMock());

      Test.startTest();
      List<ODGenerationService.Result> rs = ODGenerationService.generatePack(
        p.Id,
        a.Id
      );
      Test.stopTest();

      Assert.areEqual(2, rs.size());
      for (ODGenerationService.Result r : rs) {
        Assert.isTrue(r.success, r.message);
      }
      for (Document_Generation__c g : [
        SELECT Renderer__c
        FROM Document_Generation__c
        WHERE Pack__c = :p.Id
      ]) {
        Assert.areEqual('Hosted', g.Renderer__c);
      }
    }
  }
}
