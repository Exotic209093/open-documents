/**
 * Test data and doubles shared by the Open Documents Apex tests.
 */
@IsTest
public class ODTestFactory {
  private static Integer userCounter = 0;

  /** Inserts an active template with one published version. */
  public static Document_Template__c template(
    String name,
    String rootObject,
    String body
  ) {
    return insertTemplate(name, rootObject, body, 'Published');
  }

  /** Inserts an active template whose only version is a draft. */
  public static Document_Template__c draftTemplate(
    String name,
    String rootObject,
    String body
  ) {
    return insertTemplate(name, rootObject, body, 'Draft');
  }

  private static Document_Template__c insertTemplate(
    String name,
    String rootObject,
    String body,
    String status
  ) {
    Document_Template__c t = new Document_Template__c(
      Name = name,
      Root_Object__c = rootObject,
      Active__c = true,
      Page_Size__c = 'A4',
      Orientation__c = 'Portrait',
      Margin_mm__c = 20,
      Preferred_Renderer__c = 'Auto'
    );
    insert t;
    Document_Template_Version__c v = new Document_Template_Version__c(
      Template__c = t.Id,
      Version_Number__c = 1,
      Status__c = status,
      Body_Html__c = body,
      Css__c = 'body { font-size: 10pt; }'
    );
    insert v;
    if (status == 'Published') {
      t.Active_Version__c = v.Id;
      update t;
    }
    return t;
  }

  public static Account accountWithContacts(String name, Integer contacts) {
    Account a = new Account(
      Name = name,
      BillingCity = 'London',
      BillingStreet = '1 High Street',
      Phone = '0123'
    );
    insert a;
    List<Contact> cs = new List<Contact>();
    for (Integer i = 0; i < contacts; i++) {
      cs.add(new Contact(LastName = 'Contact ' + i, AccountId = a.Id));
    }
    insert cs;
    return a;
  }

  public static List<Account> accounts(Integer n) {
    List<Account> accs = new List<Account>();
    for (Integer i = 0; i < n; i++) {
      accs.add(new Account(Name = 'Bulk ' + i));
    }
    insert accs;
    return accs;
  }

  /**
   * A user with the Minimum Access profile plus the given permission sets. `accountFields`
   * non-null also grants Account read with read access to only those Account fields.
   */
  public static User user(
    List<String> permissionSets,
    List<String> accountFields,
    String locale
  ) {
    User u;
    System.runAs(new User(Id = UserInfo.getUserId())) {
      userCounter++;
      Profile p = [
        SELECT Id
        FROM Profile
        WHERE Name = 'Minimum Access - Salesforce'
        LIMIT 1
      ];
      String uniq = String.valueOf(Datetime.now().getTime()) + userCounter;
      u = new User(
        Alias = 'odt' + userCounter,
        Email = 'od-test@example.com',
        EmailEncodingKey = 'UTF-8',
        LastName = 'OD Test ' + userCounter,
        LanguageLocaleKey = 'en_US',
        LocaleSidKey = locale == null ? 'en_US' : locale,
        ProfileId = p.Id,
        TimeZoneSidKey = 'Europe/London',
        Username = 'od-test-' + uniq + '@example.com'
      );
      insert u;
      List<PermissionSetAssignment> psas = new List<PermissionSetAssignment>();
      for (PermissionSet ps : [
        SELECT Id
        FROM PermissionSet
        WHERE Name IN :permissionSets
      ]) {
        psas.add(
          new PermissionSetAssignment(
            AssigneeId = u.Id,
            PermissionSetId = ps.Id
          )
        );
      }
      if (accountFields != null) {
        PermissionSet ps = new PermissionSet(
          Name = 'OD_Test_Account_' + userCounter,
          Label = 'OD Test Account ' + userCounter
        );
        insert ps;
        insert new ObjectPermissions(
          ParentId = ps.Id,
          SobjectType = 'Account',
          PermissionsRead = true,
          PermissionsEdit = true,
          PermissionsCreate = true
        );
        List<FieldPermissions> fps = new List<FieldPermissions>();
        for (String f : accountFields) {
          fps.add(
            new FieldPermissions(
              ParentId = ps.Id,
              SobjectType = 'Account',
              Field = 'Account.' + f,
              PermissionsRead = true
            )
          );
        }
        insert fps;
        psas.add(
          new PermissionSetAssignment(
            AssigneeId = u.Id,
            PermissionSetId = ps.Id
          )
        );
      }
      insert psas;
    }
    return u;
  }

  private static User cachedAdmin;
  private static User cachedBasic;

  /**
   * A Standard User holding Open_Documents_Admin, created once per test. Tests run their
   * Open Documents code inside System.runAs(ODTestFactory.adminUser()), so they pass
   * whoever runs them (a package version build runs as an admin without our permission sets).
   */
  public static User adminUser() {
    if (cachedAdmin == null) {
      cachedAdmin = standardUser('Open_Documents_Admin', 'admin');
    }
    return cachedAdmin;
  }

