/**
 * Backs the setup wizard on the Open Documents home page: status, permission set assignment,
 * Document Settings (custom metadata, written through an Apex metadata deployment) and the
 * hosted renderer connection test. Admin only (Open Documents Admin permission set).
 */
public with sharing class ODSetupController {
  public static final String ADMIN_SET = 'Open_Documents_Admin';
  public static final String USER_SET = 'Open_Documents_User';
  public static final String HEALTH_PATH = '/v1/health';
  public static final String STATUS_PENDING = 'Pending';
  public static final String STATUS_SUCCEEDED = 'Succeeded';
  public static final String STATUS_FAILED = 'Failed';
  private static final Pattern HEX_COLOR = Pattern.compile(
    '^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$'
  );
  private static final Pattern API_NAME = Pattern.compile(
    '^[A-Za-z][A-Za-z0-9_]{0,79}$'
  );

  /** Test seam: the container passed to enqueueDeployment, and the Id to return instead of deploying. */
  @TestVisible
  private static Metadata.DeployContainer lastContainer;
  @TestVisible
  private static Id fakeDeploymentId;

  public class Status {
    @AuraEnabled
    public Integer adminCount;
    @AuraEnabled
    public Integer userCount;
    @AuraEnabled
    public Integer templateCount;
    @AuraEnabled
    public Boolean hasSamples = false;
    /** At least one generation the user can see succeeded (the last required setup step). */
    @AuraEnabled
    public Boolean hasGenerated = false;
    @AuraEnabled
    public SettingsInfo settings;
    @AuraEnabled
    public Map<String, Object> branding;
    @AuraEnabled
    public Boolean emailDeliverability;
    @AuraEnabled
    public MaintenanceInfo maintenance;
  }

  /** Whether ODMaintenanceJob is scheduled, and when it runs next. */
  public class MaintenanceInfo {
    @AuraEnabled
    public Boolean scheduled = false;
    @AuraEnabled
    public Datetime nextRun;
    @AuraEnabled
    public String state;
  }

  public class SettingsInfo {
    @AuraEnabled
    public Boolean hostedEnabled;
    @AuraEnabled
    public String namedCredential;
    @AuraEnabled
    public Boolean warnOnNativeFallback;
    @AuraEnabled
    public String brandPrimaryColor;
    @AuraEnabled
    public String brandLogoUrl;
    @AuraEnabled
    public String brandCompanyName;
    @AuraEnabled
    public Decimal maxChildRows;
    @AuraEnabled
    public Decimal retentionDays;
    @AuraEnabled
    public Decimal abandonedAfterMinutes;
    /** Publish Document_Generation_Event__e when a generation finishes. */
    @AuraEnabled
    public Boolean publishEvents;
    /** Default From address (an Org-Wide Email Address); blank sends as the user. */
    @AuraEnabled
    public String emailFromAddress;
    /** Log document emails as activities on the record. */
    @AuraEnabled
    public Boolean emailLogActivity;
    /** Domains documents may be emailed to, as `a.com, .b.com`; blank allows any. */
    @AuraEnabled
    public String emailAllowedDomains;
    /** Whether Flow, REST, batch and Agentforce may send email. */
    @AuraEnabled
    public Boolean emailFromAutomation;
  }

  public class UserRow {
    @AuraEnabled
    public Id id;
    @AuraEnabled
    public String name;
    @AuraEnabled
    public String email;
    @AuraEnabled
    public Boolean hasAdmin = false;
    @AuraEnabled
    public Boolean hasUser = false;
  }

  public class ConnectionResult {
    @AuraEnabled
    public Boolean ok = false;
    @AuraEnabled
    public Integer status;
    @AuraEnabled
    public Integer ms;
    @AuraEnabled
    public String message;
  }

  // ------------------------------------------------------------------ status

  @AuraEnabled
  public static Status getStatus() {
    try {
      Status st = new Status();
      Map<String, Integer> counts = assignmentCounts();
      st.adminCount = counts.get(ADMIN_SET);
      st.userCount = counts.get(USER_SET);
      st.templateCount = [
        SELECT COUNT()
        FROM Document_Template__c
        WITH USER_MODE
        LIMIT 50000
      ];
      st.hasSamples = hasSamples();
      st.hasGenerated =
        [
          SELECT COUNT()
          FROM Document_Generation__c
          WHERE Status__c = :ODGenerationService.STATUS_SUCCEEDED
          WITH USER_MODE
          LIMIT 1
        ] > 0;
      st.settings = settingsInfo(ODSettings.get());
      st.branding = ODBranding.get().toMap();
      st.emailDeliverability = ODEmailService.deliverabilityEnabled();
      st.maintenance = maintenanceInfo();
      return st;
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  private static Map<String, Integer> assignmentCounts() {
    Map<String, Integer> out = new Map<String, Integer>{
      ADMIN_SET => 0,
      USER_SET => 0
    };
    String ns = namespace();
    List<AggregateResult> rows;
    try {
      rows = [
        SELECT PermissionSet.Name psName, COUNT(Id) cnt
        FROM PermissionSetAssignment
        WHERE
          PermissionSet.Name IN :out.keySet()
          AND PermissionSet.NamespacePrefix = :ns
          AND Assignee.IsActive = TRUE
        WITH USER_MODE
        GROUP BY PermissionSet.Name
      ];
    } catch (Exception e) {
      // Users without View Setup can't read assignments; the counts are then unknown.
      return new Map<String, Integer>();
    }
    for (AggregateResult ar : rows) {
      out.put((String) ar.get('psName'), (Integer) ar.get('cnt'));
    }
    return out;
  }

  private static Boolean hasSamples() {
    Set<String> names;
    try {
      names = ODSampleInstaller.sampleNames();
    } catch (Exception e) {
      return false;
    }
    if (names.isEmpty()) {
      return false;
    }
    return [
        SELECT COUNT()
        FROM Document_Template__c
        WHERE Name IN :names
        WITH USER_MODE
      ] > 0;
  }

  private static SettingsInfo settingsInfo(Document_Settings__mdt s) {
    SettingsInfo i = new SettingsInfo();
    i.hostedEnabled = s.Hosted_Renderer_Enabled__c == true;
    i.namedCredential = s.Named_Credential__c;
    i.warnOnNativeFallback = s.Warn_On_Native_Fallback__c != false;
    i.brandPrimaryColor = s.Brand_Primary_Color__c;
    i.brandLogoUrl = s.Brand_Logo_Url__c;
    i.brandCompanyName = s.Brand_Company_Name__c;
    i.maxChildRows = s.Max_Child_Rows__c;
    i.retentionDays = s.Generation_Retention_Days__c;
    i.abandonedAfterMinutes = s.Abandoned_After_Minutes__c;
    i.publishEvents = s.Publish_Events__c != false;
    i.emailFromAddress = s.Email_From_Address__c;
    i.emailLogActivity = s.Email_Log_Activity__c == true;
    i.emailAllowedDomains = s.Email_Allowed_Domains__c;
    i.emailFromAutomation = s.Email_From_Automation__c != false;
    return i;
  }

  // ------------------------------------------------------------------ log maintenance

  private static MaintenanceInfo maintenanceInfo() {
    MaintenanceInfo m = new MaintenanceInfo();
    CronTrigger ct = ODMaintenanceJob.scheduled();
    if (ct != null) {
      m.scheduled = true;
      m.nextRun = ct.NextFireTime;
      m.state = ct.State;
    }
    return m;
  }

  /**
   * Schedules ODMaintenanceJob daily as the current user, unless it is already scheduled. The
   * job runs in user mode, so the user needs to be able to update and delete generations.
   */
  @AuraEnabled
  public static MaintenanceInfo scheduleMaintenance() {
    try {
      Schema.DescribeSObjectResult d = Schema.SObjectType.Document_Generation__c;
      if (!d.isUpdateable() || !d.isDeletable()) {
        throw new ODException(
          'You need the Open Documents Admin permission set to schedule log maintenance.'
        );
      }
      ODMaintenanceJob.schedule();
      return maintenanceInfo();
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  // ------------------------------------------------------------------ users

  /** Up to 20 active internal users whose name or email matches `term`, with their Open Documents permission sets. */
  @AuraEnabled
  public static List<UserRow> searchUsers(String term) {
    try {
      String match = '%' + (term == null ? '' : term.trim()) + '%';
      List<UserRow> out = new List<UserRow>();
      Map<Id, UserRow> byId = new Map<Id, UserRow>();
      for (User u : [
        SELECT Id, Name, Email
        FROM User
        WHERE
          IsActive = TRUE
          AND UserType = 'Standard'
          AND (Name LIKE :match
          OR Email LIKE :match)
        WITH USER_MODE
        ORDER BY Name
        LIMIT 20
      ]) {
        UserRow r = new UserRow();
        r.id = u.Id;
        r.name = u.Name;
        r.email = u.Email;
        out.add(r);
        byId.put(u.Id, r);
      }
      if (!byId.isEmpty()) {
        Set<Id> userIds = byId.keySet();
        Set<String> setNames = new Set<String>{ ADMIN_SET, USER_SET };
        String ns = namespace();
        for (PermissionSetAssignment a : [
          SELECT AssigneeId, PermissionSet.Name
          FROM PermissionSetAssignment
          WHERE
            AssigneeId IN :userIds
            AND PermissionSet.Name IN :setNames
            AND PermissionSet.NamespacePrefix = :ns
          WITH USER_MODE
        ]) {
          UserRow r = byId.get(a.AssigneeId);
          if (a.PermissionSet.Name == ADMIN_SET) {
            r.hasAdmin = true;
          } else {
            r.hasUser = true;
          }
        }
      }
      return out;
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  /**
   * Assigns Open Documents Admin (`which` = Admin) or Open Documents User (User) to the users.
   * The caller needs Assign Permission Sets or Manage Users. Users who already have it are skipped.
   * Returns the number of new assignments.
   */
  @AuraEnabled
  public static Integer assignPermissionSet(List<Id> userIds, String which) {
    try {
      if (
        !callerHas(
          new List<String>{
            'PermissionsAssignPermissionSets',
            'PermissionsManageUsers'
          }
        )
      ) {
        throw new ODException(
          'You need the Assign Permission Sets or Manage Users permission to give people access.'
        );
      }
      String setName = 'Admin'.equalsIgnoreCase(which)
        ? ADMIN_SET
        : ('User'.equalsIgnoreCase(which) ? USER_SET : null);
      if (setName == null) {
        throw new ODException('Choose Admin or User.');
      }
      if (userIds == null || userIds.isEmpty()) {
        return 0;
      }
      String ns = namespace();
      List<PermissionSet> sets = [
        SELECT Id
        FROM PermissionSet
        WHERE Name = :setName AND NamespacePrefix = :ns
        WITH USER_MODE
        LIMIT 1
      ];
      if (sets.isEmpty()) {
        throw new ODException(
          'The ' +
            setName.replace('_', ' ') +
            ' permission set is not installed.'
        );
      }
      Id psId = sets[0].Id;
      Set<Id> already = new Set<Id>();
      for (PermissionSetAssignment a : [
        SELECT AssigneeId
        FROM PermissionSetAssignment
        WHERE PermissionSetId = :psId AND AssigneeId IN :userIds
        WITH USER_MODE
      ]) {
        already.add(a.AssigneeId);
      }
      List<PermissionSetAssignment> psas = new List<PermissionSetAssignment>();
      Set<Id> seen = new Set<Id>();
      for (Id uid : userIds) {
        if (uid != null && !already.contains(uid) && seen.add(uid)) {
          psas.add(
            new PermissionSetAssignment(
              AssigneeId = uid,
              PermissionSetId = psId
            )
          );
        }
      }
      if (!psas.isEmpty()) {
        Database.insert(psas, AccessLevel.USER_MODE);
      }
      return psas.size();
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  // ------------------------------------------------------------------ settings

  /**
   * Writes the Document_Settings.Default record through a metadata deployment and returns the
   * deployment Id. Keys: hostedEnabled, namedCredential, warnOnNativeFallback, brandPrimaryColor,
   * brandLogoUrl, brandCompanyName, maxChildRows, retentionDays, abandonedAfterMinutes,
   * publishEvents, emailFromAddress, emailLogActivity, emailAllowedDomains,
   * emailFromAutomation. Values not given keep their current value.
   * The caller needs Customize Application or Modify Metadata.
   */
  @AuraEnabled
  public static Id saveSettings(Map<String, Object> values) {
    try {
      if (
        !callerHas(
          new List<String>{
            'PermissionsCustomizeApplication',
            'PermissionsModifyMetadata'
          }
        )
      ) {
        throw new ODException(
          'You need the Customize Application permission to change Open Documents settings.'
        );
      }
      Metadata.DeployContainer container = buildContainer(
        ODSettings.get(),
        values == null ? new Map<String, Object>() : values
      );
      lastContainer = container;
      if (Test.isRunningTest()) {
        return fakeDeploymentId;
      }
      return Metadata.Operations.enqueueDeployment(
        container,
        new DeployCallback()
      );
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  /** The container that saves `current` overlaid with `values` as Document_Settings.Default. */
  @TestVisible
  private static Metadata.DeployContainer buildContainer(
    Document_Settings__mdt current,
    Map<String, Object> values
  ) {
    String ns = namespace();
    String prefix = String.isBlank(ns) ? '' : ns + '__';
    SettingsInfo s = settingsInfo(current);
    for (String key : values.keySet()) {
      Object v = values.get(key);
      String str = v == null ? null : String.valueOf(v).trim();
      switch on key {
        when 'hostedEnabled' {
          s.hostedEnabled = toBoolean(v);
        }
        when 'warnOnNativeFallback' {
          s.warnOnNativeFallback = toBoolean(v);
        }
        when 'publishEvents' {
          s.publishEvents = toBoolean(v);
        }
        when 'namedCredential' {
          if (String.isNotBlank(str) && !API_NAME.matcher(str).matches()) {
            throw new ODException(
              '"' + str + '" is not a valid Named Credential name.'
            );
          }
          s.namedCredential = String.isBlank(str) ? null : str;
        }
        when 'brandPrimaryColor' {
          if (String.isNotBlank(str) && !HEX_COLOR.matcher(str).matches()) {
            throw new ODException(
              'The brand colour must be a hex colour such as #0176d3.'
            );
          }
          s.brandPrimaryColor = String.isBlank(str) ? null : str;
        }
        when 'brandLogoUrl' {
          if (
            String.isNotBlank(str) &&
            !(str.toLowerCase().startsWith('https://') || str.startsWith('/'))
          ) {
            throw new ODException(
              'The logo URL must start with https:// or /.'
            );
          }
          s.brandLogoUrl = String.isBlank(str) ? null : str.left(255);
        }
        when 'brandCompanyName' {
          s.brandCompanyName = String.isBlank(str) ? null : str.left(255);
        }
        when 'maxChildRows' {
          Decimal d = ODMergeEngine.toDecimal(v);
          if (d == null || d < 1 || d > 50000) {
            throw new ODException(
              'Max child rows must be a number from 1 to 50,000.'
            );
          }
          s.maxChildRows = d.intValue();
        }
        when 'retentionDays' {
          Decimal d = ODMergeEngine.toDecimal(v);
          if (String.isNotBlank(str) && (d == null || d < 1 || d > 3650)) {
            throw new ODException(
              'Keep generations for 1 to 3,650 days, or leave it blank to keep them all.'
            );
          }
          s.retentionDays = String.isBlank(str) ? null : d.intValue();
        }
        when 'abandonedAfterMinutes' {
          Decimal d = ODMergeEngine.toDecimal(v);
          if (String.isNotBlank(str) && (d == null || d < 5 || d > 10080)) {
            throw new ODException(
              'Abandoned after must be 5 to 10,080 minutes, or blank for 60.'
            );
          }
          s.abandonedAfterMinutes = String.isBlank(str)
            ? ODSettings.DEFAULT_ABANDONED_MINUTES
            : d.intValue();
        }
        when 'emailFromAddress' {
          if (String.isNotBlank(str) && !ODEmailService.isAddress(str)) {
            throw new ODException(
              '"' + str + '" is not a valid email address for the From address.'
            );
          }
          s.emailFromAddress = String.isBlank(str) ? null : str;
        }
        when 'emailLogActivity' {
          s.emailLogActivity = toBoolean(v);
        }
        when 'emailAllowedDomains' {
          s.emailAllowedDomains = ODEmailService.normaliseDomains(str);
        }
        when 'emailFromAutomation' {
          s.emailFromAutomation = toBoolean(v);
        }
        when else {
          throw new ODException('"' + key + '" is not a setting.');
        }
      }
    }
    if (s.hostedEnabled == true && String.isBlank(s.namedCredential)) {
      throw new ODException(
        'Choose the Named Credential of the hosted renderer before turning it on.'
      );
    }
    Metadata.CustomMetadata md = new Metadata.CustomMetadata();
    md.fullName = prefix + 'Document_Settings.Default';
    md.label = 'Default';
    md.values.add(field(prefix, 'Hosted_Renderer_Enabled__c', s.hostedEnabled));
    md.values.add(field(prefix, 'Named_Credential__c', s.namedCredential));
    md.values.add(
      field(prefix, 'Warn_On_Native_Fallback__c', s.warnOnNativeFallback)
    );
    md.values.add(field(prefix, 'Brand_Primary_Color__c', s.brandPrimaryColor));
    md.values.add(field(prefix, 'Brand_Logo_Url__c', s.brandLogoUrl));
    md.values.add(field(prefix, 'Brand_Company_Name__c', s.brandCompanyName));
    md.values.add(field(prefix, 'Publish_Events__c', s.publishEvents));
    md.values.add(
      field(
        prefix,
        'Max_Child_Rows__c',
        s.maxChildRows == null ? ODQueryPlanner.CHILD_ROW_CAP : s.maxChildRows
      )
    );
    md.values.add(
      field(prefix, 'Generation_Retention_Days__c', s.retentionDays)
    );
    md.values.add(
      field(
        prefix,
        'Abandoned_After_Minutes__c',
        s.abandonedAfterMinutes == null
          ? ODSettings.DEFAULT_ABANDONED_MINUTES
          : s.abandonedAfterMinutes
      )
    );
    // Not edited by the wizard: keep the stored value.
    md.values.add(
      field(prefix, 'Bulk_Parallel_Jobs__c', current.Bulk_Parallel_Jobs__c)
    );
    md.values.add(field(prefix, 'Email_From_Address__c', s.emailFromAddress));
    md.values.add(field(prefix, 'Email_Log_Activity__c', s.emailLogActivity));
    md.values.add(
      field(prefix, 'Email_Allowed_Domains__c', s.emailAllowedDomains)
    );
    md.values.add(
      field(prefix, 'Email_From_Automation__c', s.emailFromAutomation)
    );
    Metadata.DeployContainer container = new Metadata.DeployContainer();
    container.addMetadata(md);
    return container;
  }

  private static Metadata.CustomMetadataValue field(
    String prefix,
    String name,
    Object value
  ) {
    Metadata.CustomMetadataValue v = new Metadata.CustomMetadataValue();
    v.field = prefix + name;
    v.value = value;
    return v;
  }

  /** Pending, Succeeded or "Failed: <message>". */
  @AuraEnabled
  public static String getDeploymentStatus(Id deploymentId) {
    try {
      if (deploymentId == null) {
        throw new ODException('No deployment to check.');
      }
      Document_Setup_Status__c s = statusRow(String.valueOf(deploymentId));
      if (s == null) {
        return STATUS_PENDING;
      }
      if (s.Status__c == STATUS_SUCCEEDED) {
        return STATUS_SUCCEEDED;
      }
      return STATUS_FAILED +
        ': ' +
        (String.isBlank(s.Message__c) ? 'unknown error' : s.Message__c);
    } catch (Exception e) {
      throw ODGenerateController.auraError(e);
    }
  }

  /** Records the outcome of a settings deployment for getDeploymentStatus. */
  public class DeployCallback implements Metadata.DeployCallback {
    public void handleResult(
      Metadata.DeployResult result,
      Metadata.DeployCallbackContext context
    ) {
      recordResult(result);
    }
  }

  @TestVisible
  private static void recordResult(Metadata.DeployResult result) {
    if (result == null || result.id == null) {
      return;
    }
    Boolean ok = result.status == Metadata.DeployStatus.SUCCEEDED;
    String message;
    if (!ok) {
      message = result.errorMessage;
      if (result.details != null && result.details.componentFailures != null) {
        for (Metadata.DeployMessage m : result.details.componentFailures) {
          if (String.isNotBlank(m.problem)) {
            message = m.problem;
            break;
          }
        }
      }
    }
    String key = String.valueOf(result.id);
    Document_Setup_Status__c row = statusRow(key);
    if (row == null) {
      row = new Document_Setup_Status__c(Name = key);
    }
    row.Status__c = ok ? STATUS_SUCCEEDED : STATUS_FAILED;
    row.Message__c = message == null ? null : message.left(255);
    // A protected custom setting written only by the package; the callback has no user to check.
    Database.upsert(row, AccessLevel.SYSTEM_MODE);
    pruneStatusRows();
  }

  // The status setting is protected and written only by this class, so it is read in system mode:
  // the wizard user may have no access to custom setting data.
  private static Document_Setup_Status__c statusRow(String key) {
    List<Document_Setup_Status__c> rows = [
      SELECT Id, Name, Status__c, Message__c
      FROM Document_Setup_Status__c
      WHERE Name = :key
      WITH SYSTEM_MODE
      LIMIT 1
    ];
    return rows.isEmpty() ? null : rows[0];
  }

  /** Keeps the status setting small: the 50 most recent rows. */
  private static void pruneStatusRows() {
    Integer extra =
      [
        SELECT COUNT()
        FROM Document_Setup_Status__c
        WITH SYSTEM_MODE
        LIMIT 10000
      ] - 50;
    if (extra <= 0) {
      return;
    }
    List<Document_Setup_Status__c> old = [
      SELECT Id
      FROM Document_Setup_Status__c
      WITH SYSTEM_MODE
      ORDER BY CreatedDate ASC
      LIMIT :extra
    ];
    Database.delete(old, AccessLevel.SYSTEM_MODE);
  }

  // ------------------------------------------------------------------ hosted renderer

  /** GET callout:<Named Credential>/v1/health. Never throws for connection problems. */
  @AuraEnabled
  public static ConnectionResult testHostedConnection() {
    ConnectionResult r = new ConnectionResult();
    try {
      Document_Settings__mdt s = ODSettings.get();
      if (String.isBlank(s.Named_Credential__c)) {
        r.message = 'Set the Named Credential of the hosted renderer first.';
        return r;
      }
      HttpRequest req = new HttpRequest();
      req.setEndpoint('callout:' + s.Named_Credential__c.trim() + HEALTH_PATH);
      req.setMethod('GET');
      req.setTimeout(20000);
      req.setHeader('Accept', 'application/json');
      Long t0 = System.currentTimeMillis();
      HttpResponse res = new Http().send(req);
      r.ms = (Integer) (System.currentTimeMillis() - t0);
      r.status = res.getStatusCode();
      r.ok = r.status == 200;
      r.message = healthMessage(res);
    } catch (Exception e) {
      r.ok = false;
      r.message = 'The hosted renderer could not be reached: ' + e.getMessage();
    }
    return r;
  }

  private static String healthMessage(HttpResponse res) {
    Map<String, Object> body;
    try {
      body = (Map<String, Object>) JSON.deserializeUntyped(res.getBody());
    } catch (Exception e) {
      body = new Map<String, Object>();
    }
    if (res.getStatusCode() == 200) {
      Object version = body.get('version');
      Object engine = body.get('engine');
      return 'Connected' +
        (version == null ? '' : ', version ' + String.valueOf(version)) +
        (engine == null ? '' : ', engine ' + String.valueOf(engine)) +
        '.';
    }
    Object err = body.get('error');
    return 'The hosted renderer returned ' +
      res.getStatusCode() +
      (err == null ? '.' : ': ' + String.valueOf(err).left(300));
  }

  // ------------------------------------------------------------------ helpers

  /** True when the running user has any of the given system permissions (from profile or permission sets). */
  @TestVisible
  private static Boolean callerHas(List<String> permissionFields) {
    String filter = '';
    for (String f : permissionFields) {
      filter += (filter == '' ? '' : ' OR ') + 'PermissionSet.' + f + ' = TRUE';
    }
    try {
      return Database.countQueryWithBinds(
          'SELECT COUNT() FROM PermissionSetAssignment WHERE AssigneeId = :uid AND (' +
            filter +
            ')',
          new Map<String, Object>{ 'uid' => UserInfo.getUserId() },
          AccessLevel.USER_MODE
        ) > 0;
    } catch (Exception e) {
      return false;
    }
  }

  private static Boolean toBoolean(Object v) {
    if (v instanceof Boolean) {
      return (Boolean) v;
    }
    return v != null && 'true'.equalsIgnoreCase(String.valueOf(v).trim());
  }

  /** The package namespace, or null when unpackaged. */
  public static String namespace() {
    String n = ODSetupController.class.getName();
    return n.contains('.') ? n.substringBefore('.') : null;
  }
}
