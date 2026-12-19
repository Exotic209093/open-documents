@IsTest
private class ODStudioTestRunTest {
  private static final String OPEN = String.fromCharArray(
    new List<Integer>{ 57344 }
  );
  private static final String CLOSE = String.fromCharArray(
    new List<Integer>{ 57345 }
  );

  private static String m(Integer id, String path) {
    return OPEN + id + path + CLOSE;
  }

  @IsTest
  static void instrumentMarksEveryPath() {
    ODStudioTestRun.Instrumented i = ODStudioTestRun.instrument(
      '<p>{{#if Phone}}P{{else}}N{{/if}}</p>\n' +
        '{{#each Contacts}}<i>{{LastName}}</i>{{/each}}\n' +
        '  {{~#unless Fax ~}}x{{/unless}}{{!-- {{#if Hidden}} --}}{{{Description}}}'
    );
    Assert.areEqual(
      '<p>{{#if Phone}}' +
        m(0, 't') +
        'P{{else}}' +
        m(0, 'f') +
        'N{{/if}}</p>\n' +
        '{{#each Contacts}}' +
        m(1, 't') +
        '<i>{{LastName}}</i>{{else}}' +
        m(1, 'f') +
        '{{/each}}\n' +
        '  {{~#unless Fax ~}}' +
        m(2, 't') +
        'x{{else}}' +
        m(2, 'f') +
        '{{/unless}}{{!-- {{#if Hidden}} --}}{{{Description}}}',
      i.source
    );
    Assert.areEqual(3, i.branches.size(), 'comments hold no branches');
    Assert.areEqual('if', i.branches[0].kind);
    Assert.areEqual('#if Phone', i.branches[0].label);
    Assert.areEqual(1, i.branches[0].line);
    Assert.areEqual(4, i.branches[0].column);
    Assert.areEqual('each', i.branches[1].kind);
    Assert.areEqual(2, i.branches[1].line);
    Assert.areEqual(1, i.branches[1].column);
    Assert.areEqual('unless', i.branches[2].kind);
    Assert.areEqual('#unless Fax', i.branches[2].label, 'without the ~');
    Assert.areEqual(3, i.branches[2].line);
    Assert.areEqual(3, i.branches[2].column);
  }

  @IsTest
  static void instrumentFollowsElseIfChains() {
    ODStudioTestRun.Instrumented i = ODStudioTestRun.instrument(
      '{{#if A}}a{{else if B}}b{{/if}}'
    );
    Assert.areEqual(
      '{{#if A}}' +
        m(0, 't') +
        'a{{else if B}}' +
        m(1, 't') +
        'b{{else}}' +
        m(1, 'f') +
        '{{/if}}',
      i.source
    );
    Assert.areEqual('elseif', i.branches[1].kind);
    Assert.areEqual(1, i.branches[0].chainedBy);
    Assert.isTrue(
      ODTemplateCompiler.validate(i.source).isEmpty(),
      'the copy still compiles'
    );
  }

  @IsTest
  static void instrumentLeavesBrokenSourceAsItIs() {
    String src = '<p>{{#if A}}open {{Name';
    ODStudioTestRun.Instrumented i = ODStudioTestRun.instrument(src);
    Assert.areEqual('<p>{{#if A}}' + m(0, 't') + 'open {{Name', i.source);
    Assert.areEqual('', ODStudioTestRun.instrument(null).source);
  }

  @IsTest
  static void countTotalsChainsAndRows() {
    ODStudioTestRun.Instrumented i = ODStudioTestRun.instrument(
      '{{#if A}}a{{else if B}}b{{else}}c{{/if}}{{#each L}}r{{/each}}'
    );
    String merged = m(1, 'f') + m(2, 't') + m(2, 't') + m(2, 't');
    List<ODStudioTestRun.Hit> hits = ODStudioTestRun.count(merged, i.branches);
    Assert.areEqual(0, hits[0].shown);
    Assert.areEqual(1, hits[0].other, 'A was false once: B was reached');
    Assert.areEqual(0, hits[1].shown);
    Assert.areEqual(1, hits[1].other);
    Assert.areEqual(3, hits[2].shown, 'one marker per row');
    Assert.areEqual(0, hits[2].other);
  }

