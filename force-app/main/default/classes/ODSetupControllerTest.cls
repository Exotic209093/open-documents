@IsTest
private class ODSetupControllerTest {
  /** A DeployRequest-style Id (prefix 0Af) for the callback seams; no record exists. */
  private static Id deploymentId(String suffix) {
    return Id.valueOf('0Af' + suffix.leftPad(12, '0'));
  }

  @IsTest
  static void statusReportsCountsSettingsAndBranding() {
    User admin = ODTestFactory.sysAdminUser();
    ODTestFactory.basicUser();
    System.runAs(admin) {
      ODTestFactory.template('Status', 'Account', '{{Name}}');
      ODSampleInstaller.overrideJson = '[{"name":"Status","rootObject":"Account","bodyHtml":"x"}]';
      ODSetupController.Status st = ODSetupController.getStatus();
      Assert.isTrue(st.adminCount >= 1, 'admin count ' + st.adminCount);
      Assert.isTrue(st.userCount >= 1, 'user count ' + st.userCount);
      Assert.areEqual(1, st.templateCount);
      Assert.isTrue(st.hasSamples);
      Assert.isNotNull(st.settings);
      Assert.isNotNull(
        st.branding.get('primarycolor'),
        String.valueOf(st.branding)
      );
      Assert.isNotNull(st.emailDeliverability);
      Assert.isFalse(st.hasGenerated, 'no generation yet');
      Assert.isTrue(
        new Set<String>{ 'settings', 'theme', 'default' }
          .contains((String) st.branding.get('source'))
      );

      // A failed run doesn't count; a succeeded one does.
      insert new Document_Generation__c(
        Status__c = ODGenerationService.STATUS_FAILED,
        Renderer__c = 'Native'
      );
      Assert.isFalse(ODSetupController.getStatus().hasGenerated);
      insert new Document_Generation__c(
        Status__c = ODGenerationService.STATUS_SUCCEEDED,
        Renderer__c = 'Native'
      );
      Assert.isTrue(ODSetupController.getStatus().hasGenerated);

      ODSampleInstaller.overrideJson = 'not json';
      Assert.isFalse(ODSetupController.getStatus().hasSamples);
      ODSampleInstaller.overrideJson = '[]';
      Assert.isFalse(ODSetupController.getStatus().hasSamples);
    }
  }

  @IsTest
  static void searchAndAssignPermissionSets() {
    User admin = ODTestFactory.sysAdminUser();
    User basic = ODTestFactory.basicUser();
    User plain;
    System.runAs(new User(Id = UserInfo.getUserId())) {
      plain = ODTestFactory.user(new List<String>(), null, null);
    }
    System.runAs(admin) {
      List<ODSetupController.UserRow> rows = ODSetupController.searchUsers(
        'OD user'
      );
      ODSetupController.UserRow found;
      for (ODSetupController.UserRow r : rows) {
        if (r.id == basic.Id) {
          found = r;
        }
      }
      Assert.isNotNull(found, String.valueOf(rows));
      Assert.isTrue(found.hasUser);
      Assert.isFalse(found.hasAdmin);

      Test.startTest();
      Integer added = ODSetupController.assignPermissionSet(
        new List<Id>{ basic.Id, plain.Id, plain.Id, null },
        'Admin'
      );
      Assert.areEqual(2, added);
      Assert.areEqual(
        0,
        ODSetupController.assignPermissionSet(
          new List<Id>{ basic.Id },
          'admin'
        ),
        'existing assignments are skipped'
      );
      Assert.areEqual(
        1,
        ODSetupController.assignPermissionSet(new List<Id>{ plain.Id }, 'User')
      );
      Assert.areEqual(0, ODSetupController.assignPermissionSet(null, 'User'));
      Test.stopTest();
      try {
        ODSetupController.assignPermissionSet(
          new List<Id>{ plain.Id },
          'Owner'
        );
        Assert.fail('unknown set');
      } catch (AuraHandledException e) {
        Assert.isTrue(e.getMessage().contains('Admin or User'), e.getMessage());
      }
    }
    Assert.areEqual(
      2,
      [
        SELECT COUNT()
        FROM PermissionSetAssignment
        WHERE
          AssigneeId = :plain.Id
          AND PermissionSet.Name LIKE 'Open_Documents_%'
      ]
    );
  }

