@IsTest
private class ODSampleInstallerTest {
  private static final String SAMPLES =
    '[' +
    '{"name":"Account Card","rootObject":"Account","description":"Card","pageSize":"Letter","orientation":"Landscape",' +
    '"marginMm":15,"fileNamePattern":"Card {{Name}}","bodyHtml":"<h1>{{Name}}</h1>{{#each Contacts}}{{LastName}}{{/each}}","css":"h1{}"},' +
    '{"name":"Minimal","rootObject":"Contact","bodyHtml":"{{LastName}}"},' +
    '{"name":"Alien","rootObject":"Alien__c","bodyHtml":"{{Name}}"},' +
    '{"name":"Broken","rootObject":"Account","bodyHtml":"{{#if Name}}"},' +
    '{"name":"Existing","rootObject":"Account","bodyHtml":"{{Name}}"},' +
    '{"rootObject":"Account","bodyHtml":"{{Name}}"}' +
    ']';

  @IsTest
  static void installsMissingSamplesOnce() {
    System.runAs(ODTestFactory.adminUser()) {
      ODTestFactory.template('Existing', 'Account', '{{Name}}');
      ODSampleInstaller.overrideJson = SAMPLES;
      ODSampleInstaller.InstallResult r = ODSampleInstaller.installSamples();
      Assert.areEqual(2, r.created, String.valueOf(r.skipped));
      Assert.areEqual(
        new List<String>{ 'Account Card', 'Minimal' },
        r.createdNames
      );
      String skipped = String.join(r.skipped, '\n');
      Assert.isTrue(
        skipped.contains('Alien: object Alien__c is not available'),
        skipped
      );
      Assert.isTrue(skipped.contains('Broken: template error'), skipped);
      Assert.isTrue(skipped.contains('Existing: already installed'), skipped);
      Assert.isTrue(
        skipped.contains('(no name): missing name or body'),
        skipped
      );

      Document_Template__c card = [
        SELECT
          Root_Object__c,
          Page_Size__c,
          Orientation__c,
          Margin_mm__c,
          File_Name_Pattern__c,
          Active__c,
          Active_Version__c,
          Active_Version__r.Status__c,
          Active_Version__r.Query_Tree__c,
          Active_Version__r.Css__c
        FROM Document_Template__c
        WHERE Name = 'Account Card'
      ];
      Assert.areEqual('Account', card.Root_Object__c);
      Assert.areEqual('Letter', card.Page_Size__c);
      Assert.areEqual('Landscape', card.Orientation__c);
      Assert.areEqual(15, card.Margin_mm__c);
      Assert.isTrue(card.Active__c);
      Assert.areEqual('Published', card.Active_Version__r.Status__c);
      Assert.isTrue(card.Active_Version__r.Query_Tree__c.contains('Contacts'));
      Document_Template__c minimal = [
        SELECT Page_Size__c, Orientation__c, Margin_mm__c
        FROM Document_Template__c
        WHERE Name = 'Minimal'
      ];
      Assert.areEqual('A4', minimal.Page_Size__c);
      Assert.areEqual(20, minimal.Margin_mm__c);

      ODSampleInstaller.InstallResult again = ODSampleInstaller.installSamples();
      Assert.areEqual(0, again.created);
      Assert.isTrue(
        String.join(again.skipped, ' ')
          .contains('Account Card: already installed')
      );
    }
  }

  @IsTest
  static void invalidJsonIsReported() {
    System.runAs(ODTestFactory.adminUser()) {
      ODSampleInstaller.overrideJson = '{not json';
      try {
        ODSampleInstaller.installSamples();
        Assert.fail('expected error');
      } catch (AuraHandledException e) {
        Assert.isTrue(
          e.getMessage().contains('not valid JSON'),
          e.getMessage()
        );
      }
    }
  }

  @IsTest
  static void readsTheStaticResourceWhenPresent() {
    System.runAs(ODTestFactory.adminUser()) {
      Integer resources = [
        SELECT COUNT()
        FROM StaticResource
        WHERE Name = :ODSampleInstaller.RESOURCE_NAME
      ];
      try {
        ODSampleInstaller.InstallResult r = ODSampleInstaller.installSamples();
        Assert.isTrue(resources > 0, 'installed from the resource');
        Assert.isTrue(r.created + r.skipped.size() > 0);
      } catch (AuraHandledException e) {
        Assert.areEqual(0, resources, e.getMessage());
        Assert.isTrue(e.getMessage().contains('not installed'), e.getMessage());
      }
    }
  }