  @IsTest
  static void runMeasuresBranchesAndLimits() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = ODTestFactory.accountWithContacts('Test Co', 2);
      ODStudioTestRun.Result r = ODTemplateController.testDraft(
        '<b>{{Name}}</b>{{#if Phone}}P{{else}}N{{/if}}' +
          '{{#each Contacts}}<i>{{LastName}}</i>{{#if Email}}@{{/if}}{{/each}}' +
          '{{#if Fax}}F{{/if}}',
        'b{}',
        'Account',
        a.Id,
        null
      );
      Assert.isNull(r.error);
      Assert.isTrue(r.output.html.contains('<b>Test Co</b>P'));
      Assert.isFalse(r.output.html.contains(OPEN), 'the output has no markers');
      Assert.isNotNull(r.output.plan);
      Assert.areEqual(4, r.branches.size());
      Assert.areEqual(1, r.hits[0].shown, 'Phone is set');
      Assert.areEqual(0, r.hits[0].other);
      Assert.areEqual(2, r.hits[1].shown, 'two contacts');
      Assert.areEqual(0, r.hits[1].other);
      Assert.areEqual(0, r.hits[2].shown, 'no contact has an email');
      Assert.areEqual(2, r.hits[2].other, 'once per row');
      Assert.areEqual(1, r.hits[3].other, 'no fax');
      Assert.isNull(r.coverageNote);
      Assert.isTrue(r.health.queries >= 1);
      Assert.isTrue(r.health.rows >= 3, 'the account and its contacts');
      Assert.areEqual(Limits.getLimitQueries(), r.health.queryLimit);
      Assert.areEqual(Limits.getLimitHeapSize(), r.health.heapLimit);
      Assert.areEqual(ODBudget.SYNC, r.health.verdict);
      Assert.isTrue(r.health.near.isEmpty());

      ODStudioTestRun.Result empty = ODTemplateController.testDraft(
        '{{#each Contacts}}<i>{{LastName}}</i>{{else}}none{{/each}}',
        '',
        'Account',
        ODTestFactory.accountWithContacts('Empty Co', 0).Id,
        r.output.plan
      );
      Assert.isTrue(empty.output.html.contains('none'));
      Assert.areEqual(0, empty.hits[0].shown);
      Assert.areEqual(1, empty.hits[0].other, 'the empty list');
    }
  }

  @IsTest
  static void runWithoutBranchesSkipsTheCopy() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = new Account(Name = 'Plain');
      insert a;
      ODStudioTestRun.Result r = ODTemplateController.testDraft(
        '{{Name}}',
        '',
        'Account',
        a.Id,
        null
      );
      Assert.isTrue(r.branches.isEmpty());
      Assert.isTrue(r.hits.isEmpty());
      Assert.isTrue(r.health.queries >= 1);
    }
  }

  @IsTest
  static void runReturnsAFailedMerge() {
    System.runAs(ODTestFactory.adminUser()) {
      Contact c = new Contact(LastName = 'Wrong');
      insert c;
      ODStudioTestRun.Result r = ODTemplateController.testDraft(
        '{{#if Name}}x{{/if}}',
        '',
        'Account',
        c.Id,
        null
      );
      Assert.isNull(r.output);
      Assert.isTrue(r.error.contains('is for Account records'), r.error);
      Assert.isNull(r.hits);
      Assert.isNotNull(r.coverageNote);
      Assert.areEqual(1, r.branches.size(), 'branches are listed anyway');
    }
  }

  @IsTest
  static void runRespectsFieldLevelSecurity() {
    User u = ODTestFactory.user(
      new List<String>{ 'Open_Documents_User' },
      new List<String>{ 'Description' },
      null
    );
    Account a = new Account(Name = 'Secret Co', Phone = '0123', OwnerId = u.Id);
    insert a;
    System.runAs(u) {
      ODStudioTestRun.Result r = ODTemplateController.testDraft(
        '{{Name}}{{#if Phone}}[{{Phone}}]{{else}}hidden{{/if}}',
        '',
        'Account',
        a.Id,
        null
      );
      Assert.isNull(r.error, 'merged');
      Assert.isFalse(r.output.html.contains('0123'), 'no Phone value');
      Assert.isTrue(r.output.html.contains('hidden'));
      Assert.areEqual(0, r.hits[0].shown);
      Assert.areEqual(1, r.hits[0].other);
    }
  }
}
