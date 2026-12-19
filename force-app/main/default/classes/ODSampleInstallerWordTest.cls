/**
 * Word samples in ODSampleInstaller: installed as published Word templates with their file, left
 * out of the Template Studio sample list, and the shipped Word sample generates a Word file.
 */
@IsTest
private class ODSampleInstallerWordTest {
  private static final String WORD_SAMPLE = 'Opportunity Proposal (Word)';

  private static String sampleJson(Blob docx) {
    return JSON.serialize(
      new List<Map<String, Object>>{
        new Map<String, Object>{
          'name' => 'Word Letter',
          'templateType' => 'Word',
          'rootObject' => 'Account',
          'description' => 'Letter',
          'fileNamePattern' => 'Letter {{Name}}',
          'docxBase64' => EncodingUtil.base64Encode(docx)
        },
        new Map<String, Object>{
          'name' => 'Not Word',
          'templateType' => 'Word',
          'rootObject' => 'Account',
          'docxBase64' => EncodingUtil.base64Encode(Blob.valueOf('not a zip'))
        },
        new Map<String, Object>{
          'name' => 'No File',
          'templateType' => 'Word',
          'rootObject' => 'Account'
        },
        new Map<String, Object>{
          'name' => 'Html Card',
          'templateType' => 'HTML',
          'rootObject' => 'Account',
          'bodyHtml' => '<h1>{{Name}}</h1>'
        }
      }
    );
  }

  @IsTest
  static void installsAWordSampleAsAPublishedWordTemplate() {
    System.runAs(ODTestFactory.adminUser()) {
      ODSampleInstaller.overrideJson = sampleJson(
        ODDocxTestData.accountLetter()
      );
      ODSampleInstaller.InstallResult r = ODSampleInstaller.installSamples();

      Assert.areEqual(2, r.created, String.valueOf(r.skipped));
      Assert.areEqual(
        new List<String>{ 'Html Card', 'Word Letter' },
        r.createdNames
      );
      String skipped = String.join(r.skipped, '\n');
      Assert.isTrue(skipped.contains('Not Word: '), skipped);
      Assert.isTrue(
        skipped.contains('No File: missing name or Word file.'),
        skipped
      );
      Assert.areEqual(
        0,
        [SELECT COUNT() FROM Document_Template__c WHERE Name = 'Not Word'],
        'a sample that fails leaves nothing behind'
      );

      Document_Template__c t = [
        SELECT
          Template_Type__c,
          Output_Format__c,
          File_Name_Pattern__c,
          Active_Version__r.Status__c,
          Active_Version__r.Source_Docx_Id__c,
          Active_Version__r.Query_Tree__c
        FROM Document_Template__c
        WHERE Name = 'Word Letter'
      ];
      Assert.areEqual(ODMergeService.TEMPLATE_TYPE_WORD, t.Template_Type__c);
      Assert.areEqual(ODMergeService.FORMAT_DOCX, t.Output_Format__c);
      Assert.areEqual('Published', t.Active_Version__r.Status__c);
      Assert.isNotNull(t.Active_Version__r.Source_Docx_Id__c);
      Assert.isTrue(
        t.Active_Version__r.Query_Tree__c.contains('Contacts'),
        t.Active_Version__r.Query_Tree__c
      );

      ODSampleInstaller.InstallResult again = ODSampleInstaller.installSamples();
      Assert.areEqual(0, again.created);
      Assert.isTrue(
        String.join(again.skipped, ' ')
          .contains('Word Letter: already installed'),
        String.valueOf(again.skipped)
      );
    }
  }

  @IsTest
  static void studioSampleListLeavesWordSamplesOut() {
    System.runAs(ODTestFactory.adminUser()) {
      ODSampleInstaller.overrideJson = sampleJson(
        ODDocxTestData.accountLetter()
      );
      List<String> names = new List<String>();
      for (ODSampleInstaller.SampleInfo s : ODSampleInstaller.listSamples()) {
        names.add(s.name);
      }
      Assert.areEqual(new List<String>{ 'Html Card' }, names);
      try {
        ODSampleInstaller.createFromSample('Word Letter', null);
        Assert.fail('a Word sample is not offered to Template Studio');
      } catch (AuraHandledException e) {
        Assert.isTrue(e.getMessage().contains('was not found'), e.getMessage());
      }
      Assert.isTrue(ODSampleInstaller.sampleNames().contains('Word Letter'));
    }
  }