  @IsTest
  static void certificateMergesContactAndOptionalAccountOnLandscapePaper() {
    System.runAs(ODTestFactory.adminUser()) {
      ODSampleInstaller.installSamples();
      Document_Template__c cert = [
        SELECT Active_Version__c
        FROM Document_Template__c
        WHERE Name = 'Certificate of Completion'
        WITH USER_MODE
      ];
      Account company = new Account(Name = 'Fern Studio');
      insert as user company;
      Contact person = new Contact(
        FirstName = 'Mira',
        LastName = 'Vale',
        AccountId = company.Id
      );
      insert as user person;
      ODMergeService.MergeResult doc = ODMergeService.mergeVersion(
        cert.Active_Version__c,
        person.Id
      );
      Assert.areEqual('Landscape', doc.orientation);
      Assert.areEqual('A4', doc.pageSize);
      Assert.isTrue(doc.warnings.isEmpty(), String.valueOf(doc.warnings));
      Assert.isTrue(doc.html.contains('Mira Vale'));
      Assert.isTrue(doc.html.contains('Fern Studio'));
      Assert.isTrue(doc.html.contains(String.valueOf(Date.today().year())));
      person.AccountId = null;
      update as user person;
      doc = ODMergeService.mergeVersion(cert.Active_Version__c, person.Id);
      Assert.isFalse(doc.html.contains('class="affiliation"'));
    }
  }

  @IsTest
  static void mutualNdaKeepsBothSignersMarkers() {
    System.runAs(ODTestFactory.adminUser()) {
      ODSampleInstaller.installSamples();
      Document_Template__c nda = [
        SELECT Active_Version__c
        FROM Document_Template__c
        WHERE Name = 'Mutual NDA'
        WITH USER_MODE
      ];
      Account party = new Account(Name = 'Woodland Works');
      insert as user party;
      ODMergeService.MergeResult doc = ODMergeService.mergeVersion(
        nda.Active_Version__c,
        party.Id
      );
      Assert.isTrue(doc.warnings.isEmpty(), String.valueOf(doc.warnings));
      String html = doc.html.unescapeHtml4();
      Assert.isTrue(html.contains('For Woodland Works'));
      for (String n : new List<String>{ '1', '2' }) {
        for (String prefix : new List<String>{ 's', 'n', 'd' }) {
          String anchor = '\\' + prefix + n + '\\';
          Assert.areEqual(1, html.countMatches(anchor), anchor);
        }
        String signer = '_es_:signer' + n + ':';
        Assert.isTrue(html.contains('{{Sig' + n + signer + 'signature}}'));
        Assert.isTrue(html.contains('{{Name' + n + signer + 'fullname}}'));
        Assert.isTrue(html.contains('{{Date' + n + signer + 'date}}'));
      }
    }
  }

  @IsTest
  static void installsProjectTermsBeforeMergingTheBrief() {
    System.runAs(ODTestFactory.adminUser()) {
      ODSampleInstaller.InstallResult result = ODSampleInstaller.installSamples();
      Assert.areEqual(1, result.createdBlocks, String.valueOf(result.skipped));
      Assert.areEqual('Project Terms', result.createdNames[0]);
      Document_Template__c terms = [
        SELECT
          Template_Type__c,
          Root_Object__c,
          Active_Version__r.Status__c,
          Active_Version__r.Query_Tree__c,
          Active_Version__r.Published_By__c
        FROM Document_Template__c
        WHERE Name = 'Project Terms'
        WITH USER_MODE
      ];
      Assert.areEqual('Block', terms.Template_Type__c);
      Assert.isNull(terms.Root_Object__c);
      Assert.areEqual('Published', terms.Active_Version__r.Status__c);
      Assert.isNull(terms.Active_Version__r.Query_Tree__c);
      Assert.areEqual(
        UserInfo.getUserId(),
        terms.Active_Version__r.Published_By__c
      );
      Document_Template__c brief = [
        SELECT Active_Version__c, Active_Version__r.Body_Html__c
        FROM Document_Template__c
        WHERE Name = 'Project Brief'
        WITH USER_MODE
      ];
      Assert.isTrue(
        brief.Active_Version__r.Body_Html__c.contains('{{> Project_Terms}}')
      );
      Opportunity project = new Opportunity(
        Name = 'Museum fit-out',
        StageName = 'Prospecting',
        CloseDate = Date.today(),
        NextStep = 'Book the site visit'
      );
      insert as user project;
      ODMergeService.MergeResult doc = ODMergeService.mergeVersion(
        brief.Active_Version__c,
        project.Id
      );
      Assert.isTrue(doc.warnings.isEmpty(), String.valueOf(doc.warnings));
      Assert.isTrue(doc.html.contains('Museum fit-out'));
      Assert.isTrue(doc.html.contains('Review and changes'));
      Assert.isTrue(doc.html.contains('Book the site visit'));
      Assert.isFalse(doc.html.contains('{{>'));
      Assert.areEqual(0, ODSampleInstaller.installSamples().created);
    }
  }