  @IsTest
  static void nonAdminsCannotAssignOrSaveSettings() {
    System.runAs(ODTestFactory.adminUser()) {
      Assert.isFalse(
        ODSetupController.callerHas(
          new List<String>{ 'PermissionsManageUsers' }
        )
      );
      try {
        ODSetupController.assignPermissionSet(
          new List<Id>{ UserInfo.getUserId() },
          'User'
        );
        Assert.fail('needs Manage Users');
      } catch (AuraHandledException e) {
        Assert.isTrue(
          e.getMessage().contains('Assign Permission Sets'),
          e.getMessage()
        );
      }
      try {
        ODSetupController.saveSettings(
          new Map<String, Object>{ 'brandCompanyName' => 'X' }
        );
        Assert.fail('needs Customize Application');
      } catch (AuraHandledException e) {
        Assert.isTrue(
          e.getMessage().contains('Customize Application'),
          e.getMessage()
        );
      }
    }
  }

  @IsTest
  static void saveSettingsBuildsTheCustomMetadataRecord() {
    System.runAs(ODTestFactory.sysAdminUser()) {
      ODSetupController.fakeDeploymentId = deploymentId('001');
      Id depId = ODSetupController.saveSettings(
        new Map<String, Object>{
          'hostedEnabled' => 'true',
          'namedCredential' => 'OD_Renderer',
          'warnOnNativeFallback' => false,
          'brandPrimaryColor' => '#123abc',
          'brandLogoUrl' => 'https://example.com/logo.png',
          'brandCompanyName' => 'Acme',
          'maxChildRows' => 2500,
          'publishEvents' => false
        }
      );
      Assert.areEqual(ODSetupController.fakeDeploymentId, depId);
      Metadata.CustomMetadata md = (Metadata.CustomMetadata) ODSetupController.lastContainer.getMetadata()[0];
      Assert.areEqual('Document_Settings.Default', md.fullName);
      Map<String, Object> values = new Map<String, Object>();
      for (Metadata.CustomMetadataValue v : md.values) {
        values.put(v.field, v.value);
      }
      Assert.areEqual(true, values.get('Hosted_Renderer_Enabled__c'));
      Assert.areEqual('OD_Renderer', values.get('Named_Credential__c'));
      Assert.areEqual(false, values.get('Warn_On_Native_Fallback__c'));
      Assert.areEqual('#123abc', values.get('Brand_Primary_Color__c'));
      Assert.areEqual(
        'https://example.com/logo.png',
        values.get('Brand_Logo_Url__c')
      );
      Assert.areEqual('Acme', values.get('Brand_Company_Name__c'));
      Assert.areEqual(2500, values.get('Max_Child_Rows__c'));
      Assert.areEqual(false, values.get('Publish_Events__c'));

      // Values not given keep the current ones.
      ODSettings.testOverride = ODTestFactory.hostedSettings();
      ODSettings.testOverride.Bulk_Parallel_Jobs__c = 8;
      Metadata.DeployContainer c = ODSetupController.buildContainer(
        ODSettings.get(),
        new Map<String, Object>{ 'brandCompanyName' => ' ' }
      );
      Map<String, Object> kept = new Map<String, Object>();
      for (
        Metadata.CustomMetadataValue v : ((Metadata.CustomMetadata) c.getMetadata()[0])
          .values
      ) {
        kept.put(v.field, v.value);
      }
      Assert.areEqual('OD_Renderer', kept.get('Named_Credential__c'));
      Assert.isNull(kept.get('Brand_Company_Name__c'));
      Assert.areEqual(
        8,
        ((Decimal) kept.get('Bulk_Parallel_Jobs__c')).intValue(),
        'the wizard keeps Bulk_Parallel_Jobs__c'
      );
      Assert.areEqual(
        true,
        kept.get('Publish_Events__c'),
        'events stay on unless switched off'
      );

      Map<String, Object> bad = new Map<String, Object>{
        'namedCredential' => 'bad name!',
        'brandPrimaryColor' => 'blue',
        'brandLogoUrl' => 'javascript:alert(1)',
        'maxChildRows' => 0,
        'unknownKey' => 'x'
      };
      for (String k : bad.keySet()) {
        try {
          ODSetupController.saveSettings(
            new Map<String, Object>{ k => bad.get(k) }
          );
          Assert.fail(k + ' should be rejected');
        } catch (AuraHandledException e) {
          Assert.isTrue(String.isNotBlank(e.getMessage()), k);
        }
      }
      ODSettings.testOverride = new Document_Settings__mdt(
        DeveloperName = 'Default'
      );
      try {
        ODSetupController.saveSettings(
          new Map<String, Object>{ 'hostedEnabled' => true }
        );
        Assert.fail('hosted needs a named credential');
      } catch (AuraHandledException e) {
        Assert.isTrue(
          e.getMessage().contains('Named Credential'),
          e.getMessage()
        );
      }
      Assert.areEqual(
        ODSetupController.fakeDeploymentId,
        ODSetupController.saveSettings(null)
      );
    }
  }

