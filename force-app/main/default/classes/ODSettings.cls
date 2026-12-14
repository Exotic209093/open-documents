/**
 * Access to the Document_Settings__mdt "Default" record, with a test override.
 */
public with sharing class ODSettings {
  @TestVisible
  private static Document_Settings__mdt testOverride;
  @TestVisible
  private static String recordName = 'Default';
  /** Abandoned_After_Minutes__c when blank. */
  public static final Integer DEFAULT_ABANDONED_MINUTES = 60;

  /** The Default settings record, or an empty record with defaults when none exists. */
  public static Document_Settings__mdt get() {
    if (testOverride != null) {
      return testOverride;
    }
    Document_Settings__mdt s = Document_Settings__mdt.getInstance(recordName);
    if (s == null) {
      s = new Document_Settings__mdt(
        DeveloperName = 'Default',
        Hosted_Renderer_Enabled__c = false,
        Warn_On_Native_Fallback__c = true,
        Max_Child_Rows__c = ODQueryPlanner.CHILD_ROW_CAP,
        Abandoned_After_Minutes__c = DEFAULT_ABANDONED_MINUTES,
        Publish_Events__c = true,
        Email_From_Automation__c = true,
        Email_Log_Activity__c = false
      );
    }
    return s;
  }

  /** True unless Publish_Events__c is switched off: publish Document_Generation_Event__e. */
  public static Boolean publishEvents() {
    return get().Publish_Events__c != false;
  }

  /** True when the hosted renderer is switched on and has a Named Credential. */
  public static Boolean hostedRendererConfigured() {
    Document_Settings__mdt s = get();
    return s.Hosted_Renderer_Enabled__c == true &&
      String.isNotBlank(s.Named_Credential__c);
  }

  /** Days to keep Document_Generation__c rows, or null to keep everything (blank or below 1). */
  public static Integer retentionDays() {
    Decimal d = get().Generation_Retention_Days__c;
    return d == null || d < 1 ? null : d.intValue();
  }

  /** Minutes after which a Running, or orphaned Queued, generation counts as abandoned. */
  public static Integer abandonedAfterMinutes() {
    Decimal d = get().Abandoned_After_Minutes__c;
    return d == null || d < 1 ? DEFAULT_ABANDONED_MINUTES : d.intValue();
  }
}
