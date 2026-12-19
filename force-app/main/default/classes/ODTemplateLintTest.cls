@IsTest
private class ODTemplateLintTest {
  @IsTest
  static void reportsUnknownFieldsAndRelationshipsWithLineAndColumn() {
    System.runAs(ODTestFactory.adminUser()) {
      String body =
        '<h1>{{Nmae}}</h1>\n' +
        '<p>{{Parnt.Name}}</p>\n' +
        '{{#each LineItems}}{{Name}}{{/each}}\n' +
        '{{#each Contacts}}<b>{{Emial}}</b> {{../Nmae}}{{/each}}\n' +
        '{{#each ChildAccounts}}{{#each ChildAccounts}}{{#each ChildAccounts}}{{#each ChildAccounts}}' +
        '{{#each ChildAccounts}}{{#each ChildAccounts}}{{#each ChildAccounts}}{{#each ChildAccounts}}' +
        '{{#each ChildAccounts}}{{#each ChildAccounts}}{{#each ChildAccounts}}{{Name}}' +
        '{{/each}}{{/each}}{{/each}}{{/each}}{{/each}}{{/each}}{{/each}}{{/each}}{{/each}}{{/each}}{{/each}}';
      List<ODNativeCompat.Warning> ws = ODTemplateLint.fieldWarnings(
        body,
        'Account'
      );
      Assert.areEqual(6, ws.size(), String.valueOf(ws));

      // A misspelled root field.
      assertWarning(
        ws[0],
        'field',
        1,
        7,
        'field "Nmae" doesn\'t exist on Account'
      );
      // A misspelled lookup hop.
      assertWarning(ws[1], 'field', 2, 6, '"Parnt" is not a lookup on Account');
      // An unknown child relationship; the fields inside its loop are not reported again.
      assertWarning(
        ws[2],
        'relationship',
        3,
        9,
        '"LineItems" is not a child relationship of Account'
      );
      // A field inside a loop.
      assertWarning(
        ws[3],
        'field',
        4,
        24,
        'field "Emial" doesn\'t exist on Contact'
      );
      // A ../ path resolves on the root record.
      assertWarning(
        ws[4],
        'field',
        4,
        38,
        'field "Nmae" doesn\'t exist on Account'
      );
      // An eleven-level loop, at the eleventh loop's relationship name.
      assertWarning(ws[5], 'relationship', 5, 239, 'at most ten levels deep');
      for (ODNativeCompat.Warning w : ws) {
        Assert.areEqual('html', w.source);
        Assert.areEqual('warning', w.severity);
        Assert.areEqual(1, w.count);
      }
    }
  }

  @IsTest
  static void pointsAtQuotedFieldNamesAndLookupsFromLoops() {
    System.runAs(ODTestFactory.adminUser()) {
      String body =
        '{{sum Opportunities "Amout"}}\n' +
        '{{#each Contacts}}{{Account.Nme}}{{/each}}\n' +
        '{{#each (where Opportunities "StageNme" "Won")}}{{Name}}{{/each}}';
      List<ODNativeCompat.Warning> ws = ODTemplateLint.fieldWarnings(
        body,
        'Account'
      );
      Assert.areEqual(3, ws.size(), String.valueOf(ws));
      assertWarning(
        ws[0],
        'field',
        1,
        21,
        'field "Amout" doesn\'t exist on Opportunity'
      );
      assertWarning(
        ws[1],
        'field',
        2,
        21,
        'field "Nme" doesn\'t exist on Account'
      );
      assertWarning(ws[2], 'field', 3, 30, 'field "StageNme" doesn\'t exist');
    }
  }

  @IsTest
  static void reportsEveryTagThatUsesAPath() {
    System.runAs(ODTestFactory.adminUser()) {
      List<ODNativeCompat.Warning> ws = ODTemplateLint.fieldWarnings(
        '{{Nmae}} {{nmae}}\n{{#if Nmae}}x{{/if}}',
        'Account'
      );
      Assert.areEqual(3, ws.size(), String.valueOf(ws));
      Assert.areEqual(1, ws[0].line);
      Assert.areEqual(3, ws[0].column);
      Assert.areEqual(1, ws[1].line);
      Assert.areEqual(12, ws[1].column);
      Assert.areEqual(2, ws[2].line);
      Assert.areEqual(7, ws[2].column);
    }
  }

  @IsTest
  static void validTemplatesAndBlankRootsHaveNoWarnings() {
    System.runAs(ODTestFactory.adminUser()) {
      Assert.isTrue(
        ODTemplateLint.fieldWarnings(
            '{{Name}} {{Owner.Name}} {{#each Contacts}}{{LastName}} {{../Name}}{{/each}} ' +
            '{{sum Opportunities "Amount"}} {{$Org.Name}} {{#each Contacts}}{{@index}}{{/each}}',
            'Account'
          )
          .isEmpty()
      );
      Assert.isTrue(ODTemplateLint.fieldWarnings('{{Nmae}}', null).isEmpty());
      Assert.isTrue(ODTemplateLint.fieldWarnings(null, 'Account').isEmpty());
    }
  }

  @IsTest
  static void warningsNoTagExplainsHaveNoPosition() {
    System.runAs(ODTestFactory.adminUser()) {
      List<ODNativeCompat.Warning> missing = ODTemplateLint.fieldWarnings(
        '{{Name}}',
        'No_Such_Object__c'
      );
      Assert.areEqual(1, missing.size());
      Assert.isNull(missing[0].line);
      Assert.isTrue(missing[0].message.contains('does not exist'));

      // A path from somewhere else, such as the file name pattern.
      ODTemplateCompiler.Template body = ODTemplateCompiler.compile('{{Nmae}}');
      Map<String, Set<String>> paths = body.collectFieldPaths();
      paths.get('').add('Bogus__c');
      ODQueryPlanner.Plan plan = ODQueryPlanner.plan('Account', paths);
      List<ODNativeCompat.Warning> ws = ODTemplateLint.fieldWarnings(
        '{{Nmae}}',
        body,
        plan
      );
      Assert.areEqual(2, ws.size(), String.valueOf(ws));
      Assert.areEqual(1, ws[0].line, 'located warnings first');
      Assert.isNull(ws[1].line);
      Assert.isTrue(ws[1].message.contains('Bogus__c'));
      Assert.areEqual(
        0,
        ODTemplateLint.fieldWarnings(
            '{{Name}}',
            body,
            (ODQueryPlanner.Plan) null
          )
          .size()
      );
    }
  }

  private static void assertWarning(
    ODNativeCompat.Warning w,
    String feature,
    Integer line,
    Integer column,
    String fragment
  ) {
    Assert.areEqual(feature, w.feature, w.message);
    Assert.areEqual(line, w.line, w.message);
    Assert.areEqual(column, w.column, w.message);
    Assert.isTrue(w.message.contains(fragment), w.message);
  }
}
