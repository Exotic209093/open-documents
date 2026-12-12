/**
 * Access to the Document_Settings__mdt "Default" record, with a test override.
 */
public with sharing class ODSettings {
  @TestVisible
  private static Document_Settings__mdt testOverride;
  @TestVisible
  private static String recordName = 'Default';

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
        Max_Child_Rows__c = ODQueryPlanner.CHILD_ROW_CAP
      );
    }
    return s;
  }

  /** True when the hosted renderer is switched on and has a Named Credential. */
  public static Boolean hostedRendererConfigured() {
    Document_Settings__mdt s = get();
    return s.Hosted_Renderer_Enabled__c == true &&
      String.isNotBlank(s.Named_Credential__c);
  }
}