  @IsTest
  static void deployCallbackRecordsStatus() {
    System.runAs(ODTestFactory.sysAdminUser()) {
      Id okId = deploymentId('002');
      Id badId = deploymentId('003');
      Assert.areEqual('Pending', ODSetupController.getDeploymentStatus(okId));

      Metadata.DeployResult ok = new Metadata.DeployResult();
      ok.id = okId;
      ok.status = Metadata.DeployStatus.SUCCEEDED;
      new ODSetupController.DeployCallback()
        .handleResult(ok, new Metadata.DeployCallbackContext());
      Assert.areEqual('Succeeded', ODSetupController.getDeploymentStatus(okId));

      Metadata.DeployResult bad = new Metadata.DeployResult();
      bad.id = badId;
      bad.status = Metadata.DeployStatus.FAILED;
      bad.errorMessage = 'General failure';
      Metadata.DeployMessage dm = new Metadata.DeployMessage();
      dm.problem = 'Field is not writeable';
      bad.details = new Metadata.DeployDetails();
      bad.details.componentFailures = new List<Metadata.DeployMessage>{ dm };
      ODSetupController.recordResult(bad);
      Assert.areEqual(
        'Failed: Field is not writeable',
        ODSetupController.getDeploymentStatus(badId)
      );
      bad.details = null;
      bad.errorMessage = null;
      ODSetupController.recordResult(bad);
      Assert.areEqual(
        'Failed: unknown error',
        ODSetupController.getDeploymentStatus(badId)
      );
      ODSetupController.recordResult(null);

      // Only the 50 most recent results are kept.
      List<Document_Setup_Status__c> old = new List<Document_Setup_Status__c>();
      for (Integer i = 0; i < 52; i++) {
        old.add(
          new Document_Setup_Status__c(
            Name = 'old' + i,
            Status__c = 'Succeeded'
          )
        );
      }
      insert old;
      Metadata.DeployResult latest = new Metadata.DeployResult();
      latest.id = deploymentId('009');
      latest.status = Metadata.DeployStatus.SUCCEEDED;
      ODSetupController.recordResult(latest);
      Assert.areEqual(
        'Succeeded',
        ODSetupController.getDeploymentStatus(latest.id)
      );
      Assert.areEqual(50, [SELECT COUNT() FROM Document_Setup_Status__c]);
      try {
        ODSetupController.getDeploymentStatus(null);
        Assert.fail('id required');
      } catch (AuraHandledException e) {
        Assert.isTrue(e.getMessage().contains('No deployment'));
      }
    }
  }

