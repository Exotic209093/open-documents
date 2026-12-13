@IsTest
private class ODTemplateCompilerTest {
  private static Integer checks = 0;

  @IsTest
  static void compilesEveryNodeKind() {
    ODTemplateCompiler.Template t = ODTemplateCompiler.compile(
      '<p>{{Name}}</p>{{{Description}}}{{!-- gone --}}{{! also gone }}' +
        '{{#each Contacts}}{{LastName}}{{else}}none{{/each}}' +
        '{{#if Phone}}A{{else if Fax}}B{{else}}C{{/if}}{{#unless Website}}W{{/unless}}'
    );
    System.assert(t.isValid(), String.valueOf(t.errors));
    List<Integer> kinds = new List<Integer>();
    for (ODTemplateCompiler.Node n : t.nodes) {
      kinds.add(n.kind);
    }
    Assert.areEqual(
      new List<Integer>{
        ODTemplateCompiler.NODE_TEXT,
        ODTemplateCompiler.NODE_VAR,
        ODTemplateCompiler.NODE_TEXT,
        ODTemplateCompiler.NODE_RAW,
        ODTemplateCompiler.NODE_EACH,
        ODTemplateCompiler.NODE_IF,
        ODTemplateCompiler.NODE_UNLESS
      },
      kinds
    );
    ODTemplateCompiler.Node ifNode = t.nodes[5];
    Assert.areEqual(
      ODTemplateCompiler.NODE_IF,
      ifNode.elseBody[0].kind,
      'else if becomes a nested if'
    );
    Assert.areEqual('C', ifNode.elseBody[0].elseBody[0].text);
  }

  @IsTest
  static void parsesLiteralsPathsAndHelpers() {
    ODTemplateCompiler.Template t = ODTemplateCompiler.compile(
      '{{currency (sum OpportunityLineItems "TotalPrice") \'EUR\'}}{{number -1.5 2}}{{eq true null}}{{this}}{{.}}' +
      '{{../Name}}{{@index}}{{$Org.Name}}{{this.Name}}{{default Phone "a \\"b\\""}}'
    );
    System.assert(t.isValid(), String.valueOf(t.errors));
    ODTemplateCompiler.Expr call = t.nodes[0].expr;
    Assert.areEqual('currency', call.helper);
    Assert.areEqual('sum', call.args[0].helper);
    Assert.areEqual('EUR', call.args[1].literal);
    Assert.areEqual(-1.5, (Decimal) t.nodes[1].expr.args[0].literal);
    Assert.areEqual(true, t.nodes[2].expr.args[0].literal);
    Assert.areEqual(ODTemplateCompiler.EXPR_NULL, t.nodes[2].expr.args[1].kind);
    Assert.areEqual(ODTemplateCompiler.PATH_THIS, t.nodes[3].expr.pathType);
    Assert.areEqual(ODTemplateCompiler.PATH_THIS, t.nodes[4].expr.pathType);
    Assert.areEqual(1, t.nodes[5].expr.up);
    Assert.areEqual(ODTemplateCompiler.PATH_LOOP, t.nodes[6].expr.pathType);
    Assert.areEqual('org', t.nodes[7].expr.globalName);
    Assert.areEqual('name', t.nodes[8].expr.segs[0]);
    Assert.areEqual('a "b"', t.nodes[9].expr.args[1].literal);
    Assert.isTrue(t.globals.contains('org'));
  }

  @IsTest
  static void reportsErrorsWithLineAndColumn() {
    assertError('line1\n  {{bogus Name}}', 'Unknown helper', 2, 3);
    assertError('{{#if Name}}open', 'is not closed', 1, 1);
    assertError('{{#each Contacts}}x{{/if}}', 'Expected {{/each}}', 1, 20);
    assertError('{{/if}}', 'no matching', 1, 1);
    assertError('{{#with Account}}{{/with}}', 'Unknown block helper', 1, 1);
    assertError('{{else}}', 'must be inside', 1, 1);
    assertError('{{#if A}}{{else}}{{else}}{{/if}}', 'only have one', 1, 18);
    assertError(
      '{{#each Contacts}}{{else if A}}{{/each}}',
      'Use {{else}}',
      1,
      19
    );
    assertError('abc {{Name', 'not closed with }}', 1, 5);
    assertError('{{{Name', 'not closed with }}}', 1, 1);
    assertError('{{!-- open', 'Comment is not closed', 1, 1);
    assertError('{{! open', 'Comment is not closed', 1, 1);
    assertError('{{Na<me}}', 'not a valid field path', 1, 1);
    assertError('{{$Bogus.Name}}', 'Unknown variable', 1, 1);
    assertError('{{@bogus}}', 'Unknown loop variable', 1, 1);
    assertError('{{eq A}}', 'takes 2 arguments', 1, 1);
    assertError('{{default A "x}}', 'not closed', 1, 1);
    assertError('{{eq A B)}}', 'Unexpected )', 1, 1);
    assertError('{{eq (lower A B}}', 'Missing )', 1, 1);
    assertError('{{eq () A}}', 'Empty ( )', 1, 1);
    assertError('{{}}', 'Empty tag', 1, 1);
    assertError('{{{ }}}', 'Empty tag', 1, 1);
    assertError('{{#if}}{{/if}}', 'needs a value', 1, 1);
    assertError('{{#each (eq A B)}}{{/each}}', 'child relationship name', 1, 1);
    assertError('{{number 1x}}', 'is not a number', 1, 1);
    assertError('{{"text" A}}', 'Expected a helper name', 1, 1);
    assertError('{{upper A B}}', 'takes 1 argument', 1, 1);
    assertError('{{date A B C}}', '1 to 2', 1, 1);
    assertError('{{(or)}}', 'at least 1', 1, 1);
    Assert.areEqual(29, checks, 'every check ran');
  }