  private static final String WITH_BLOCK =
    '[{"name":"Card","rootObject":"Account","bodyHtml":"Card {{> My_Terms}}"},' +
    '{"name":"My Terms","templateType":"Block","bodyHtml":"Terms for {{Name}}"}]';

  @IsTest
  static void samplePickerCreatesDraftWithOnlyItsPublishedDependency() {
    System.runAs(ODTestFactory.adminUser()) {
      ODSampleInstaller.overrideJson = WITH_BLOCK;
      Assert.areEqual(
        new Set<String>{ 'Card' },
        ODSampleInstaller.sampleNames()
      );
      Assert.areEqual(1, ODSampleInstaller.listSamples().size());
      Id card = ODSampleInstaller.createFromSample('Card', 'Draft card');
      Document_Template__c draft = [
        SELECT Active_Version__c, (SELECT Status__c FROM Versions__r)
        FROM Document_Template__c
        WHERE Id = :card
        WITH USER_MODE
      ];
      Assert.isNull(draft.Active_Version__c);
      Assert.areEqual('Draft', draft.Versions__r[0].Status__c);
      Assert.areEqual(
        1,
        [
          SELECT COUNT()
          FROM Document_Template__c
          WHERE Template_Type__c = 'Block' AND Active_Version__c != NULL
          WITH USER_MODE
        ]
      );
      Assert.areEqual(
        new List<String>{ 'Card' },
        ODSampleInstaller.installSamples().createdNames
      );
    }
  }

  @IsTest
  static void existingDraftBlockDoesNotLeaveAnUnresolvableSample() {
    System.runAs(ODTestFactory.adminUser()) {
      ODSampleInstaller.overrideJson = WITH_BLOCK;
      insert as user new Document_Template__c(
        Name = 'My_Terms',
        Template_Type__c = 'Block'
      );
      ODSampleInstaller.InstallResult result = ODSampleInstaller.installSamples();
      Assert.areEqual(0, result.created);
      Assert.isTrue(
        String.join(result.skipped, ' ')
          .contains('No published block is named "My_Terms"'),
        String.valueOf(result.skipped)
      );
      // Starting a draft from the sample reports the same problem and creates nothing.
      try {
        ODSampleInstaller.createFromSample('Card', null);
        Assert.fail('Expected the unresolved include to stop the draft');
      } catch (AuraHandledException e) {
        Assert.isTrue(
          e.getMessage().contains('No published block is named "My_Terms"'),
          e.getMessage()
        );
      }
      Assert.areEqual(
        1,
        [SELECT COUNT() FROM Document_Template__c WITH USER_MODE]
      );
    }
  }

  @IsTest
  static void listsSampleNames() {
    System.runAs(ODTestFactory.adminUser()) {
      ODSampleInstaller.overrideJson = '[{"name":"A"},{"name":" "},{"name":"B"}]';
      Assert.areEqual(
        new Set<String>{ 'A', 'B' },
        ODSampleInstaller.sampleNames()
      );
    }
  }