  private class HealthMock implements HttpCalloutMock {
    Integer status;
    String body;
    Boolean fail = false;
    HealthMock(Integer status, String body) {
      this.status = status;
      this.body = body;
    }
    public HttpResponse respond(HttpRequest req) {
      if (fail) {
        throw new CalloutException('Unauthorized endpoint');
      }
      Assert.areEqual('callout:OD_Renderer/v1/health', req.getEndpoint());
      Assert.areEqual('GET', req.getMethod());
      HttpResponse res = new HttpResponse();
      res.setStatusCode(status);
      res.setBody(body);
      return res;
    }
  }

  @IsTest
  static void testsTheHostedConnection() {
    System.runAs(ODTestFactory.sysAdminUser()) {
      ODSettings.testOverride = new Document_Settings__mdt(
        DeveloperName = 'Default'
      );
      ODSetupController.ConnectionResult none = ODSetupController.testHostedConnection();
      Assert.isFalse(none.ok);
      Assert.isTrue(none.message.contains('Named Credential'), none.message);

      ODSettings.testOverride = ODTestFactory.hostedSettings();
      // Callouts can't follow the user setup DML without a fresh test context.
      Test.startTest();
      Test.setMock(
        HttpCalloutMock.class,
        new HealthMock(
          200,
          '{"ok":true,"version":"1.2.0","engine":"docify 0.9"}'
        )
      );
      ODSetupController.ConnectionResult ok = ODSetupController.testHostedConnection();
      Assert.isTrue(ok.ok, ok.message);
      Assert.areEqual(200, ok.status);
      Assert.isNotNull(ok.ms);
      Assert.areEqual(
        'Connected, version 1.2.0, engine docify 0.9.',
        ok.message
      );

      Test.setMock(
        HttpCalloutMock.class,
        new HealthMock(401, '{"error":"Bad key"}')
      );
      ODSetupController.ConnectionResult denied = ODSetupController.testHostedConnection();
      Assert.isFalse(denied.ok);
      Assert.areEqual(
        'The hosted renderer returned 401: Bad key',
        denied.message
      );

      Test.setMock(HttpCalloutMock.class, new HealthMock(502, 'Bad gateway'));
      Assert.areEqual(
        'The hosted renderer returned 502.',
        ODSetupController.testHostedConnection().message
      );

      HealthMock broken = new HealthMock(200, '');
      broken.fail = true;
      Test.setMock(HttpCalloutMock.class, broken);
      ODSetupController.ConnectionResult down = ODSetupController.testHostedConnection();
      Assert.isFalse(down.ok);
      Assert.isTrue(
        down.message.contains('could not be reached'),
        down.message
      );
      Test.stopTest();
    }
  }

  @IsTest
  static void namespaceIsBlankWhenUnpackaged() {
    Assert.isTrue(
      ODSetupController.namespace() == null ||
        ODSetupController.namespace() != ''
    );
  }

