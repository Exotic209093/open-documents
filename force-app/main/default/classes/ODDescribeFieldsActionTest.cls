@IsTest
private class ODDescribeFieldsActionTest {
  private static ODDescribeFieldsAction.Input input(String path, String q) {
    ODDescribeFieldsAction.Input i = new ODDescribeFieldsAction.Input();
    i.objectPath = path;
    i.searchText = q;
    return i;
  }

  @IsTest
  static void describesSeveralPathsInOneCall() {
    System.runAs(ODTestFactory.adminUser()) {
      Test.startTest();
      List<ODDescribeFieldsAction.Output> outs = ODDescribeFieldsAction.describe(
        new List<ODDescribeFieldsAction.Input>{
          input('Opportunity', null),
          input(' Opportunity.Account ', 'name'),
          input('Opportunity.OpportunityLineItems', null),
          input('NoSuchObject__x', null),
          input(' ', null),
          null
        }
      );
      Test.stopTest();
      Assert.areEqual(6, outs.size());

      ODDescribeFieldsAction.Output opp = outs[0];
      Assert.isTrue(opp.success, opp.message);
      List<String> lines = opp.fieldList.split('\n');
      Assert.areEqual('Object: Opportunity', lines[0]);
      Assert.isTrue(lines[1].startsWith('Fields: '), lines[1]);
      Assert.isTrue(lines[1].contains('Amount:currency'), lines[1]);
      Assert.isFalse(
        lines[1].contains('AccountId'),
        'a lookup is listed by relationship name'
      );
      Assert.isTrue(lines[2].contains('Account -> Account'), lines[2]);
      Assert.isTrue(
        lines[3].contains('OpportunityLineItems -> OpportunityLineItem'),
        lines[3]
      );
      Assert.isTrue(opp.message.endsWith('on Opportunity.'), opp.message);

      ODDescribeFieldsAction.Output acct = outs[1];
      Assert.isTrue(acct.success, acct.message);
      Assert.isTrue(
        acct.fieldList.startsWith('Object: Account\nMerge prefix: Account.'),
        acct.fieldList
      );
      Assert.isTrue(acct.fieldList.contains('Name:string'), acct.fieldList);
      Assert.isFalse(
        acct.fieldList.contains('Industry'),
        'search text filters names'
      );
      Assert.isTrue(acct.message.contains('matching "name"'), acct.message);

      ODDescribeFieldsAction.Output lines2 = outs[2];
      Assert.isTrue(lines2.success, lines2.message);
      Assert.isTrue(
        lines2.fieldList.startsWith('Object: OpportunityLineItem\nFields: '),
        'a child relationship starts a loop, with no merge prefix'
      );
      Assert.isTrue(lines2.fieldList.contains('Quantity:'), lines2.fieldList);

      ODDescribeFieldsAction.Output unknown = outs[3];
      Assert.isFalse(unknown.success);
      Assert.isNull(unknown.fieldList);
      Assert.isTrue(
        unknown.message.contains('NoSuchObject__x'),
        unknown.message
      );

      for (Integer k = 4; k < 6; k++) {
        Assert.isFalse(outs[k].success);
        Assert.isTrue(
          outs[k].message.startsWith('Provide an object'),
          outs[k].message
        );
      }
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
      ODDescribeFieldsAction.Output out = ODDescribeFieldsAction.describe(
        new List<ODDescribeFieldsAction.Input>{ input('Account', null) }
      )[0];
      Assert.isTrue(out.success, out.message);
      Assert.isTrue(out.fieldList.contains('Name:string'), out.fieldList);
      Assert.isTrue(
        out.fieldList.contains('Description:textarea'),
        out.fieldList
      );
      Assert.isFalse(
        out.fieldList.contains('Phone:phone'),
        'Phone is not readable'
      );
    }
  }
}
