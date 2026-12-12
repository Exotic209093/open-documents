@IsTest
private class ODSettingsTest {
  @IsTest
  static void returnsDefaultRecordOrFallback() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Settings__mdt s = ODSettings.get();
      Assert.isNotNull(s);
      Assert.isFalse(
        ODSettings.hostedRendererConfigured(),
        'hosted renderer is off by default'
      );
    }
  }

  @IsTest
  static void fallsBackWhenDefaultRecordIsMissing() {
    System.runAs(ODTestFactory.adminUser()) {
      ODSettings.recordName = 'No_Such_Record';
      Document_Settings__mdt s = ODSettings.get();
      Assert.areEqual(true, s.Warn_On_Native_Fallback__c);
      Assert.areEqual(ODQueryPlanner.CHILD_ROW_CAP, s.Max_Child_Rows__c);
    }
  }

  @IsTest
  static void hostedNeedsFlagAndCredential() {
    System.runAs(ODTestFactory.adminUser()) {
      ODSettings.testOverride = new Document_Settings__mdt(
        Hosted_Renderer_Enabled__c = true
      );
      Assert.isFalse(ODSettings.hostedRendererConfigured());
      ODSettings.testOverride = ODTestFactory.hostedSettings();
      Assert.isTrue(ODSettings.hostedRendererConfigured());
    }
  }
}
