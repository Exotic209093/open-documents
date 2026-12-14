/**
 * Publishes Document_Generation_Event__e when a generation finishes (Succeeded or Failed), so
 * platform-event-triggered Flows, Apex triggers and Pub/Sub API subscribers can react without
 * polling Document_Generation__c. The event publishes after commit; a failed publish never fails
 * the generation. Document_Settings__mdt.Publish_Events__c switches publishing off.
 */
public with sharing class ODGenerationEvents {
  /** Every event passed to EventBus.publish in this transaction (tests assert on it). */
  @TestVisible
  private static List<Document_Generation_Event__e> published = new List<Document_Generation_Event__e>();
  /** Save results of those publish calls, in the same order. */
  @TestVisible
  private static List<Database.SaveResult> results = new List<Database.SaveResult>();

  /**
   * The event for a saved generation row, or null when the row has not finished (Queued,
   * Running, Cancelled). Reads Id, Record_Id__c, Status__c, Output_File_Id__c, Renderer__c and
   * Error__c from the row.
   */
  public static Document_Generation_Event__e forRow(
    Document_Generation__c row,
    Id templateId
  ) {
    if (
      row == null ||
      row.Id == null ||
      (row.Status__c != ODGenerationService.STATUS_SUCCEEDED &&
      row.Status__c != ODGenerationService.STATUS_FAILED)
    ) {
      return null;
    }
    Boolean succeeded = row.Status__c == ODGenerationService.STATUS_SUCCEEDED;
    return new Document_Generation_Event__e(
      Generation_Id__c = row.Id,
      Record_Id__c = row.Record_Id__c,
      Template_Id__c = templateId,
      Status__c = row.Status__c,
      Content_Document_Id__c = succeeded ? row.Output_File_Id__c : null,
      Renderer__c = row.Renderer__c,
      Error__c = succeeded || row.Error__c == null
        ? null
        : row.Error__c.left(255)
    );
  }

  /** Publishes the events in one EventBus.publish call. Nulls are skipped. */
  public static void publish(List<Document_Generation_Event__e> events) {
    if (events == null || !ODSettings.publishEvents()) {
      return;
    }
    List<Document_Generation_Event__e> toPublish = new List<Document_Generation_Event__e>();
    for (Document_Generation_Event__e e : events) {
      if (e != null) {
        toPublish.add(e);
      }
    }
    if (toPublish.isEmpty()) {
      return;
    }
    try {
      List<Database.SaveResult> srs = EventBus.publish(toPublish);
      published.addAll(toPublish);
      results.addAll(srs);
      for (Database.SaveResult sr : srs) {
        if (!sr.isSuccess()) {
          System.debug(
            LoggingLevel.WARN,
            'Document_Generation_Event__e not published: ' +
            sr.getErrors()[0].getMessage()
          );
        }
      }
    } catch (Exception e) {
      // Events are a notification; the generation itself has already been saved.
      System.debug(
        LoggingLevel.WARN,
        'Document_Generation_Event__e not published: ' + e.getMessage()
      );
    }
  }
}
