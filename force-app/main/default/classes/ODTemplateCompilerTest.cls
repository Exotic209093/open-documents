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
  static void recordsTheHtmlContextOfEachTag() {
    ODTemplateCompiler.Template t = ODTemplateCompiler.compile(
      '<p>{{A}}</p><a href="x{{B}}{{C}}" title=\'{{D}}\' data-x={{E}}>' +
        '<!-- <a href="{{F}}"> --><style>.a{color:{{G}}}</style>' +
        '<script>var a = {{H}};</script><td {{I}} on{{J}}="{{K}}">' +
        '<a href="/1" \n onclick = "{{L}}">x</a> a < {{M}}'
    );
    System.assert(t.isValid(), String.valueOf(t.errors));
    Map<String, ODTemplateCompiler.Node> byPath = new Map<String, ODTemplateCompiler.Node>();
    for (ODTemplateCompiler.Node n : t.nodes) {
      if (n.kind == ODTemplateCompiler.NODE_VAR) {
        byPath.put(n.expr.rawPath, n);
      }
    }
    Assert.isNull(byPath.get('A').attr, 'text');
    ODTemplateCompiler.Node b = byPath.get('B');
    Assert.areEqual('href', b.attr);
    Assert.areEqual('"', b.attrQuote);
    Assert.areEqual('href', byPath.get('C').attr);
    Assert.areEqual('title', byPath.get('D').attr);
    Assert.areEqual('\'', byPath.get('D').attrQuote);
    Assert.areEqual('data-x', byPath.get('E').attr);
    Assert.areEqual('', byPath.get('E').attrQuote);
    Assert.areEqual('#comment', byPath.get('F').attr);
    Assert.areEqual('style', byPath.get('G').attr);
    Assert.areEqual('#script', byPath.get('H').attr);
    Assert.areEqual('#name', byPath.get('I').attr);
    Assert.areEqual('#name', byPath.get('J').attr);
    Assert.areEqual('on', byPath.get('J').attrPrefix);
    Assert.areEqual('on*', byPath.get('K').attr);
    Assert.areEqual('onclick', byPath.get('L').attr);
    Assert.isNull(byPath.get('M').attr, 'a "<" before a space is text');

    // Text nodes record the value they end in, for checks across tags.
    Map<String, ODTemplateCompiler.Node> byText = new Map<String, ODTemplateCompiler.Node>();
    for (ODTemplateCompiler.Node n : t.nodes) {
      if (n.kind == ODTemplateCompiler.NODE_TEXT) {
        byText.put(n.text, n);
      }
    }
    Assert.isNull(byText.get('<p>').attr);
    ODTemplateCompiler.Node href = byText.get('</p><a href="x');
    Assert.areEqual('href', href.attr);
    Assert.areEqual('x', href.attrText);
    Assert.isTrue(href.attrReset);
    Assert.areEqual('title', byText.get('" title=\'').attr);
    ODTemplateCompiler.Node unquoted = byText.get('\' data-x=');
    Assert.areEqual('data-x', unquoted.attr);
    Assert.areEqual('', unquoted.attrText);
    Assert.isTrue(unquoted.attrReset);
    ODTemplateCompiler.Node style = byText.get('"> --><style>.a{color:');
    Assert.areEqual('style', style.attr);
    Assert.areEqual('.a{color:', style.attrText);
    Assert.isNull(byText.get('}</style><script>var a = ').attr, 'script');
    Assert.isNull(byText.get(';</script><td ').attr);
  }

  @IsTest
  static void textInsideABlockContinuesTheValue() {
    ODTemplateCompiler.Template t = ODTemplateCompiler.compile(
      '<a href="x{{#if A}}java{{/if}}{{B}}">'
    );
    System.assert(t.isValid(), String.valueOf(t.errors));
    Assert.areEqual('href', t.nodes[0].attr);
    Assert.isTrue(t.nodes[0].attrReset);
    ODTemplateCompiler.Node nested = t.nodes[1].body[0];
    Assert.areEqual('href', nested.attr);
    Assert.areEqual('java', nested.attrText);
    Assert.isFalse(nested.attrReset, 'the value started before the block');
    Assert.areEqual('href', t.nodes[2].attr);
    Assert.isNull(t.nodes[3].attr);
  }

  @IsTest
  static void verticalTabsInTagsAreNameAndValueCharacters() {
    // U+000B isn't HTML whitespace (Word uses it for line breaks); it must not stall the reader.
    String vt = String.fromCharArray(new List<Integer>{ 11 });
    ODTemplateCompiler.Template t = ODTemplateCompiler.compile(
      '<p' +
        vt +
        '{{X}}>a</p><a href=' +
        vt +
        '{{V}}>b</a><p' +
        vt +
        'class="a"x>{{Y}}</p><a title="t"' +
        vt +
        'x={{W}}>'
    );
    System.assert(t.isValid(), String.valueOf(t.errors));
    Map<String, ODTemplateCompiler.Node> byPath = new Map<String, ODTemplateCompiler.Node>();
    for (ODTemplateCompiler.Node n : t.nodes) {
      if (n.kind == ODTemplateCompiler.NODE_VAR) {
        byPath.put(n.expr.rawPath, n);
      }
    }
    Assert.areEqual('#tag', byPath.get('X').attr);
    Assert.areEqual('p' + vt, byPath.get('X').attrPrefix);
    Assert.areEqual('href', byPath.get('V').attr);
    Assert.areEqual('', byPath.get('V').attrQuote);
    Assert.isNull(byPath.get('Y').attr);
    Assert.areEqual(vt + 'x', byPath.get('W').attr);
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

  @IsTest
  static void dateTextAndPicklistHelpersCheckArgumentCounts() {
    ODTemplateCompiler.Template t = ODTemplateCompiler.compile(
      '{{date (addDays CloseDate 30) "d MMMM yyyy"}}{{addMonths CloseDate -1}}{{daysBetween CreatedDate $Today}}' +
        '{{truncate Name 80}}{{truncate Name 80 "..."}}{{replace Name "a" "b"}}{{trim Name}}{{capitalize Name}}' +
        '{{lines Description}}{{value StageName}}{{yesno IsPrivate}}{{yesno IsPrivate "Y"}}{{yesno IsPrivate "Y" "N"}}' +
        '{{#if (lt (ADDDAYS CloseDate 30) $Today)}}x{{/if}}'
    );
    System.assert(t.isValid(), String.valueOf(t.errors));
    Assert.areEqual('daysbetween', t.nodes[2].expr.helper);
    Assert.areEqual(
      ODTemplateCompiler.HELPER_CODES.get('adddays'),
      t.nodes[0].expr.args[0].helperCode
    );
    Assert.areEqual(
      'adddays',
      t.nodes[13].expr.args[0].helper,
      'helper names ignore case'
    );
    assertError(
      'line1\n {{addDays CloseDate}}',
      'Helper "addDays" takes 2 arguments, not 1',
      2,
      2
    );
    assertError(
      '{{date (addMonths CloseDate) "d"}}',
      'Helper "addMonths" takes 2 arguments',
      1,
      1
    );
    assertError(
      'a\nb\n  {{daysBetween A B C}}',
      'Helper "daysBetween" takes 2 arguments, not 3',
      3,
      3
    );
    assertError(
      '{{truncate Name}}',
      'Helper "truncate" takes 2 to 3 arguments',
      1,
      1
    );
    assertError(
      'x {{truncate Name 1 "." 2}}',
      'takes 2 to 3 arguments, not 4',
      1,
      3
    );
    assertError(
      '{{replace Name "a"}}',
      'Helper "replace" takes 3 arguments',
      1,
      1
    );
    assertError('{{trim A B}}', 'Helper "trim" takes 1 argument', 1, 1);
    assertError(
      '{{capitalize A B}}',
      'Helper "capitalize" takes 1 argument',
      1,
      1
    );
    assertError(
      '{{#if (lines A B)}}{{/if}}',
      'Helper "lines" takes 1 argument',
      1,
      1
    );
    assertError('{{value A B}}', 'Helper "value" takes 1 argument', 1, 1);
    assertError(
      '{{yesno A "y" "n" "x"}}',
      'Helper "yesno" takes 1 to 3 arguments',
      1,
      1
    );
    Assert.areEqual(11, checks, 'every check ran');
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
  static void listHelpersCollectTheFieldsTheyName() {
    ODTemplateCompiler.Template t = ODTemplateCompiler.compile(
      '{{#each (where OpportunityLineItems "Product2.Family" "Hardware")}}{{Quantity}}{{/each}}' +
        '{{sum (where OpportunityLineItems "IsDeleted" false) "TotalPrice"}}' +
        '{{count (sortBy OpportunityContactRoles "Role" "DESC")}}' +
        '{{#each (limit (sortBy OpportunityLineItems "SortOrder") 5)}}{{Description}}{{/each}}' +
        '{{#each (groupBy OpportunityLineItems "Product2.Family")}}{{Key}}{{Count}}{{currency (sum Rows "UnitPrice")}}{{../Name}}' +
        '{{#each (sortBy Rows "ListPrice" "desc")}}{{Product2.Name}}{{../../StageName}}{{/each}}{{/each}}' +
        '{{#each OpportunityLineItems}}{{count (where ../OpportunityLineItems "Product2Id" Product2Id)}}' +
        '{{#each (where Schedules "Type" "ne" ../Type)}}{{Revenue}}{{/each}}{{/each}}' +
        '{{concat "https://example.com/?r=" Name "-" (date CloseDate "yyyy")}}{{#each (limit Partners Amount)}}x{{/each}}'
    );
    System.assert(t.isValid(), String.valueOf(t.errors));
    Map<String, Set<String>> paths = t.collectFieldPaths();
    Assert.areEqual(
      new Set<String>{ 'Name', 'StageName', 'Type', 'CloseDate', 'Amount' },
      paths.get('')
    );
    Assert.areEqual(
      new Set<String>{
        'Product2.Family',
        'Quantity',
        'IsDeleted',
        'TotalPrice',
        'SortOrder',
        'Description',
        'UnitPrice',
        'ListPrice',
        'Product2.Name',
        'Product2Id'
      },
      paths.get('OpportunityLineItems')
    );
    Assert.areEqual(
      new Set<String>{ 'Role' },
      paths.get('OpportunityContactRoles')
    );
    Assert.areEqual(
      new Set<String>{ 'Type', 'Revenue' },
      paths.get('OpportunityLineItems.Schedules')
    );
    Assert.areEqual(new Set<String>(), paths.get('Partners'));
    Assert.areEqual(5, paths.size(), String.valueOf(paths.keySet()));
    // Operator and direction are normalised to lower case for the engine.
    Assert.areEqual(
      'desc',
      t.nodes[2].expr.args[0].args[2].literal,
      'sortBy direction'
    );
    Assert.areEqual(
      ODTemplateCompiler.HELPER_CODES.get('concat'),
      t.nodes[t.nodes.size() - 2].expr.helperCode
    );
  }

  @IsTest
  static void listHelperMisuseIsReportedWithLineAndColumn() {
    assertError(
      '{{#each (where OpportunityLineItems Family "Hardware")}}{{/each}}',
      'needs a field name in quotes',
      1,
      1
    );
    assertError(
      '<p>\n  {{sum (where Lines "Amount" "like" 1) "Amount"}}',
      'operator "eq", "ne"',
      2,
      3
    );
    assertError(
      '{{#each (sortBy Lines "Name" "up")}}{{/each}}',
      '"asc" or "desc"',
      1,
      1
    );
    assertError(
      '{{#each (sortBy Lines "Name" Direction)}}{{/each}}',
      '"asc" or "desc"',
      1,
      1
    );
    assertError('{{count (limit Lines "five")}}', 'number of rows', 1, 1);
    assertError(
      '{{#each (groupBy "Lines" "Family")}}{{/each}}',
      'needs a child list first',
      1,
      1
    );
    assertError(
      '{{count (where (upper Lines) "Family")}}',
      'needs a child list first',
      1,
      1
    );
    assertError('{{where Lines}}', 'takes 2 to 4 arguments', 1, 1);
    assertError('{{count (limit Lines)}}', 'takes 2 arguments', 1, 1);
    assertError(
      'x {{#each (sortBy Lines "a..b")}}{{/each}}',
      'field name in quotes',
      1,
      3
    );
    assertError('{{#each (groupBy Lines "")}}{{/each}}', 'in quotes', 1, 1);
    assertError(
      '{{#each (concat A B)}}{{/each}}',
      'child relationship name or a list helper',
      1,
      1
    );
    assertError('{{(concat)}}', 'at least 1', 1, 1);
    Assert.areEqual(13, checks, 'every check ran');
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
  static void skipsPlatformCacheOnceUnavailable() {
    // Either the org has a default partition (flag stays false) or the first failure sets it.
    ODTemplateCompiler.compileCached('probe1', '{{Name}}');
    ODTemplateCompiler.orgCacheUnavailable = true;
    ODTemplateCompiler.Template a = ODTemplateCompiler.compileCached(
      'probe2',
      '{{Name}}'
    );
    Assert.isTrue(a.isValid(), 'compiles without Platform Cache');
    Assert.areEqual(
      a,
      ODTemplateCompiler.compileCached('probe2', '{{Other}}'),
      'the static cache still applies'
    );
    Assert.isTrue(ODTemplateCompiler.orgCacheUnavailable);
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

  @IsTest
  static void recordsSourceOffsetsOnNodesAndExpressions() {
    ODTemplateCompiler.Template t = ODTemplateCompiler.compile(
      '<p>\n  {{#each Contacts}}{{ LastName }}{{/each}}{{eq (lower A) "x"}}'
    );
    Assert.isTrue(t.isValid(), String.valueOf(t.errors));
    Assert.isNull(t.nodes[0].offset, 'text has no tag');
    ODTemplateCompiler.Node each = t.nodes[1];
    Assert.areEqual(6, each.offset);
    Assert.areEqual(14, each.expr.offset);
    Assert.areEqual(22, each.expr.endOffset);
    ODTemplateCompiler.Node lastName = each.body[0];
    Assert.areEqual(24, lastName.offset);
    Assert.areEqual(27, lastName.expr.offset);
    Assert.areEqual(35, lastName.expr.endOffset);
    // {{eq (lower A) "x"}} starts at 47.
    ODTemplateCompiler.Node eqNode = t.nodes[2];
    Assert.areEqual(47, eqNode.offset);
    ODTemplateCompiler.Expr eq = eqNode.expr;
    Assert.areEqual(
      49,
      eq.offset,
      'a call without parentheses starts at its name'
    );
    Assert.areEqual(65, eq.endOffset);
    Assert.areEqual(52, eq.args[0].offset, 'a subexpression starts at (');
    Assert.areEqual(61, eq.args[0].endOffset);
    Assert.areEqual(59, eq.args[0].args[0].offset);
    Assert.areEqual(62, eq.args[1].offset);
    Assert.areEqual(65, eq.args[1].endOffset);
  }

  @IsTest
  static void collectsFieldUsesWithOffsets() {
    ODTemplateCompiler.Template t = ODTemplateCompiler.compile(
      '{{Name}}{{#each Contacts}}{{Email}}{{../Phone}}{{sum Cases "Amount__c"}}{{/each}}'
    );
    List<ODTemplateCompiler.FieldUse> uses = t.collectFieldUses();
    List<String> seen = new List<String>();
    for (ODTemplateCompiler.FieldUse u : uses) {
      seen.add(u.context + '|' + u.path + '|' + u.isLoop + '|' + u.offset);
    }
    Assert.areEqual(
      new List<String>{
        '|name|false|2',
        'contacts|null|true|16',
        'contacts|email|false|28',
        '|phone|false|37',
        'contacts.cases|null|true|53',
        'contacts.cases|amount__c|false|59'
      },
      seen
    );
    // The field paths are the same as before.
    Assert.isTrue(t.collectFieldPaths().get('').contains('Phone'));
    Assert.isTrue(
      t.collectFieldPaths().get('Contacts.Cases').contains('Amount__c')
    );
  }

  @IsTest
  static void reportsHelperArgumentsOfTheWrongKind() {
    assertLint(
      '{{sum OpportunityLineItems TotalPrice}}',
      'Put the field name in quotes: {{sum OpportunityLineItems "TotalPrice"}}',
      1,
      28
    );
    assertLint(
      'x\n{{count "Lines"}}',
      'Leave the quotes off the child list: {{count Lines}}',
      2,
      9
    );
    assertLint(
      '{{count 5}}',
      'Helper "count" needs a child list first, for example {{count OpportunityLineItems}}',
      1,
      9
    );
    assertLint(
      '{{currency (sum Lines Amount)}}',
      'Put the field name in quotes: (sum Lines "Amount")',
      1,
      23
    );
    assertLint(
      '{{sum Lines 5}}',
      'Helper "sum" needs a field name in quotes, for example {{sum OpportunityLineItems "TotalPrice"}}',
      1,
      13
    );
    assertLint(
      '{{number Quantity "2"}}',
      'Write the number of decimal places without quotes: {{number Quantity 2}}',
      1,
      19
    );
    assertLint(
      '{{round Amount "two"}}',
      'Helper "round" takes the number of decimal places as a number, for example {{round Amount 2}}',
      1,
      16
    );
    assertLint(
      '{{percent Discount null}}',
      'Helper "percent" takes the number of decimal places as a number, for example {{percent Discount 1}}',
      1,
      20
    );
    assertLint(
      '{{date CloseDate dd.MM.yyyy}}',
      'Put the date pattern in quotes: {{date CloseDate "dd.MM.yyyy"}}',
      1,
      18
    );
    assertLint(
      '{{date CloseDate 5}}',
      'Helper "date" takes the pattern in quotes, for example {{date CloseDate "d MMMM yyyy"}}',
      1,
      18
    );
    assertLint(
      '{{#if (gt (count "Contacts") 0)}}x{{/if}}',
      'Leave the quotes off the child list: (count Contacts)',
      1,
      18
    );
    assertLint(
      '{{~  sum Lines Amount }}',
      'Put the field name in quotes: {{sum Lines "Amount"}}',
      1,
      16
    );
    assertLint(
      '<p>\n {{{ sum Lines Amount }}}',
      'Put the field name in quotes: {{sum Lines "Amount"}}',
      2,
      16
    );
    Assert.areEqual(13, checks, 'every check ran');

    ODTemplateCompiler.Template ok = ODTemplateCompiler.compile(
      '{{sum Lines "Amount"}} {{count Lines}} {{count (where Lines "A")}} ' +
        '{{sum ../Lines "X"}} {{number Quantity 2}} {{number Quantity Places__c}} ' +
        '{{round (mul A 1.5) (add 1 1)}} {{date CloseDate "yyyy"}} ' +
        '{{date CloseDate (default Pattern__c "yyyy")}} {{date CloseDate}} ' +
        '{{percent Discount}} {{#each Lines}}{{count Rows}}{{/each}}'
    );
    Assert.isTrue(ok.isValid(), String.valueOf(ok.errors));
    Assert.isTrue(ok.lint.isEmpty(), String.valueOf(ok.lint));
  }

  private static void assertLint(
    String source,
    String message,
    Integer line,
    Integer col
  ) {
    checks++;
    ODTemplateCompiler.Template t = ODTemplateCompiler.compile(source);
    // The merge path compiles exactly as before: argument kinds are not errors there.
    Assert.isTrue(t.isValid(), source + ' => ' + String.valueOf(t.errors));
    Assert.isTrue(ODTemplateCompiler.validate(source).isEmpty(), source);
    Assert.areEqual(1, t.lint.size(), source + ' => ' + String.valueOf(t.lint));
    Assert.areEqual(message, t.lint[0].message, source);
    Assert.areEqual(line, t.lint[0].line, source);
    Assert.areEqual(col, t.lint[0].column, source);
  }
}
