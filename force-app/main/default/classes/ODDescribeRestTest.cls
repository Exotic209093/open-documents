@IsTest
private class ODDescribeRestTest {
  private static Map<String, Object> get(
    String tail,
    Map<String, String> params
  ) {
    RestRequest req = new RestRequest();
    req.requestURI = '/services/apexrest/opendocs/v1/describe/' + tail;
    req.httpMethod = 'GET';
    if (params != null) {
      req.params.putAll(params);
    }
    RestContext.request = req;
    RestContext.response = new RestResponse();
    ODDescribeRest.describe();
    Map<String, Object> out = (Map<String, Object>) JSON.deserializeUntyped(
      RestContext.response.responseBody.toString()
    );
    out.put('_status', RestContext.response.statusCode);
    return out;
  }

  private static Set<String> fields(Map<String, Object> body) {
    Set<String> out = new Set<String>();
    for (Object o : (List<Object>) body.get('f')) {
      out.add((String) o);
    }
    return out;
  }

  @IsTest
  static void describesAnObjectCompactly() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Object> opp = get('Opportunity', null);
      Assert.areEqual(200, opp.get('_status'), String.valueOf(opp));
      Assert.areEqual('Opportunity', opp.get('o'));
      Assert.isFalse(opp.containsKey('p'), 'no prefix on the root object');
      Set<String> f = fields(opp);
      Assert.isTrue(f.contains('Name:string'), String.valueOf(f));
      Assert.isTrue(f.contains('Amount:currency'), String.valueOf(f));
      Map<String, Object> r = (Map<String, Object>) opp.get('r');
      Assert.areEqual('Account', r.get('Account'));
      Assert.isFalse(
        f.contains('AccountId:reference'),
        'a lookup is listed in r only'
      );
      Map<String, Object> c = (Map<String, Object>) opp.get('c');
      Assert.areEqual('OpportunityLineItem', c.get('OpportunityLineItems'));

      Map<String, Object> poly = get('Case', null);
      Assert.areEqual(
        'Name',
        ((Map<String, Object>) poly.get('r')).get('Owner'),
        'polymorphic lookups map to Name'
      );
    }
  }

  @IsTest
  static void walksAPath() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Object> lines = get('Opportunity.OpportunityLineItems', null);
      Assert.areEqual(200, lines.get('_status'), String.valueOf(lines));
      Assert.areEqual('OpportunityLineItem', lines.get('o'));
      Assert.isFalse(lines.containsKey('p'), 'a loop restarts the path');
      Assert.isTrue(fields(lines).contains('Quantity:double'));

      Map<String, Object> owner = get('Opportunity.Account.Owner', null);
      Assert.areEqual(200, owner.get('_status'), String.valueOf(owner));
      Assert.areEqual('User', owner.get('o'));
      Assert.areEqual('Account.Owner.', owner.get('p'));
      Assert.isTrue(fields(owner).contains('Email:email'));
    }
  }

  @IsTest
  static void appliesOptions() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Object> filtered = get(
        'Opportunity',
        new Map<String, String>{
          'q' => 'amount',
          'children' => 'false',
          'labels' => 'true'
        }
      );
      Assert.areEqual(200, filtered.get('_status'), String.valueOf(filtered));
      Assert.isFalse(filtered.containsKey('c'), 'children=false leaves c out');
      for (String s : fields(filtered)) {
        Assert.isTrue(s.containsIgnoreCase('amount'), s);
        Assert.areEqual(
          3,
          s.split(':').size(),
          'labels add a third part: ' + s
        );
      }
      Assert.isTrue(
        fields(filtered).contains('Amount:currency:Amount'),
        String.valueOf(filtered)
      );
      for (String k : ((Map<String, Object>) filtered.get('r')).keySet()) {
        Assert.isTrue(
          k.containsIgnoreCase('amount'),
          'q filters lookups: ' + k
        );
      }
      Assert.isFalse(
        ((Map<String, Object>) filtered.get('r')).containsKey('Account')
      );

      Map<String, Object> kids = get(
        'Opportunity',
        new Map<String, String>{ 'q' => 'LineItems', 'labels' => 'true' }
      );
      Map<String, Object> c = (Map<String, Object>) kids.get('c');
      for (String k : c.keySet()) {
        Assert.isTrue(k.containsIgnoreCase('lineitems'), k);
      }
      Assert.isTrue(
        ((String) c.get('OpportunityLineItems'))
          .startsWith('OpportunityLineItem:')
      );

      Map<String, Object> bad = get(
        'Opportunity',
        new Map<String, String>{ 'children' => 'maybe' }
      );
      Assert.areEqual(400, bad.get('_status'));
      Assert.areEqual('INVALID_REQUEST', bad.get('errorCode'));
      Assert.areEqual('"children" must be true or false.', bad.get('message'));
    }
  }

  @IsTest
  static void answersErrors() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, Object> missing = get('Nope__c', null);
      Assert.areEqual(404, missing.get('_status'));
      Assert.areEqual('OBJECT_NOT_FOUND', missing.get('errorCode'));
      Assert.isTrue(
        ((String) missing.get('message')).contains('does not exist'),
        String.valueOf(missing)
      );

      Map<String, Object> badRel = get('Account.Nope', null);
      Assert.areEqual(404, badRel.get('_status'));
      Assert.areEqual('OBJECT_NOT_FOUND', badRel.get('errorCode'));

      Map<String, Object> blank = get('', null);
      Assert.areEqual(400, blank.get('_status'));
      Assert.areEqual('INVALID_REQUEST', blank.get('errorCode'));
    }
  }

  @IsTest
  static void leavesOutFieldsTheUserCannotRead() {
    User u = ODTestFactory.user(
      new List<String>{ 'Open_Documents_User' },
      new List<String>{ 'Description' },
      null
    );
    System.runAs(u) {
      Map<String, Object> acc = get('Account', null);
      Assert.areEqual(200, acc.get('_status'), String.valueOf(acc));
      Set<String> f = fields(acc);
      Assert.isTrue(f.contains('Name:string'), String.valueOf(f));
      Assert.isTrue(f.contains('Description:textarea'), String.valueOf(f));
      Assert.isFalse(f.contains('Phone:phone'), 'Phone is not readable');
      Assert.isFalse(f.contains('Website:url'), 'Website is not readable');
    }
  }
}
