@IsTest
private class ODTemplateControllerWordTest {
  private static String base64(Blob b) {
    return EncodingUtil.base64Encode(b);
  }

  private static String errorOf(Exception e) {
    return e.getMessage();
  }

  @IsTest
  static void uploadStoresTheFileAndRefusesAnUnsafeOne() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = ODDocxTestData.wordTemplate(
        'Letter',
        'Account',
        null,
        'Draft'
      );
      Id vid = ODDocxTestData.versionId(t.Id);
      Id cvId = ODTemplateController.saveSourceDocx(
        vid,
        'letter.docx',
        base64(ODDocxTestData.accountLetter())
      );
      ContentVersion cv = [
        SELECT ContentDocumentId
        FROM ContentVersion
        WHERE Id = :cvId
      ];
      Assert.areEqual(
        String.valueOf(cv.ContentDocumentId),
        [
          SELECT Source_Docx_Id__c
          FROM Document_Template_Version__c
          WHERE Id = :vid
        ]
        .Source_Docx_Id__c
      );

      Map<String, String> macro = new Map<String, String>{
        ODDocxPackage.DOCUMENT_PART => ODDocxTestData.document(
          ODDocxTestData.para('{{Name}}')
        ),
        'word/vbaProject.bin' => 'macro'
      };
      try {
        ODTemplateController.saveSourceDocx(
          vid,
          'macro.docx',
          base64(ODDocxTestData.docx(macro))
        );
        Assert.fail('a file with macros is refused');
      } catch (AuraHandledException e) {
        Assert.isTrue(
          errorOf(e).contains('can\'t be used as a template'),
          errorOf(e)
        );
        Assert.isTrue(errorOf(e).contains('macros'), errorOf(e));
      }
      try {
        ODTemplateController.saveSourceDocx(
          vid,
          'x.docx',
          base64(Blob.valueOf('not a zip'))
        );
        Assert.fail('a file that is not a Word document is refused');
      } catch (AuraHandledException e) {
        Assert.isTrue(errorOf(e).contains('not a Word document'), errorOf(e));
      }
      Assert.areEqual(
        1,
        [
          SELECT COUNT()
          FROM ContentVersion
          WHERE ContentDocumentId = :cv.ContentDocumentId
        ],
        'refused files are not saved'
      );
    }
  }

  @IsTest
  static void validateWordReturnsTheFindings() {
    System.runAs(ODTestFactory.adminUser()) {
      Blob bad = ODDocxTestData.docx(
        ODDocxTestData.para('Hello {{Nope__c}}') +
          ODDocxTestData.para('{{#if Phone}}') +
          ODDocxTestData.para('Phone')
      );
      Document_Template__c t = ODDocxTestData.wordTemplate(
        'Broken',
        'Account',
        bad,
        'Draft'
      );
      List<ODDocxLint.Finding> found = ODTemplateController.validateWord(
        ODDocxTestData.versionId(t.Id)
      );
      Set<String> codes = new Set<String>();
      for (ODDocxLint.Finding f : found) {
        codes.add(f.severity + ':' + f.code);
      }
      Assert.isTrue(
        codes.contains('warning:UNKNOWN_FIELD'),
        String.valueOf(codes)
      );
      Assert.isTrue(
        codes.contains('error:BLOCK_NOT_CLOSED'),
        String.valueOf(codes)
      );

      Document_Template__c good = ODDocxTestData.wordTemplate(
        'Good',
        'Account',
        ODDocxTestData.accountLetter(),
        'Draft'
      );
      Assert.areEqual(
        0,
        ODTemplateController.validateWord(ODDocxTestData.versionId(good.Id))
          .size()
      );

      Document_Template__c empty = ODDocxTestData.wordTemplate(
        'No file',
        'Account',
        null,
        'Draft'
      );
      try {
        ODTemplateController.validateWord(ODDocxTestData.versionId(empty.Id));
        Assert.fail('no file');
      } catch (AuraHandledException e) {
        Assert.isTrue(
          errorOf(e).contains(ODTemplateController.NO_WORD_FILE),
          errorOf(e)
        );
      }
      Document_Template__c html = ODTestFactory.draftTemplate(
        'Html',
        'Account',
        '<p>{{Name}}</p>'
      );
      try {
        ODTemplateController.validateWord(ODDocxTestData.versionId(html.Id));
        Assert.fail('not a Word template');
      } catch (AuraHandledException e) {
        Assert.isTrue(
          errorOf(e).contains(ODTemplateController.NOT_WORD_TEMPLATE),
          errorOf(e)
        );
      }
    }
  }

  @IsTest
  static void publishRefusesAnErrorOrAMissingFile() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = ODDocxTestData.wordTemplate(
        'Broken',
        'Account',
        ODDocxTestData.docx(ODDocxTestData.para('{{#each Contacts}}')),
        'Draft'
      );
      Id vid = ODDocxTestData.versionId(t.Id);
      try {
        ODTemplateController.publish(vid);
        Assert.fail('an error finding blocks publishing');
      } catch (AuraHandledException e) {
        Assert.isTrue(
          errorOf(e).contains(ODTemplateController.PUBLISH_ERRORS),
          errorOf(e)
        );
        Assert.isTrue(errorOf(e).contains('{{#each Contacts}}'), errorOf(e));
        Assert.isTrue(errorOf(e).contains('(Body)'), errorOf(e));
      }
      Assert.areEqual(
        'Draft',
        [SELECT Status__c FROM Document_Template_Version__c WHERE Id = :vid]
        .Status__c
      );

      Document_Template__c empty = ODDocxTestData.wordTemplate(
        'No file',
        'Account',
        null,
        'Draft'
      );
      try {
        ODTemplateController.publish(ODDocxTestData.versionId(empty.Id));
        Assert.fail('no file');
      } catch (AuraHandledException e) {
        Assert.isTrue(
          errorOf(e).contains(ODTemplateController.NO_WORD_FILE),
          errorOf(e)
        );
      }
    }
  }

  @IsTest
  static void publishStoresTheQueryTreeOfTheFile() {
    System.runAs(ODTestFactory.adminUser()) {
      Blob docx = ODDocxTestData.docx(
        ODDocxTestData.para('Dear {{Name}} {{Nope__c}}') +
          '<w:tbl><w:tr>' +
          ODDocxTestData.cell('{{#each Contacts}}{{LastName}}{{/each}}') +
          '</w:tr></w:tbl>'
      );
      Document_Template__c t = ODDocxTestData.wordTemplate(
        'Letter',
        'Account',
        docx,
        'Draft'
      );
      update new Document_Template__c(
        Id = t.Id,
        File_Name_Pattern__c = 'Letter {{AccountNumber}}'
      );
      Id vid = ODDocxTestData.versionId(t.Id);
      ODTemplateController.PublishResult r = ODTemplateController.publishVersion(
        vid
      );
      Assert.areEqual(vid, r.versionId);
      Document_Template_Version__c v = [
        SELECT Status__c, Query_Tree__c, Published_By__c
        FROM Document_Template_Version__c
        WHERE Id = :vid
      ];
      Assert.areEqual('Published', v.Status__c);
      Assert.areEqual(UserInfo.getUserId(), v.Published_By__c);
      ODQueryPlanner.Plan plan = (ODQueryPlanner.Plan) JSON.deserialize(
        v.Query_Tree__c,
        ODQueryPlanner.Plan.class
      );
      Assert.areEqual('Account', plan.objectName);
      String tree = v.Query_Tree__c;
      Assert.isTrue(tree.contains('Contacts'), tree);
      Assert.isTrue(tree.contains('LastName'), tree);
      Assert.isTrue(
        tree.contains('AccountNumber'),
        'file name pattern: ' + tree
      );
      Assert.areEqual(
        vid,
        [SELECT Active_Version__c FROM Document_Template__c WHERE Id = :t.Id]
        .Active_Version__c
      );
      Assert.areEqual(1, r.warnings.size(), String.valueOf(r.warnings));
      Assert.areEqual(ODDocxLint.CODE_UNKNOWN_FIELD, r.warnings[0].feature);
      Assert.areEqual(ODTemplateController.WORD_SOURCE, r.warnings[0].source);
      Assert.isTrue(
        r.warnings[0].message.contains('Nope__c'),
        r.warnings[0].message
      );
    }
  }

  @IsTest
  static void saveDraftIgnoresHtmlAndCssOfAWordTemplate() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c t = ODDocxTestData.wordTemplate(
        'Letter',
        'Account',
        ODDocxTestData.accountLetter(),
        'Published'
      );
      ODTemplateController.DraftSaveResult saved = ODTemplateController.saveDraft(
        t.Id,
        '<p>{{Name}}</p>',
        'p { color: red; }',
        null
      );
      Document_Template_Version__c v = [
        SELECT Status__c, Body_Html__c, Css__c, Version_Number__c
        FROM Document_Template_Version__c
        WHERE Id = :saved.id
      ];
      Assert.areEqual('Draft', v.Status__c);
      Assert.areEqual(2, v.Version_Number__c);
      Assert.isNull(v.Body_Html__c);
      Assert.isNull(v.Css__c);
      ODTemplateController.saveDraft(t.Id, '<p>again</p>', 'x', null);
      v = [
        SELECT Body_Html__c, Css__c
        FROM Document_Template_Version__c
        WHERE Id = :saved.id
      ];
      Assert.isNull(v.Body_Html__c);
      Assert.isNull(v.Css__c);
    }
  }
}
