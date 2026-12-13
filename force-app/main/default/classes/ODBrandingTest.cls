@IsTest
private class ODBrandingTest {
  @IsTest
  static void defaultsWhenNothingIsSet() {
    System.runAs(ODTestFactory.adminUser()) {
      ODSettings.testOverride = new Document_Settings__mdt();
      ODBranding.themeOverride = new Map<String, String>();
      ODBranding.Brand b = ODBranding.get();
      Assert.areEqual(ODBranding.DEFAULT_PRIMARY, b.primaryColor);
      Assert.areEqual(ODBranding.DEFAULT_TEXT, b.textColor);
      Assert.areEqual(UserInfo.getOrganizationName(), b.companyName);
      Assert.isNull(b.logoUrl);
      Assert.areEqual('default', b.source);
      Assert.areEqual('default', b.toMap().get('source'));
      Assert.areEqual(b, ODBranding.get(), 'cached');
      Assert.areEqual(
        ODBranding.DEFAULT_PRIMARY,
        b.toMap().get('primarycolor')
      );
    }
  }

  @IsTest
  static void themeBeatsDefaults() {
    System.runAs(ODTestFactory.adminUser()) {
      ODSettings.testOverride = new Document_Settings__mdt();
      ODBranding.themeOverride = new Map<String, String>{
        'BRAND_COLOR' => '#112233',
        'BRAND_LOGO_IMAGE' => '/logo.png'
      };
      ODBranding.Brand b = ODBranding.get();
      Assert.areEqual('#112233', b.primaryColor);
      Assert.areEqual('/logo.png', b.logoUrl);
      Assert.areEqual('theme', b.source);
    }
  }

  @IsTest
  static void settingsBeatTheme() {
    System.runAs(ODTestFactory.adminUser()) {
      ODSettings.testOverride = new Document_Settings__mdt(
        Brand_Primary_Color__c = ' #abcdef ',
        Brand_Logo_Url__c = 'https://example.com/l.png',
        Brand_Company_Name__c = 'Acme Docs'
      );
      ODBranding.themeOverride = new Map<String, String>{
        'BRAND_COLOR' => '#112233',
        'LOGO' => '/logo.png'
      };
      ODBranding.Brand b = ODBranding.get();
      Assert.areEqual('#abcdef', b.primaryColor);
      Assert.areEqual('https://example.com/l.png', b.logoUrl);
      Assert.areEqual('Acme Docs', b.companyName);
      Assert.areEqual('settings', b.source);
    }
  }

  @IsTest
  static void mapsThemeProperties() {
    System.runAs(ODTestFactory.adminUser()) {
      List<BrandingSetProperty> rows = (List<BrandingSetProperty>) JSON.deserialize(
        '[{"PropertyName":"BRAND_COLOR","PropertyValue":"#123456"}]',
        List<BrandingSetProperty>.class
      );
      Assert.areEqual(
        '#123456',
        ODBranding.toProperties(rows).get('BRAND_COLOR')
      );
    }
  }

  @IsTest
  static void readsTheOrgThemeWithoutFailing() {
    System.runAs(ODTestFactory.adminUser()) {
      ODSettings.testOverride = new Document_Settings__mdt();
      ODBranding.reset();
      ODBranding.Brand b = ODBranding.get();
      Assert.isNotNull(
        b.primaryColor,
        'falls back when the org has no custom theme'
      );
    }
  }
}