  @IsTest
  static void logMaintenanceSettingsAndSchedule() {
    System.runAs(ODTestFactory.sysAdminUser()) {
      ODSettings.testOverride = new Document_Settings__mdt(
        DeveloperName = 'Default',
        Generation_Retention_Days__c = 365,
        Abandoned_After_Minutes__c = 45
      );
      ODSetupController.Status st = ODSetupController.getStatus();
      Assert.areEqual(365, st.settings.retentionDays.intValue());
      Assert.areEqual(45, st.settings.abandonedAfterMinutes.intValue());
      Assert.isFalse(st.maintenance.scheduled);

      Map<String, Object> values = containerValues(
        new Map<String, Object>{
          'retentionDays' => '90',
          'abandonedAfterMinutes' => 30
        }
      );
      Assert.areEqual(90, values.get('Generation_Retention_Days__c'));
      Assert.areEqual(30, values.get('Abandoned_After_Minutes__c'));
      values = containerValues(
        new Map<String, Object>{
          'retentionDays' => ' ',
          'abandonedAfterMinutes' => null
        }
      );
      Assert.isNull(
        values.get('Generation_Retention_Days__c'),
        'blank keeps everything'
      );
      Assert.areEqual(60, values.get('Abandoned_After_Minutes__c'));
      Assert.areEqual(
        365,
        ((Decimal) containerValues(new Map<String, Object>())
            .get('Generation_Retention_Days__c'))
          .intValue(),
        'kept when not given'
      );
      for (
        Map<String, Object> bad : new List<Map<String, Object>>{
          new Map<String, Object>{ 'retentionDays' => 0 },
          new Map<String, Object>{ 'retentionDays' => 5000 },
          new Map<String, Object>{ 'retentionDays' => 'soon' },
          new Map<String, Object>{ 'abandonedAfterMinutes' => 2 }
        }
      ) {
        try {
          ODSetupController.buildContainer(ODSettings.get(), bad);
          Assert.fail(bad + ' should be rejected');
        } catch (ODException e) {
          Assert.isTrue(String.isNotBlank(e.getMessage()));
        }
      }

      Test.startTest();
      ODSetupController.MaintenanceInfo m = ODSetupController.scheduleMaintenance();
      Assert.isTrue(m.scheduled);
      Assert.isNotNull(m.nextRun);
      ODSetupController.scheduleMaintenance();
      Assert.areEqual(
        1,
        [
          SELECT COUNT()
          FROM CronTrigger
          WHERE CronJobDetail.Name = :ODMaintenanceJob.JOB_NAME
        ],
        'scheduled once'
      );
      Assert.isTrue(ODSetupController.getStatus().maintenance.scheduled);
      System.abortJob(ODMaintenanceJob.scheduled().Id);
      Test.stopTest();
    }
    System.runAs(ODTestFactory.basicUser()) {
      try {
        ODSetupController.scheduleMaintenance();
        Assert.fail('users cannot delete generations');
      } catch (AuraHandledException e) {
        Assert.isTrue(e.getMessage().contains('Admin'), e.getMessage());
      }
    }
  }

  private static Map<String, Object> containerValues(
    Map<String, Object> changes
  ) {
    Metadata.DeployContainer c = ODSetupController.buildContainer(
      ODSettings.get(),
      changes
    );
    Map<String, Object> out = new Map<String, Object>();
    for (
      Metadata.CustomMetadataValue v : ((Metadata.CustomMetadata) c.getMetadata()[0])
        .values
    ) {
      out.put(v.field, v.value);
    }
    return out;
  }

