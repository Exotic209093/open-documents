@IsTest
private class ODContentBlocksTest {
  /** Inserts a content block with one published version. */
  private static Document_Template__c block(String name, String body) {
    Document_Template__c t = new Document_Template__c(
      Name = name,
      Template_Type__c = ODContentBlocks.TEMPLATE_TYPE_BLOCK
    );
    insert t;
    publishBlockVersion(t, body, 1);
    return t;
  }

  private static void publishBlockVersion(
    Document_Template__c t,
    String body,
    Integer versionNumber
  ) {
    Document_Template_Version__c v = new Document_Template_Version__c(
      Template__c = t.Id,
      Version_Number__c = versionNumber,
      Status__c = 'Published',
      Body_Html__c = body
    );
    insert v;
    t.Active_Version__c = v.Id;
    update t;
  }

  private static Id versionOf(Document_Template__c t) {
    return [
      SELECT Active_Version__c
      FROM Document_Template__c
      WHERE Id = :t.Id
    ]
    .Active_Version__c;
  }

  @IsTest
  static void compilerRecordsIncludesAndRejectsBadNames() {
    ODTemplateCompiler.Template t = ODTemplateCompiler.compile(
      '<p>{{> Standard_Terms}}</p>\n{{~> Footer2 ~}}'
    );
    Assert.areEqual(0, t.errors.size(), String.valueOf(t.errors));
    Assert.areEqual(2, t.includes.size());
    Assert.areEqual('Standard_Terms', t.includes[0].name);
    Assert.areEqual(3, t.includes[0].offset);
    Assert.areEqual(23, t.includes[0].endOffset);
    Assert.areEqual('Footer2', t.includes[1].name);

    t = ODTemplateCompiler.compile('<p>\n  {{> 1 terms}}</p>');
    Assert.areEqual(1, t.errors.size());
    Assert.areEqual(2, t.errors[0].line);
    Assert.areEqual(3, t.errors[0].column);
    Assert.isTrue(t.errors[0].message.contains('block name'));
  }

