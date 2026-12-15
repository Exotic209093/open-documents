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

  @IsTest
  static void bulkParallelJobsIsClampedAndDefaultsToOne() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<Decimal, Integer> expected = new Map<Decimal, Integer>{
        null => 1,
        0 => 1,
        1 => 1,
        100 => ODSettings.MAX_BULK_PARALLEL_JOBS
      };
      for (Decimal value : expected.keySet()) {
        ODSettings.testOverride = new Document_Settings__mdt(
          Bulk_Parallel_Jobs__c = value
        );
        Assert.areEqual(
          expected.get(value),
          ODSettings.bulkParallelJobs(),
          'Bulk_Parallel_Jobs__c = ' + value
        );
      }
      Assert.areEqual(40, ODSettings.MAX_BULK_PARALLEL_JOBS);
    }
  }

  @IsTest
  static void bulkParallelJobsDefaultsToOneWithoutRecord() {
    System.runAs(ODTestFactory.adminUser()) {
      ODSettings.recordName = 'No_Such_Record';
      Assert.areEqual(1, ODSettings.bulkParallelJobs());
    }
  }
}
