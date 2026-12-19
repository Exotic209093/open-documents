@IsTest
private class ODGrammarRestTest {
  private static Map<String, Object> get() {
    RestRequest req = new RestRequest();
    req.requestURI = '/services/apexrest/opendocs/v1/grammar';
    req.httpMethod = 'GET';
    RestContext.request = req;
    RestContext.response = new RestResponse();
    ODGrammarRest.getGrammar();
    Assert.areEqual(200, RestContext.response.statusCode);
    String raw = RestContext.response.responseBody.toString();
    Assert.isTrue(
      RestContext.response.responseBody.size() < 4096,
      'The grammar stays under 4 KB, not ' +
      RestContext.response.responseBody.size()
    );
    return (Map<String, Object>) JSON.deserializeUntyped(raw);
  }

  @IsTest
  static void listsEveryHelperWithItsArgumentCounts() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Object> grammar = get();
      Map<String, Object> helpers = (Map<String, Object>) grammar.get(
        'helpers'
      );
      Set<String> lowerNames = new Set<String>();
      for (String name : helpers.keySet()) {
        lowerNames.add(name.toLowerCase());
      }
      Assert.areEqual(
        ODTemplateCompiler.HELPERS.keySet(),
        lowerNames,
        'Every helper the compiler accepts, and no other'
      );
      for (String name : helpers.keySet()) {
        List<Object> entry = (List<Object>) helpers.get(name);
        List<Integer> arity = ODTemplateCompiler.HELPERS.get(
          name.toLowerCase()
        );
        Assert.areEqual(arity[0], entry[0], name + ' min');
        Assert.areEqual(arity[1], entry[1], name + ' max');
      }
      Assert.areEqual(
        new List<Object>{
          2,
          3,
          '(sortBy OpportunityLineItems "TotalPrice" "desc")'
        },
        helpers.get('sortBy'),
        'Documented casing, and the example for list helpers'
      );
      Assert.areEqual(new List<Object>{ 1, -1 }, helpers.get('concat'));
    }
  }

  @IsTest
  static void listsBlocksLoopVariablesGlobalsAndWhereOperators() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Object> grammar = get();
      Assert.areEqual(
        new List<Object>{ '#each', '#if', '#unless' },
        grammar.get('blocks')
      );
      Assert.areEqual(
        new List<Object>{ '@index', '@number', '@first', '@last' },
        grammar.get('loopVars')
      );
      List<Object> globals = (List<Object>) grammar.get('globals');
      Assert.isTrue(globals.contains('$Org'), String.valueOf(globals));
      Assert.isTrue(globals.contains('$Language'), String.valueOf(globals));
      Assert.isTrue(globals.contains('$Data'), String.valueOf(globals));
      Assert.areEqual(9, globals.size());
      Assert.areEqual(
        new List<Object>{ 'eq', 'ne', 'gt', 'gte', 'lt', 'lte' },
        grammar.get('whereOps')
      );
    }
  }

  @IsTest
  static void everyListedGlobalAndLoopVariableCompiles() {
    Map<String, Object> grammar = ODTemplateCompiler.grammar();
    List<String> tags = new List<String>();
    for (Object g : (List<Object>) grammar.get('globals')) {
      tags.add('{{' + g + '}}');
    }
    tags.add('{{#each Items}}');
    for (Object v : (List<Object>) grammar.get('loopVars')) {
      tags.add('{{' + v + '}}');
    }
    tags.add('{{/each}}');
    Assert.areEqual(
      0,
      ODTemplateCompiler.validate(String.join(tags, ' ')).size(),
      String.join(tags, ' ')
    );
  }
}