  @IsTest
  static void mergesBlocksInTheIncludingContext() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = ODTestFactory.accountWithContacts('Acme', 2);
      // Name with a space, matched by _ and without regard to case; fields inside the block are
      // planned with the template's fields, in the context of the tag.
      block('Standard Terms', '<p>Terms for {{Name}}, phone {{Phone}}.</p>');
      block('Contact Line', '<li>{{LastName}} of {{../Name}}</li>');
      Document_Template__c t = ODTestFactory.template(
        'Quote',
        'Account',
        '<h1>Quote</h1>{{> standard_terms}}<ul>{{#each Contacts}}{{> Contact_Line}}{{/each}}</ul>'
      );
      ODMergeService.MergeResult r = ODMergeService.mergeVersion(
        versionOf(t),
        a.Id
      );
      Assert.isTrue(
        r.html.contains('<p>Terms for Acme, phone 0123.</p>'),
        r.html
      );
      Assert.isTrue(r.html.contains('<li>Contact 0 of Acme</li>'), r.html);
      Assert.isTrue(r.html.contains('<li>Contact 1 of Acme</li>'), r.html);
      Assert.isFalse(r.html.contains('{{'), r.html);
    }
  }

  @IsTest
  static void publishingABlockChangesEveryTemplateThatIncludesIt() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = ODTestFactory.accountWithContacts('Acme', 0);
      Document_Template__c b = block('Footer', '<p>Old footer</p>');
      // The draft of a block is checked and published through the controller like any template.
      Document_Template_Version__c draft = new Document_Template_Version__c(
        Template__c = b.Id,
        Version_Number__c = 2,
        Status__c = 'Draft',
        Body_Html__c = '<p>New footer for {{Name}}</p>'
      );
      insert draft;
      Document_Template__c t = ODTestFactory.template(
        'Letter',
        'Account',
        '<p>Hello</p>{{> Footer}}'
      );
      Id tv = versionOf(t);
      Assert.isTrue(
        ODMergeService.mergeVersion(tv, a.Id).html.contains('Old footer')
      );

      ODTemplateController.PublishResult pr = ODTemplateController.publishVersion(
        draft.Id
      );
      Assert.areEqual(draft.Id, pr.versionId);
      Assert.isNull(
        [
          SELECT Query_Tree__c
          FROM Document_Template_Version__c
          WHERE Id = :draft.Id
        ]
        .Query_Tree__c,
        'A block has no plan of its own'
      );
      ODContentBlocks.clearCache();
      String html = ODMergeService.mergeVersion(tv, a.Id).html;
      Assert.isTrue(html.contains('<p>New footer for Acme</p>'), html);
      Assert.isFalse(html.contains('Old footer'), html);
    }
  }

  @IsTest
  static void cyclesAreErrorsWithLineAndColumn() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c a = block('A', '<p>a</p>{{> B}}');
      block('B', '<p>b</p>{{> A}}');
      Document_Template__c t = ODTestFactory.draftTemplate(
        'Uses A',
        'Account',
        '<p>x</p>'
      );
      ODTemplateController.ValidationResult r = ODTemplateController.validate(
        '<p>x</p>\n  {{> A}}',
        null,
        t.Id
      );
      Assert.isFalse(r.valid);
      Assert.areEqual(1, r.errors.size(), String.valueOf(r.errors));
      Assert.areEqual(2, r.errors[0].line);
      Assert.areEqual(3, r.errors[0].column);
      Assert.areEqual(
        'Block "A" includes itself: A > B > A.',
        r.errors[0].message
      );

      // A block's own draft that includes itself is a cycle before it is published.
      r = ODTemplateController.validate('<p>{{> a}}</p>', null, a.Id);
      Assert.isFalse(r.valid);
      Assert.areEqual('Block "A" includes itself: A > a.', r.errors[0].message);
      Assert.areEqual(1, r.errors[0].line);
      Assert.areEqual(4, r.errors[0].column);
    }
  }

  @IsTest
  static void missingBlocksBlockPublishingButNotGenerating() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = ODTestFactory.accountWithContacts('Acme', 0);
      Document_Template__c t = ODTestFactory.draftTemplate(
        'Letter',
        'Account',
        '<p>Hi {{Name}}</p>{{> Nowhere}}'
      );
      Id draftId = [
        SELECT Id
        FROM Document_Template_Version__c
        WHERE Template__c = :t.Id
      ]
      .Id;
      try {
        ODTemplateController.publishVersion(draftId);
        Assert.fail('Publishing should fail');
      } catch (AuraHandledException e) {
        Assert.isTrue(
          e.getMessage().contains('No published block is named "Nowhere".'),
          e.getMessage()
        );
      }
      // A published template whose block was removed later still generates, with a warning.
      Document_Template__c p = ODTestFactory.template(
        'Published',
        'Account',
        '<p>Hi {{Name}}</p>{{> Nowhere}}'
      );
      ODMergeService.MergeResult r = ODMergeService.mergeVersion(
        versionOf(p),
        a.Id
      );
      Assert.isTrue(r.html.contains('<p>Hi Acme</p>'), r.html);
      Assert.isTrue(
        String.join(r.warnings, '\n')
          .contains(
            'Line 1, column 19: No published block is named "Nowhere".'
          ),
        String.valueOf(r.warnings)
      );
    }
  }

  @IsTest
  static void reportsDuplicateInvalidAndTooDeepBlocks() {
    System.runAs(ODTestFactory.adminUser()) {
      block('Twin', '<p>1</p>');
      block('Twin', '<p>2</p>');
      block('Broken', '{{#if Name}}open');
      block('L1', '{{> L2}}');
      block('L2', '{{> L3}}');
      block('L3', '{{> L4}}');
      block('L4', '{{> L5}}');
      block('L5', '{{> L6}}');
      block('L6', 'deep');
      String src = '{{> Twin}}\n{{> Broken}}\n{{> L1}}\n{{> L2}}';
      ODContentBlocks.Expansion ex = ODContentBlocks.expand(
        src,
        ODTemplateCompiler.compile(src),
        null
      );
      Assert.areEqual(3, ex.errors.size(), String.valueOf(ex.errors));
      Assert.isTrue(ex.errors[0].message.startsWith('More than one block'));
      Assert.areEqual(1, ex.errors[0].line);
      Assert.isTrue(
        ex.errors[1].message.startsWith('Block "Broken" has template errors.')
      );
      Assert.areEqual(2, ex.errors[1].line);
      Assert.isTrue(
        ex.errors[2].message.startsWith('Blocks are nested more than 5 deep'),
        ex.errors[2].message
      );
      Assert.areEqual(3, ex.errors[2].line);
      // Five levels from L2 are fine.
      Assert.isTrue(ex.body.endsWith('\ndeep'), ex.body);
      Assert.areEqual(6, ex.versions.size(), String.valueOf(ex.versions));
    }
  }

  @IsTest
  static void aFooterInABlockRepeatsOnEveryPage() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = ODTestFactory.accountWithContacts('Acme', 0);
      block(
        'Page Footer',
        '<div class="od-footer">Page <span class="od-page"></span></div>'
      );
      Document_Template__c t = ODTestFactory.template(
        'Letter',
        'Account',
        '<p>{{Name}}</p>{{> Page_Footer}}'
      );
      String html = ODMergeService.mergeVersion(versionOf(t), a.Id).html;
      // The native renderer's running footer CSS is added for a footer that only a block has.
      Assert.isTrue(html.contains('@bottom-center'), html);
      Assert.isTrue(html.contains('position: running(odFooter)'), html);
    }
  }

  @IsTest
  static void aPublishedTemplateWithBlocksDoesNotUseItsStoredPlan() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = ODTestFactory.accountWithContacts('Acme', 0);
      block('Phone Line', '<p>Phone {{Phone}}</p>');
      Document_Template__c t = ODTestFactory.draftTemplate(
        'Letter',
        'Account',
        '<p>{{Name}}</p>{{> Phone_Line}}'
      );
      Id draftId = [
        SELECT Id
        FROM Document_Template_Version__c
        WHERE Template__c = :t.Id
      ]
      .Id;
      ODTemplateController.publishVersion(draftId);
      // Published through the controller, so the version has a stored plan without Phone.
      Assert.isNotNull(
        [
          SELECT Query_Tree__c
          FROM Document_Template_Version__c
          WHERE Id = :draftId
        ]
        .Query_Tree__c
      );
      String html = ODMergeService.mergeVersion(draftId, a.Id).html;
      Assert.isTrue(html.contains('<p>Phone 0123</p>'), html);
    }
  }

  @IsTest
  static void anOpenDocumentsUserMergesBlocks() {
    Document_Template__c t;
    System.runAs(ODTestFactory.adminUser()) {
      block('Standard Terms', '<p>Terms for {{Name}}</p>');
      t = ODTestFactory.template(
        'Quote',
        'Account',
        '<h1>Quote</h1>{{> Standard_Terms}}'
      );
    }
    System.runAs(ODTestFactory.basicUser()) {
      Account a = ODTestFactory.accountWithContacts('Acme', 0);
      ODMergeService.MergeResult r = ODMergeService.mergeVersion(
        versionOf(t),
        a.Id
      );
      Assert.isTrue(r.html.contains('<p>Terms for Acme</p>'), r.html);
      Assert.areEqual(0, r.warnings.size(), String.valueOf(r.warnings));
    }
  }

  @IsTest
  static void aUserWithoutAccessToBlocksGetsAClearError() {
    System.runAs(ODTestFactory.adminUser()) {
      block('Standard Terms', '<p>Terms</p>');
    }
    System.runAs(ODTestFactory.noAccessUser()) {
      String src = '{{> Standard_Terms}}';
      try {
        ODContentBlocks.expand(src, ODTemplateCompiler.compile(src), null);
        Assert.fail('A user without access must not read blocks');
      } catch (ODException e) {
        Assert.isTrue(
          e.getMessage().contains('access to content blocks'),
          e.getMessage()
        );
      }
    }
  }

  @IsTest
  static void nestedBlocksLoadOneLevelPerQuery() {
    System.runAs(ODTestFactory.adminUser()) {
      // Three blocks at the second level, each included by a different block: two queries.
      block('A1', '{{> B1}}');
      block('A2', '{{> B2}}');
      block('A3', '{{> B3}}');
      block('B1', 'b1');
      block('B2', 'b2');
      block('B3', 'b3');
      String src = '{{> A1}}{{> A2}}{{> A3}}';
      ODTemplateCompiler.Template tpl = ODTemplateCompiler.compile(src);
      ODContentBlocks.clearCache();
      Integer q0 = Limits.getQueries();
      ODContentBlocks.Expansion ex = ODContentBlocks.expand(src, tpl, null);
      Assert.areEqual('b1b2b3', ex.body);
      Assert.areEqual(2, Limits.getQueries() - q0);
    }
  }

  @IsTest
  static void validateChecksFieldsAndCssInsideBlocks() {
    System.runAs(ODTestFactory.adminUser()) {
      block('Box', '<div style="display: flex">{{Nope__c}}</div>');
      Document_Template__c t = ODTestFactory.draftTemplate(
        'Uses Box',
        'Account',
        '<p>x</p>'
      );
      ODTemplateController.ValidationResult r = ODTemplateController.validate(
        '<p>{{Name}}</p>{{> Box}}',
        null,
        t.Id
      );
      Assert.isTrue(r.valid, String.valueOf(r.errors));
      Set<String> features = new Set<String>();
      for (ODNativeCompat.Warning w : r.warnings) {
        Assert.isTrue(w.message.startsWith('In a content block: '), w.message);
        Assert.isNull(w.line);
        features.add(w.feature);
      }
      Assert.isTrue(
        features.contains(ODTemplateLint.FEATURE_FIELD),
        String.valueOf(r.warnings)
      );
      Assert.isTrue(features.contains('flexbox'), String.valueOf(r.warnings));
    }
  }

  @IsTest
  static void duplicatingABlockGivesABlock() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c b = block('Footer', '<p>Footer</p>');
      Id copyId = ODTemplateController.duplicateTemplate(b.Id, null);
      Assert.areEqual(
        ODContentBlocks.TEMPLATE_TYPE_BLOCK,
        [SELECT Template_Type__c FROM Document_Template__c WHERE Id = :copyId]
        .Template_Type__c
      );
    }
  }

  @IsTest
  static void aBlockHasNoRootObject() {
    System.runAs(ODTestFactory.adminUser()) {
      try {
        insert new Document_Template__c(
          Name = 'Bad block',
          Template_Type__c = ODContentBlocks.TEMPLATE_TYPE_BLOCK,
          Root_Object__c = 'Account'
        );
        Assert.fail('A block with a root object should be refused');
      } catch (DmlException e) {
        Assert.isTrue(
          e.getMessage().contains('A content block has no root object'),
          e.getMessage()
        );
      }
    }
  }
}