  @IsTest
  static void emailSettingsAreReportedAndSaved() {
    System.runAs(ODTestFactory.sysAdminUser()) {
      ODSettings.testOverride = ODTestFactory.emailSettings(
        'billing@example.com',
        'example.com',
        false,
        true
      );
      ODSetupController.SettingsInfo s = ODSetupController.getStatus().settings;
      Assert.areEqual('billing@example.com', s.emailFromAddress);
      Assert.areEqual('example.com', s.emailAllowedDomains);
      Assert.isFalse(s.emailFromAutomation);
      Assert.isTrue(s.emailLogActivity);

      ODSetupController.fakeDeploymentId = deploymentId('002');
      ODSetupController.saveSettings(
        new Map<String, Object>{
          'emailFromAddress' => 'sales@example.com',
          'emailAllowedDomains' => 'Example.com; .partner.org',
          'emailFromAutomation' => true,
          'emailLogActivity' => 'false'
        }
      );
      Map<String, Object> values = new Map<String, Object>();
      for (
        Metadata.CustomMetadataValue v : ((Metadata.CustomMetadata) ODSetupController.lastContainer.getMetadata()[0])
          .values
      ) {
        values.put(v.field, v.value);
      }
      Assert.areEqual('sales@example.com', values.get('Email_From_Address__c'));
      Assert.areEqual(
        'example.com, .partner.org',
        values.get('Email_Allowed_Domains__c')
      );
      Assert.areEqual(true, values.get('Email_From_Automation__c'));
      Assert.areEqual(false, values.get('Email_Log_Activity__c'));

      // Clearing keeps the other values.
      ODSetupController.saveSettings(
        new Map<String, Object>{
          'emailFromAddress' => ' ',
          'emailAllowedDomains' => null
        }
      );
      values.clear();
      for (
        Metadata.CustomMetadataValue v : ((Metadata.CustomMetadata) ODSetupController.lastContainer.getMetadata()[0])
          .values
      ) {
        values.put(v.field, v.value);
      }
      Assert.isNull(values.get('Email_From_Address__c'));
      Assert.isNull(values.get('Email_Allowed_Domains__c'));
      Assert.areEqual(false, values.get('Email_From_Automation__c'));

      for (
        Map<String, Object> bad : new List<Map<String, Object>>{
          new Map<String, Object>{ 'emailFromAddress' => 'billing' },
          new Map<String, Object>{
            'emailAllowedDomains' => 'example.com, nope'
          }
        }
      ) {
        try {
          ODSetupController.saveSettings(bad);
          Assert.fail(bad + ' should be rejected');
        } catch (AuraHandledException e) {
          Assert.isTrue(String.isNotBlank(e.getMessage()), String.valueOf(bad));
        }
      }
    }
  }

  private static String actionName(String objectName) {
    String ns = ODSetupController.namespace();
    return objectName +
      '.' +
      (String.isBlank(ns) ? '' : ns + '__') +
      ODSetupController.GENERATE_ACTION;
  }

  private static Metadata.Layout layout(
    String fullName,
    List<String> lightningActions
  ) {
    Metadata.Layout l = new Metadata.Layout();
    l.fullName = fullName;
    if (lightningActions != null) {
      l.platformActionList = new Metadata.PlatformActionList();
      l.platformActionList.actionListContext = Metadata.PlatformActionListContextEnum.Record;
      l.platformActionList.platformActionListItems = new List<Metadata.PlatformActionListItem>();
      for (Integer i = 0; i < lightningActions.size(); i++) {
        Metadata.PlatformActionListItem item = new Metadata.PlatformActionListItem();
        item.actionName = lightningActions[i];
        item.actionType = Metadata.PlatformActionTypeEnum.QuickAction;
        item.sortOrder = i;
        l.platformActionList.platformActionListItems.add(item);
      }
    }
    return l;
  }

  private static List<String> actionNames(Metadata.Layout l) {
    List<String> out = new List<String>();
    for (
      Metadata.PlatformActionListItem item : l.platformActionList.platformActionListItems
    ) {
      Assert.areEqual(out.size(), item.sortOrder, item.actionName);
      out.add(item.actionName);
    }
    return out;
  }

  @IsTest
  static void actionPlacementListsStandardLayouts() {
    ODSetupController.testLayouts = new List<Metadata.Layout>{
      layout(
        'Opportunity-Opportunity Layout',
        new List<String>{ 'Global.NewTask', actionName('Opportunity') }
      ),
      layout('Account-Account %28Sales%29 Layout', null),
      layout('Contact-Contact Layout', new List<String>{ 'Global.NewTask' }),
      layout('Contact-My Custom Layout', null)
    };
    System.runAs(ODTestFactory.sysAdminUser()) {
      Map<String, ODSetupController.LayoutPlacement> byName = new Map<String, ODSetupController.LayoutPlacement>();
      for (
        ODSetupController.LayoutPlacement p : ODSetupController.getActionPlacement()
      ) {
        byName.put(p.layoutFullName, p);
      }
      Assert.areEqual(3, byName.size(), String.valueOf(byName.keySet()));
      ODSetupController.LayoutPlacement opp = byName.get(
        'Opportunity-Opportunity Layout'
      );
      Assert.areEqual('Opportunity', opp.objectName);
      Assert.areEqual('Opportunity Layout', opp.layoutName);
      Assert.isTrue(opp.hasAction);
      ODSetupController.LayoutPlacement acc = byName.get(
        'Account-Account %28Sales%29 Layout'
      );
      Assert.areEqual('Account (Sales) Layout', acc.layoutName);
      Assert.isFalse(acc.hasAction);
      Assert.isFalse(byName.get('Contact-Contact Layout').hasAction);
    }
  }