  @IsTest
  static void listsSamplesWithAvailability() {
    System.runAs(ODTestFactory.adminUser()) {
      ODSampleInstaller.overrideJson = SAMPLES;
      List<ODSampleInstaller.SampleInfo> rows = ODSampleInstaller.listSamples();
      Assert.areEqual(5, rows.size(), 'the sample without a name is left out');
      ODSampleInstaller.SampleInfo card = rows[0];
      Assert.areEqual('Account Card', card.name);
      Assert.areEqual('Account', card.rootObject);
      Assert.areEqual('Card', card.description);
      Assert.areEqual('Letter', card.pageSize);
      Assert.areEqual('Landscape', card.orientation);
      Assert.isTrue(card.available);
      Assert.areEqual('A4', rows[1].pageSize);
      Assert.areEqual('Portrait', rows[1].orientation);
      Assert.areEqual('Alien', rows[2].name);
      Assert.isFalse(rows[2].available);
    }
  }

  @IsTest
  static void createsOneDraftTemplateFromASample() {
    System.runAs(ODTestFactory.adminUser()) {
      ODSampleInstaller.overrideJson = SAMPLES;
      Id templateId = ODSampleInstaller.createFromSample(
        'account card',
        '  My card  '
      );
      Document_Template__c t = [
        SELECT
          Name,
          Root_Object__c,
          Description__c,
          Page_Size__c,
          Orientation__c,
          Margin_mm__c,
          File_Name_Pattern__c,
          Active_Version__c,
          (
            SELECT Version_Number__c, Status__c, Body_Html__c, Css__c
            FROM Versions__r
          )
        FROM Document_Template__c
        WHERE Id = :templateId
      ];
      Assert.areEqual('My card', t.Name);
      Assert.areEqual('Account', t.Root_Object__c);
      Assert.areEqual('Card', t.Description__c);
      Assert.areEqual('Letter', t.Page_Size__c);
      Assert.areEqual('Landscape', t.Orientation__c);
      Assert.areEqual(15, t.Margin_mm__c);
      Assert.areEqual('Card {{Name}}', t.File_Name_Pattern__c);
      Assert.isNull(t.Active_Version__c, 'not published');
      Assert.areEqual(1, t.Versions__r.size());
      Assert.areEqual('Draft', t.Versions__r[0].Status__c);
      Assert.areEqual(1, t.Versions__r[0].Version_Number__c);
      Assert.isTrue(
        t.Versions__r[0].Body_Html__c.contains('{{#each Contacts}}')
      );
      Assert.areEqual('h1{}', t.Versions__r[0].Css__c);

      Id second = ODSampleInstaller.createFromSample('Minimal', null);
      Assert.areEqual(
        'Minimal',
        [SELECT Name FROM Document_Template__c WHERE Id = :second].Name,
        'a blank name falls back to the sample name'
      );
    }
  }

  @IsTest
  static void createFromUnknownSampleFails() {
    System.runAs(ODTestFactory.adminUser()) {
      ODSampleInstaller.overrideJson = SAMPLES;
      try {
        ODSampleInstaller.createFromSample('Nope', 'X');
        Assert.fail('expected error');
      } catch (AuraHandledException e) {
        Assert.isTrue(e.getMessage().contains('not found'), e.getMessage());
      }
      Assert.areEqual(0, [SELECT COUNT() FROM Document_Template__c]);
    }
  }

  @IsTest
  static void createFromSampleWithMissingObjectFails() {
    System.runAs(ODTestFactory.adminUser()) {
      ODSampleInstaller.overrideJson = SAMPLES;
      try {
        ODSampleInstaller.createFromSample('Alien', 'X');
        Assert.fail('expected error');
      } catch (AuraHandledException e) {
        Assert.isTrue(
          e.getMessage().contains('Alien__c is not available'),
          e.getMessage()
        );
      }
      Assert.areEqual(0, [SELECT COUNT() FROM Document_Template__c]);
    }
  }

  @IsTest
  static void createFromSampleNeedsCreateAccess() {
    System.runAs(ODTestFactory.basicUser()) {
      ODSampleInstaller.overrideJson = SAMPLES;
      try {
        ODSampleInstaller.createFromSample('Minimal', 'X');
        Assert.fail('expected error');
      } catch (AuraHandledException e) {
        Assert.isNotNull(e.getMessage());
      }
    }
    System.runAs(ODTestFactory.adminUser()) {
      Assert.areEqual(0, [SELECT COUNT() FROM Document_Template__c]);
    }
  }
}