  /** A Standard User holding Open_Documents_User, created once per test. */
  public static User basicUser() {
    if (cachedBasic == null) {
      cachedBasic = standardUser('Open_Documents_User', 'user');
    }
    return cachedBasic;
  }

  /** A second Standard User holding Open_Documents_User (not cached), for sharing tests. */
  public static User anotherBasicUser() {
    return standardUser('Open_Documents_User', 'user');
  }

  /**
   * A user with every object and field permission of Open_Documents_Admin, but not the
   * Manage Locked Templates custom permission: a template author who can't change locked templates.
   */
  public static User authorWithoutLockPermission() {
    System.runAs(new User(Id = UserInfo.getUserId())) {
      Id src = [
        SELECT Id
        FROM PermissionSet
        WHERE Name = 'Open_Documents_Admin'
        LIMIT 1
      ]
      .Id;
      PermissionSet ps = new PermissionSet(
        Name = 'OD_Test_Author',
        Label = 'OD Test Author'
      );
      insert ps;
      List<ObjectPermissions> ops = new List<ObjectPermissions>();
      for (ObjectPermissions op : [
        SELECT
          SobjectType,
          PermissionsRead,
          PermissionsCreate,
          PermissionsEdit,
          PermissionsDelete,
          PermissionsViewAllRecords,
          PermissionsModifyAllRecords
        FROM ObjectPermissions
        WHERE ParentId = :src
      ]) {
        ObjectPermissions c = op.clone(false, true);
        c.ParentId = ps.Id;
        ops.add(c);
      }
      insert ops;
      List<FieldPermissions> fps = new List<FieldPermissions>();
      for (FieldPermissions fp : [
        SELECT SobjectType, Field, PermissionsRead, PermissionsEdit
        FROM FieldPermissions
        WHERE ParentId = :src
      ]) {
        FieldPermissions c = fp.clone(false, true);
        c.ParentId = ps.Id;
        fps.add(c);
      }
      insert fps;
    }
    return user(new List<String>{ 'OD_Test_Author' }, null, null);
  }

  private static User cachedNoAccess;

  /** A Standard User with no Open Documents permission set, created once per test. */
  public static User noAccessUser() {
    if (cachedNoAccess == null) {
      cachedNoAccess = standardUser(null, 'none');
    }
    return cachedNoAccess;
  }

  private static User cachedSysAdmin;

  /**
   * A System Administrator holding Open_Documents_Admin, for setup tasks that need Manage Users
   * and Customize Application (ODSetupController).
   */
  public static User sysAdminUser() {
    if (cachedSysAdmin == null) {
      cachedSysAdmin = standardUser(
        'Open_Documents_Admin',
        'sysadmin',
        'System Administrator'
      );
    }
    return cachedSysAdmin;
  }

  private static User standardUser(String permissionSetName, String tag) {
    return standardUser(permissionSetName, tag, 'Standard User');
  }

  private static User standardUser(
    String permissionSetName,
    String tag,
    String profileName
  ) {
    User u;
    // The inserts run as the current user inside runAs, which avoids MIXED_DML_OPERATION.
    System.runAs(new User(Id = UserInfo.getUserId())) {
      userCounter++;
      Profile p = [SELECT Id FROM Profile WHERE Name = :profileName LIMIT 1];
      String uniq =
        String.valueOf(Math.abs(Crypto.getRandomLong())) + userCounter;
      u = new User(
        Alias = 'od' + tag.left(1) + userCounter,
        Email = 'od-test@example.com',
        EmailEncodingKey = 'UTF-8',
        LastName = 'OD ' + tag + ' ' + userCounter,
        LanguageLocaleKey = 'en_US',
        LocaleSidKey = 'en_US',
        ProfileId = p.Id,
        TimeZoneSidKey = 'Europe/London',
        Username = 'od-' + tag + '-' + uniq + '@example.com.opendocs'
      );
      insert u;
      if (permissionSetName != null) {
        insert new PermissionSetAssignment(
          AssigneeId = u.Id,
          PermissionSetId = [
            SELECT Id
            FROM PermissionSet
            WHERE Name = :permissionSetName
            LIMIT 1
          ]
          .Id
        );
      }
    }
    return u;
  }

  /** A syntactically valid Id for `t` that matches no record. */
  public static Id fakeId(Schema.SObjectType t) {
    return Id.valueOf(t.getDescribe().getKeyPrefix() + '000000000000');
  }

  /** Renderer double: returns a small fake PDF and counts calls. */
  public class FakeRenderer implements ODRenderer {
    public Integer calls = 0;
    public Boolean fail = false;
    /** MergeResult.watermark of each render, in order. */
    public List<String> watermarks = new List<String>();
    public Blob render(ODMergeService.MergeResult merged) {
      calls++;
      watermarks.add(merged.watermark);
      if (fail) {
        throw new ODException('Fake renderer failure');
      }
      return Blob.valueOf('%PDF-1.4 fake ' + merged.fileName);
    }
    public String name() {
      return 'Native';
    }
  }