  @IsTest
  static void addActionToLayoutsDeploysChangedLayouts() {
    Metadata.Layout inherited = layout('Account-Account Layout', null);
    inherited.excludeButtons = new List<String>{ 'Delete' };
    inherited.quickActionList = new Metadata.QuickActionList();
    Metadata.QuickActionListItem task = new Metadata.QuickActionListItem();
    task.quickActionName = 'NewTask';
    inherited.quickActionList.quickActionListItems = new List<Metadata.QuickActionListItem>{
      task
    };
    ODSetupController.testLayouts = new List<Metadata.Layout>{
      inherited,
      layout(
        'Case-Case Layout',
        new List<String>{ 'Global.NewTask', 'Global.LogACall' }
      ),
      layout(
        'Opportunity-Opportunity Layout',
        new List<String>{ actionName('Opportunity') }
      )
    };
    System.runAs(ODTestFactory.sysAdminUser()) {
      ODSetupController.fakeDeploymentId = deploymentId('010');
      Id depId = ODSetupController.addActionToLayouts(
        new List<String>{
          'Account-Account Layout',
          ' Case-Case Layout ',
          'Opportunity-Opportunity Layout'
        }
      );
      Assert.areEqual(ODSetupController.fakeDeploymentId, depId);
      Map<String, Metadata.Layout> deployed = new Map<String, Metadata.Layout>();
      for (
        Metadata.Metadata m : ODSetupController.lastContainer.getMetadata()
      ) {
        deployed.put(m.fullName, (Metadata.Layout) m);
      }
      Assert.areEqual(
        new Set<String>{ 'Account-Account Layout', 'Case-Case Layout' },
        deployed.keySet(),
        'a layout that already has the action is not deployed'
      );

      List<String> account = actionNames(
        deployed.get('Account-Account Layout')
      );
      Assert.areEqual(actionName('Account'), account[0], 'ours comes first');
      Assert.isTrue(account.contains('Edit'), String.valueOf(account));
      Assert.isFalse(account.contains('Delete'), 'excluded buttons stay out');
      Assert.areEqual('NewTask', account[account.size() - 1]);

      Assert.areEqual(
        new List<String>{
          'Global.NewTask',
          'Global.LogACall',
          actionName('Case')
        },
        actionNames(deployed.get('Case-Case Layout')),
        'an existing list keeps its order and gets the action last'
      );

      Assert.isNull(
        ODSetupController.addActionToLayouts(
          new List<String>{ 'Opportunity-Opportunity Layout' }
        ),
        'nothing to deploy'
      );

      for (
        List<String> bad : new List<List<String>>{
          null,
          new List<String>(),
          new List<String>{ 'Lead-Lead Layout' },
          new List<String>{ 'Account' },
          new List<String>{ 'Account-Missing Layout' }
        }
      ) {
        try {
          ODSetupController.addActionToLayouts(bad);
          Assert.fail(bad + ' should be rejected');
        } catch (AuraHandledException e) {
          Assert.isTrue(String.isNotBlank(e.getMessage()), 'rejected: ' + bad);
        }
      }
    }
  }