  /** The shipped Word sample, alone, from the odSamples static resource. */
  private static String shippedWordSample() {
    StaticResource r = [
      SELECT Body
      FROM StaticResource
      WHERE Name = :ODSampleInstaller.RESOURCE_NAME
      ORDER BY NamespacePrefix NULLS FIRST
      LIMIT 1
    ];
    for (Object o : (List<Object>) JSON.deserializeUntyped(r.Body.toString())) {
      Map<String, Object> s = (Map<String, Object>) o;
      if (s.get('name') == WORD_SAMPLE) {
        return JSON.serialize(new List<Object>{ s });
      }
    }
    Assert.fail(WORD_SAMPLE + ' is missing from odSamples.');
    return null;
  }

  /** The XML parts of a package, as text (the logo picture is left out). */
  private static Map<String, String> xmlParts(Blob archive) {
    Compression.ZipReader reader = new Compression.ZipReader(archive);
    Map<String, String> out = new Map<String, String>();
    for (Compression.ZipEntry e : reader.getEntries()) {
      if (e.getName().endsWith('.xml')) {
        out.put(e.getName(), reader.extract(e).toString());
      }
    }
    return out;
  }

  @IsTest
  static void shippedWordSampleGeneratesAProposal() {
    Id book = Test.getStandardPricebookId();
    List<Product2> products = new List<Product2>{
      new Product2(Name = 'Widget', IsActive = true),
      new Product2(Name = 'Support', IsActive = true)
    };
    insert products;
    List<PricebookEntry> entries = new List<PricebookEntry>();
    for (Product2 p : products) {
      entries.add(
        new PricebookEntry(
          Pricebook2Id = book,
          Product2Id = p.Id,
          UnitPrice = 100,
          IsActive = true
        )
      );
    }
    insert entries;

    System.runAs(ODTestFactory.adminUser()) {
      ODSampleInstaller.overrideJson = shippedWordSample();
      ODSampleInstaller.InstallResult r = ODSampleInstaller.installSamples();
      Assert.areEqual(1, r.created, String.valueOf(r.skipped));
      Id templateId = [
        SELECT Id
        FROM Document_Template__c
        WHERE Name = :WORD_SAMPLE
      ]
      .Id;

      Account a = new Account(Name = 'Acme');
      insert a;
      Opportunity o = new Opportunity(
        Name = 'Acme Expansion',
        AccountId = a.Id,
        StageName = 'Prospecting',
        CloseDate = Date.newInstance(2027, 3, 1),
        Pricebook2Id = book
      );
      insert o;
      insert new List<OpportunityLineItem>{
        new OpportunityLineItem(
          OpportunityId = o.Id,
          PricebookEntryId = entries[0].Id,
          Quantity = 3,
          UnitPrice = 100
        ),
        new OpportunityLineItem(
          OpportunityId = o.Id,
          PricebookEntryId = entries[1].Id,
          Quantity = 1,
          UnitPrice = 250
        )
      };

      ODGenerationService.Request req = new ODGenerationService.Request();
      req.templateId = templateId;
      req.recordId = o.Id;
      ODGenerationService.Result res = ODGenerationService.generate(req);
      Assert.areEqual('Succeeded', res.status, res.message);

      ContentVersion cv = [
        SELECT PathOnClient, VersionData
        FROM ContentVersion
        WHERE Id = :res.contentVersionId
      ];
      Assert.areEqual('Proposal - Acme Expansion.docx', cv.PathOnClient);
      Map<String, String> parts = xmlParts(cv.VersionData);
      String body = ODDocxTestData.text(parts.get(ODDocxPackage.DOCUMENT_PART));
      Assert.isTrue(body.contains('Dear Acme team,|'), body);
      Assert.isTrue(body.contains('|Widget|3|'), body);
      Assert.isTrue(body.contains('|Support|1|'), body);
      Assert.isFalse(body.contains('No products have been added'), body);
      Assert.isFalse(body.contains('About this proposal'), body);
      Assert.isFalse(body.contains('{{'), body);
      String doc = parts.get(ODDocxPackage.DOCUMENT_PART);
      Assert.areEqual(
        4,
        doc.countMatches('<w:tr>'),
        'header row, one row per line item and the total row'
      );
      Assert.isTrue(
        ODDocxTestData.text(parts.get('word/header1.xml'))
          .contains('Proposal Acme Expansion'),
        parts.get('word/header1.xml')
      );
      Assert.isTrue(
        parts.get('word/footer1.xml').contains('NUMPAGES'),
        'page number fields are kept'
      );
    }
  }
}