  /** Callout mock for the hosted renderer. */
  public class HostedMock implements HttpCalloutMock {
    public Integer status = 200;
    public String body;
    public HttpRequest lastRequest;
    /** Name the page count header is sent under (proxies may lower-case it). */
    public String pageCountHeader = 'X-Page-Count';
    /** False acts as a service version that ignores the watermark. */
    public Boolean drawsWatermark = true;
    /** Health `features`; null acts as a service version from before features (1.1.0). */
    public List<String> features;
    /** GET /v1/health status; anything but 200 answers with a JSON error. */
    public Integer healthStatus = 200;
    /** GET /v1/health calls answered. */
    public Integer healthCalls = 0;
    public HTTPResponse respond(HttpRequest req) {
      HttpResponse res = new HttpResponse();
      if (req.getEndpoint().endsWith(ODHostedRenderer.HEALTH_PATH)) {
        healthCalls++;
        Map<String, Object> health = new Map<String, Object>{
          'ok' => true,
          'version' => features == null ? '1.1.0' : '1.2.0'
        };
        if (features != null) {
          health.put('features', features);
        }
        res.setStatusCode(healthStatus);
        res.setBody(
          healthStatus == 200
            ? JSON.serialize(health)
            : '{"error":"Render worker is not ready"}'
        );
        return res;
      }
      lastRequest = req;
      res.setStatusCode(status);
      if (status == 200) {
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader(pageCountHeader, '3');
        if (drawsWatermark && req.getBody().contains('"watermark"')) {
          res.setHeader('X-Watermark', 'applied');
        }
        res.setBodyAsBlob(Blob.valueOf('%PDF-1.7 hosted'));
      } else {
        res.setStatus('Error');
        res.setBody(body == null ? '{"error":"Engine overloaded"}' : body);
      }
      return res;
    }
  }

  /** Settings with the hosted renderer switched on. */
  public static Document_Settings__mdt hostedSettings() {
    return new Document_Settings__mdt(
      DeveloperName = 'Default',
      Hosted_Renderer_Enabled__c = true,
      Named_Credential__c = 'OD_Renderer',
      Warn_On_Native_Fallback__c = true,
      Max_Child_Rows__c = 5000,
      Publish_Events__c = true
    );
  }

  /** Settings for the email tests: defaults plus the given email values. */
  public static Document_Settings__mdt emailSettings(
    String fromAddress,
    String allowedDomains,
    Boolean fromAutomation,
    Boolean logActivity
  ) {
    return new Document_Settings__mdt(
      DeveloperName = 'Default',
      Hosted_Renderer_Enabled__c = false,
      Warn_On_Native_Fallback__c = true,
      Max_Child_Rows__c = 5000,
      Email_From_Address__c = fromAddress,
      Email_Allowed_Domains__c = allowedDomains,
      Email_From_Automation__c = fromAutomation,
      Email_Log_Activity__c = logActivity
    );
  }

  /** An OrgWideEmailAddress row for ODEmailService.orgWideOverride (tests can't insert them). */
  public static OrgWideEmailAddress orgWide(String address, Boolean verified) {
    return (OrgWideEmailAddress) JSON.deserialize(
      JSON.serialize(
        new Map<String, Object>{
          'attributes' => new Map<String, Object>{
            'type' => 'OrgWideEmailAddress'
          },
          'Id' => fakeId(OrgWideEmailAddress.SObjectType),
          'Address' => address,
          'IsVerified' => verified
        }
      ),
      OrgWideEmailAddress.class
    );
  }

  /**
   * Email sender double for ODEmailService.sender: records what would be sent. With
   * refuseOrgWide, emails that use an org-wide address fail as Salesforce fails them when the
   * user's profile may not use it.
   */
  public class FakeEmailSender implements ODEmailService.Sender {
    public Integer calls = 0;
    public Boolean refuseOrgWide = false;
    public List<Messaging.SingleEmailMessage> sent = new List<Messaging.SingleEmailMessage>();
    public List<ODEmailService.Outcome> send(
      List<Messaging.SingleEmailMessage> emails
    ) {
      calls++;
      List<ODEmailService.Outcome> out = new List<ODEmailService.Outcome>();
      for (Messaging.SingleEmailMessage e : emails) {
        ODEmailService.Outcome o = new ODEmailService.Outcome();
        if (refuseOrgWide && e.getOrgWideEmailAddressId() != null) {
          o.error = 'Not allowed to use this org-wide email address.';
          o.senderRefused = true;
        } else {
          o.success = true;
          sent.add(e);
        }
        out.add(o);
      }
      return out;
    }
  }

  /** True when this org can send single emails (deliverability on). Sandboxes often can't. */
  public static Boolean canSendEmail() {
    try {
      Messaging.reserveSingleEmailCapacity(1);
      return true;
    } catch (Exception e) {
      return false;
    }
  }
}
