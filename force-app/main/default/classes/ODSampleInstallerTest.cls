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
  static void listsSampleNames() {
    System.runAs(ODTestFactory.adminUser()) {
      ODSampleInstaller.overrideJson = '[{"name":"A"},{"name":" "},{"name":"B"}]';
      Assert.areEqual(
        new Set<String>{ 'A', 'B' },
        ODSampleInstaller.sampleNames()
      );
    }
  }
}
