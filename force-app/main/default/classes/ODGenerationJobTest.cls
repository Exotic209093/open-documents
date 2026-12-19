@IsTest
private class ODGenerationJobTest {
  private class Ctx implements FinalizerContext {
    ParentJobResult result;
    Ctx(ParentJobResult result) {
      this.result = result;
    }
    public Id getAsyncApexJobId() {
      return null;
    }
    public String getRequestId() {
      return 'test';
    }
    public ParentJobResult getResult() {
      return result;
    }
    public Exception getException() {
      return result == ParentJobResult.SUCCESS
        ? null
        : new ODException('CPU time limit exceeded');
    }
  }

  @IsTest
  static void cleanupFailsStuckQueuedRowsOnlyAfterAnError() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Generation__c queued = new Document_Generation__c(
        Status__c = 'Queued',
        Renderer__c = 'Native'
      );
      Document_Generation__c done = new Document_Generation__c(
        Status__c = 'Succeeded',
        Renderer__c = 'Native'
      );
      insert new List<Document_Generation__c>{ queued, done };
      ODGenerationJob.Cleanup cleanup = new ODGenerationJob.Cleanup(
        new Set<Id>{ queued.Id, done.Id }
      );

      cleanup.execute(new Ctx(ParentJobResult.SUCCESS));
      Assert.areEqual(
        'Queued',
        [SELECT Status__c FROM Document_Generation__c WHERE Id = :queued.Id]
        .Status__c
      );

      cleanup.execute(new Ctx(ParentJobResult.UNHANDLED_EXCEPTION));
      Document_Generation__c g = [
        SELECT Status__c, Error__c
        FROM Document_Generation__c
        WHERE Id = :queued.Id
      ];
      Assert.areEqual('Failed', g.Status__c);
      Assert.isTrue(g.Error__c.contains('CPU time limit exceeded'), g.Error__c);
      Test.getEventBus().deliver();
      Assert.areEqual(
        1,
        ODGenerationEvents.published.size(),
        'one event for the row the finalizer failed'
      );
      Document_Generation_Event__e e = ODGenerationEvents.published[0];
      Assert.areEqual(String.valueOf(queued.Id), e.Generation_Id__c);
      Assert.areEqual('Failed', e.Status__c);
      Assert.areEqual('Native', e.Renderer__c);
      Assert.isTrue(e.Error__c.contains('CPU time limit exceeded'));
      Assert.isTrue(ODGenerationEvents.results[0].isSuccess());
      Assert.areEqual(
        'Succeeded',
        [SELECT Status__c FROM Document_Generation__c WHERE Id = :done.Id]
        .Status__c
      );
      new ODGenerationJob.Cleanup(new Set<Id>())
        .execute(new Ctx(ParentJobResult.UNHANDLED_EXCEPTION));
    }
  }
}