  private static void assertError(
    String source,
    String fragment,
    Integer line,
    Integer col
  ) {
    checks++;
    List<ODTemplateCompiler.TemplateError> errs = ODTemplateCompiler.validate(
      source
    );
    Assert.isFalse(errs.isEmpty(), 'Expected an error for: ' + source);
    Assert.isTrue(
      errs[0].message.contains(fragment),
      source + ' => ' + errs[0].message
    );
    Assert.areEqual(line, errs[0].line, source);
    Assert.areEqual(col, errs[0].column, source);
    Assert.isTrue(
      errs[0].toString().startsWith('Line ' + line + ', column ' + col)
    );
  }

  @IsTest
  static void collectsFieldPathsPerContext() {
    ODTemplateCompiler.Template t = ODTemplateCompiler.compile(
      '{{Name}}{{Account.Owner.Name}}' +
        '{{#each OpportunityLineItems}}{{Product2.Name}}{{../CloseDate}}' +
        '{{#each Schedules}}{{Revenue}}{{../Quantity}}{{../../StageName}}{{/each}}{{/each}}' +
        '{{currency (sum OpportunityLineItems "TotalPrice")}}{{count OpportunityContactRoles}}' +
        '{{#if (gt Amount 5)}}{{default NextStep $User.Name}}{{/if}}{{$Org.Name}}{{@index}}'
    );
    System.assert(t.isValid(), String.valueOf(t.errors));
    Map<String, Set<String>> paths = t.collectFieldPaths();
    Assert.areEqual(
      new Set<String>{
        'Name',
        'Account.Owner.Name',
        'CloseDate',
        'StageName',
        'Amount',
        'NextStep'
      },
      paths.get('')
    );
    Assert.areEqual(
      new Set<String>{ 'Product2.Name', 'Quantity', 'TotalPrice' },
      paths.get('OpportunityLineItems')
    );
    Assert.areEqual(
      new Set<String>{ 'Revenue' },
      paths.get('OpportunityLineItems.Schedules')
    );
    Assert.areEqual(new Set<String>(), paths.get('OpportunityContactRoles'));
  }

  @IsTest
  static void cachesCompiledTemplates() {
    ODTemplateCompiler.Template a = ODTemplateCompiler.compileCached(
      'v1',
      '{{Name}}'
    );
    ODTemplateCompiler.Template b = ODTemplateCompiler.compileCached(
      'v1',
      '{{Other}}'
    );
    Assert.areEqual(a, b, 'same key returns the cached template');
    ODTemplateCompiler.clearStaticCache();
    ODTemplateCompiler.Template c = ODTemplateCompiler.compileCached(
      'v1',
      '{{Other}}'
    );
    Assert.isNotNull(c);
    ODTemplateCompiler.Template d = ODTemplateCompiler.compileCached(
      null,
      '{{Name}}'
    );
    Assert.isTrue(d.isValid());
    ODTemplateCompiler.Template e = ODTemplateCompiler.compile(null);
    Assert.isTrue(e.nodes.isEmpty());
  }

  @IsTest
  static void tildeWhitespaceMarkersAreAccepted() {
    ODTemplateCompiler.Template t = ODTemplateCompiler.compile('{{~Name~}}');
    Assert.isTrue(t.isValid());
    Assert.areEqual('Name', t.nodes[0].expr.rawPath);
  }

  @IsTest
  static void notesQrUse() {
    Assert.isTrue(ODTemplateCompiler.compile('{{qr Id}}').usesQr);
    Assert.isFalse(ODTemplateCompiler.compile('{{Id}}').usesQr);
  }

  @IsTest
  static void notesBarcodeUseAndChecksArity() {
    Assert.isTrue(ODTemplateCompiler.compile('{{barcode Id}}').usesBarcode);
    Assert.isFalse(ODTemplateCompiler.compile('{{qr Id}}').usesBarcode);
    Assert.isFalse(ODTemplateCompiler.compile('{{barcode Id Name}}').isValid());
  }
}