  private static Metadata.QuickActionList publisher(List<String> names) {
    Metadata.QuickActionList actions = new Metadata.QuickActionList();
    if (names != null) {
      actions.quickActionListItems = new List<Metadata.QuickActionListItem>();
      for (String n : names) {
        Metadata.QuickActionListItem q = new Metadata.QuickActionListItem();
        q.quickActionName = n;
        actions.quickActionListItems.add(q);
      }
    }
    return actions;
  }

  @IsTest
  static void addActionKeepsCustomButtonsAndGlobalPublisherActions() {
    Metadata.Layout globalLayout = layout('Global-Global Layout', null);
    globalLayout.quickActionList = publisher(
      new List<String>{ 'FeedItem.TextPost', 'LogACall' }
    );
    // Inherits both its Lightning actions and its publisher actions (from the global layout).
    Metadata.Layout account = layout('Account-Account Layout', null);
    account.customButtons = new List<String>{ 'Open_Map' };
    // Overrides the publisher layout with an empty list.
    Metadata.Layout contact = layout('Contact-Contact Layout', null);
    contact.quickActionList = publisher(null);
    ODSetupController.testLayouts = new List<Metadata.Layout>{
      globalLayout,
      account,
      contact
    };
    System.runAs(ODTestFactory.sysAdminUser()) {
      ODSetupController.fakeDeploymentId = deploymentId('011');
      ODSetupController.addActionToLayouts(
        new List<String>{ 'Account-Account Layout', 'Contact-Contact Layout' }
      );
      Map<String, Metadata.Layout> deployed = new Map<String, Metadata.Layout>();
      for (
        Metadata.Metadata m : ODSetupController.lastContainer.getMetadata()
      ) {
        deployed.put(m.fullName, (Metadata.Layout) m);
      }

      Metadata.Layout acc = deployed.get('Account-Account Layout');
      List<String> names = actionNames(acc);
      Assert.areEqual(actionName('Account'), names[0]);
      Integer button = names.indexOf('Open_Map');
      Assert.isTrue(button > 0, 'custom button kept: ' + names);
      Assert.areEqual(
        Metadata.PlatformActionTypeEnum.CustomButton,
        acc.platformActionList.platformActionListItems[button].actionType
      );
      Assert.areEqual(
        new List<String>{ 'FeedItem.TextPost', 'LogACall' },
        new List<String>{ names[names.size() - 2], names[names.size() - 1] },
        'global publisher actions kept: ' + names
      );

      List<String> con = actionNames(deployed.get('Contact-Contact Layout'));
      Assert.areEqual(actionName('Contact'), con[0]);
      Assert.isFalse(con.contains('LogACall'), 'own empty publisher list');
    }
  }

  @IsTest
  static void addActionRefusesWithoutGlobalPublisherLayout() {
    ODSetupController.testLayouts = new List<Metadata.Layout>{
      layout('Account-Account Layout', null)
    };
    System.runAs(ODTestFactory.sysAdminUser()) {
      try {
        ODSetupController.addActionToLayouts(
          new List<String>{ 'Account-Account Layout' }
        );
        Assert.fail('the global publisher actions would be lost');
      } catch (AuraHandledException e) {
        Assert.isTrue(
          e.getMessage().contains('global publisher'),
          e.getMessage()
        );
      }
    }
  }

  @IsTest
  static void actionPlacementNeedsCustomizeApplication() {
    System.runAs(ODTestFactory.adminUser()) {
      try {
        ODSetupController.getActionPlacement();
        Assert.fail('needs Customize Application');
      } catch (AuraHandledException e) {
        Assert.isTrue(
          e.getMessage().contains('Customize Application'),
          e.getMessage()
        );
      }
      try {
        ODSetupController.addActionToLayouts(
          new List<String>{ 'Account-Account Layout' }
        );
        Assert.fail('needs Customize Application');
      } catch (AuraHandledException e) {
        Assert.isTrue(
          e.getMessage().contains('Customize Application'),
          e.getMessage()
        );
      }
    }
  }
}
