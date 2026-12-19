@IsTest
private class ODQueryPlannerTest {
  private static ODQueryPlanner.Plan plan(String root, String source) {
    ODTemplateCompiler.Template t = ODTemplateCompiler.compile(source);
    System.assert(t.isValid(), String.valueOf(t.errors));
    return ODQueryPlanner.plan(root, t.collectFieldPaths());
  }

  @IsTest
  static void rootFieldsParentsAndCompoundFields() {
    System.runAs(ODTestFactory.adminUser()) {
      ODQueryPlanner.Plan p = plan(
        'account',
        '{{name}}{{Owner.Name}}{{BillingAddress.City}}{{BillingAddress}}{{Parent.Parent.Name}}{{Owner}}{{CreatedBy.Profile.Name}}'
      );
      Assert.areEqual('Account', p.objectName);
      Set<String> fields = new Set<String>(p.fields);
      for (
        String f : new List<String>{
          'Id',
          'Name',
          'Owner.Name',
          'BillingAddress',
          'Parent.Parent.Name',
          'CreatedBy.Profile.Name'
        }
      ) {
        Assert.isTrue(fields.contains(f), f + ' in ' + p.fields);
      }
      Assert.areEqual(p.fields.size(), fields.size(), 'no duplicates');
      Assert.isTrue(p.warnings.isEmpty(), String.valueOf(p.warnings));
    }
  }

  @IsTest
  static void childAndGrandchildRelationships() {
    System.runAs(ODTestFactory.adminUser()) {
      ODQueryPlanner.Plan p = plan(
        'Account',
        '{{#each Contacts}}{{LastName}}{{Owner.Name}}{{#each Cases}}{{Subject}}{{../Email}}{{/each}}{{/each}}{{count Opportunities}}{{#if Cases}}x{{/if}}'
      );
      Map<String, ODQueryPlanner.ChildPlan> byKey = new Map<String, ODQueryPlanner.ChildPlan>();
      for (ODQueryPlanner.ChildPlan c : p.children) {
        byKey.put(c.key, c);
      }
      Assert.isTrue(
        byKey.keySet()
          .containsAll(new Set<String>{ 'contacts', 'opportunities', 'cases' }),
        String.valueOf(byKey.keySet())
      );
      ODQueryPlanner.ChildPlan contacts = byKey.get('contacts');
      Assert.areEqual('Contact', contacts.objectName);
      Assert.isTrue(
        new Set<String>(contacts.fields)
          .containsAll(
            new Set<String>{ 'Id', 'LastName', 'Owner.Name', 'Email' }
          )
      );
      Assert.areEqual(1, contacts.children.size());
      ODQueryPlanner.ChildPlan cases = contacts.children[0];
      Assert.areEqual('Case', cases.objectName);
      Assert.areEqual('ContactId', cases.parentField);
      Assert.isTrue(
        new Set<String>(cases.fields)
          .containsAll(new Set<String>{ 'Id', 'Subject', 'ContactId' })
      );

      String soql = ODQueryPlanner.rootSoql(p);
      Assert.isTrue(
        soql.contains('FROM Contacts LIMIT ' + (ODQueryPlanner.rowCap() + 1)),
        soql
      );
      Assert.isTrue(soql.endsWith('FROM Account WHERE Id IN :ids'), soql);
      Assert.areEqual(
        'SELECT ' +
          String.join(cases.fields, ', ') +
          ' FROM Case WHERE ContactId IN :parentIds LIMIT :lim',
        ODQueryPlanner.grandchildSoql(cases)
      );
    }
  }

  @IsTest
  static void listHelperFieldsAreQueried() {
    System.runAs(ODTestFactory.adminUser()) {
      ODQueryPlanner.Plan p = plan(
        'Opportunity',
        '{{#each (groupBy (sortBy OpportunityLineItems "Product2.Family") "Product2.Family")}}{{Key}}' +
          '{{currency (sum Rows "TotalPrice")}}{{#each (limit (sortBy Rows "UnitPrice" "desc") 3)}}{{Product2.Name}}{{/each}}{{/each}}' +
          '{{count (where OpportunityContactRoles "IsPrimary" true)}}{{qr (concat "https://example.com/?ref=" Name)}}'
      );
      Assert.isTrue(p.warnings.isEmpty(), String.valueOf(p.warnings));
      Map<String, ODQueryPlanner.ChildPlan> byKey = new Map<String, ODQueryPlanner.ChildPlan>();
      for (ODQueryPlanner.ChildPlan c : p.children) {
        byKey.put(c.key, c);
      }
      Assert.areEqual(
        new Set<String>{ 'opportunitylineitems', 'opportunitycontactroles' },
        byKey.keySet()
      );
      Assert.isTrue(
        new Set<String>(byKey.get('opportunitylineitems').fields)
          .containsAll(
            new Set<String>{
              'Product2.Family',
              'TotalPrice',
              'UnitPrice',
              'Product2.Name'
            }
          ),
        String.valueOf(byKey.get('opportunitylineitems').fields)
      );
      Assert.isTrue(
        byKey.get('opportunitycontactroles').fields.contains('IsPrimary')
      );
      Assert.isTrue(p.fields.contains('Name'));
    }
  }

  @IsTest
  static void invalidPathsBecomeWarnings() {
    System.runAs(ODTestFactory.adminUser()) {
      ODQueryPlanner.Plan p = plan(
        'Account',
        '{{Bogus__c}}{{Name.Foo}}{{BillingAddress.Planet}}{{#each Widgets}}{{Name}}{{/each}}' +
          '{{#each Contacts}}{{#each Gadgets}}{{X}}{{/each}}{{/each}}' +
          '{{#each Contacts}}{{#each Cases}}{{#each CaseComments}}{{CommentBody}}{{/each}}{{/each}}{{/each}}' +
          '{{#each ChildAccounts}}{{#each ChildAccounts}}{{#each ChildAccounts}}{{#each ChildAccounts}}' +
          '{{#each ChildAccounts}}{{#each ChildAccounts}}{{#each ChildAccounts}}{{#each ChildAccounts}}' +
          '{{#each ChildAccounts}}{{#each ChildAccounts}}{{#each ChildAccounts}}{{Name}}' +
          '{{/each}}{{/each}}{{/each}}{{/each}}{{/each}}{{/each}}{{/each}}{{/each}}{{/each}}{{/each}}{{/each}}' +
          '{{Owner.' +
          'Manager.'.repeat(50) +
          'Name}}'
      );
      String all = String.join(p.warnings, '\n');
      Assert.isTrue(
        all.contains('field "Bogus__c" doesn\'t exist on Account'),
        all
      );
      Assert.isTrue(all.contains('"Name" is not a lookup on Account'), all);
      Assert.isTrue(
        all.contains('"Planet" is not part of BillingAddress'),
        all
      );
      Assert.isTrue(
        all.contains('"Widgets" is not a child relationship of Account'),
        all
      );
      Assert.isTrue(
        all.contains('"Gadgets" is not a child relationship of Contact'),
        all
      );
      Assert.isTrue(all.contains('at most ten levels deep'), all);
      Assert.isFalse(all.contains('CaseComments'), 'three levels load: ' + all);
      Assert.isTrue(all.contains('more than 50 lookups'), all);
      Assert.isTrue(p.invalidPaths.contains('bogus__c'));
      Assert.isFalse(
        String.join(p.fields, ',').contains('Bogus'),
        'invalid fields are not queried'
      );
    }
  }

  @IsTest
  static void polymorphicLookupsFallBackToName() {
    System.runAs(ODTestFactory.adminUser()) {
      ODQueryPlanner.Plan p = plan(
        'Case',
        '{{Owner.Name}}{{Owner.Email}}{{Owner.No_Such_Field__c}}{{Owner}}'
      );
      Set<String> fields = new Set<String>(p.fields);
      Assert.isTrue(fields.contains('Owner.Name'));
      Assert.isTrue(fields.contains('Owner.Email'));
      Assert.isNull(p.polys);
      Assert.isTrue(
        String.join(p.warnings, ' ').contains('only its Name is available'),
        String.valueOf(p.warnings)
      );

      // A field some of the objects have loads with TYPEOF (docs/contracts.md, Data resolution).
      ODQueryPlanner.Plan d = plan(
        'Case',
        '{{Owner.Name}}{{Owner.Email}}{{Owner.Department}}'
      );
      Assert.isTrue(d.warnings.isEmpty(), String.valueOf(d.warnings));
      Assert.isFalse(new Set<String>(d.fields).contains('Owner.Name'));
      Assert.areEqual(1, d.polys.size());
      Assert.areEqual(
        new List<String>{ 'Id', 'Email', 'Name' },
        d.polys[0].elseFields
      );
      Assert.areEqual(1, d.polys[0].types.size());
      Assert.areEqual('User', d.polys[0].types[0].objectName);
      Assert.isTrue(
        d.polys[0].types[0].fields.contains('Department'),
        String.valueOf(d.polys[0].types[0].fields)
      );

      ODQueryPlanner.Plan t = plan('Task', '{{What.Name}}{{Who.Name}}');
      Assert.isTrue(
        new Set<String>(t.fields)
          .containsAll(new Set<String>{ 'What.Name', 'Who.Name' })
      );
    }
  }

  @IsTest
  static void customRelationshipsAndSettingsCap() {
    System.runAs(ODTestFactory.adminUser()) {
      ODQueryPlanner.Plan p = plan(
        'Document_Template_Version__c',
        '{{Template__r.Name}}{{Template__r}}'
      );
      Assert.isTrue(
        new Set<String>(p.fields).contains('Template__r.Name'),
        String.valueOf(p.fields)
      );

      ODSettings.testOverride = new Document_Settings__mdt(
        Max_Child_Rows__c = 42
      );
      Assert.areEqual(42, ODQueryPlanner.rowCap());
      ODQueryPlanner.childRowCap = null;
      ODSettings.testOverride = new Document_Settings__mdt();
      Assert.areEqual(ODQueryPlanner.CHILD_ROW_CAP, ODQueryPlanner.rowCap());
    }
  }

  @IsTest
  static void unknownRootObjectThrows() {
    System.runAs(ODTestFactory.adminUser()) {
      try {
        ODQueryPlanner.plan(
          'No_Such_Object__c',
          new Map<String, Set<String>>{ '' => new Set<String>() }
        );
        Assert.fail('expected ODException');
      } catch (ODException e) {
        Assert.isTrue(e.getMessage().contains('does not exist'));
      }
      Assert.isNull(ODQueryPlanner.info(''));
      Assert.isNull(ODQueryPlanner.info('No_Such_Object__c'));
    }
  }

  @IsTest
  static void fieldKinds() {
    System.runAs(ODTestFactory.adminUser()) {
      Assert.areEqual(
        'currency',
        ODQueryPlanner.fieldKind('Opportunity', 'amount')
      );
      Assert.areEqual(
        'percent',
        ODQueryPlanner.fieldKind('Opportunity', 'Probability')
      );
      Assert.areEqual('other', ODQueryPlanner.fieldKind('Opportunity', 'Name'));
      Assert.areEqual(
        'other',
        ODQueryPlanner.fieldKind('Opportunity', 'Nope__c')
      );
      Assert.areEqual('other', ODQueryPlanner.fieldKind(null, 'Name'));
      Assert.areEqual(
        'picklist',
        ODQueryPlanner.fieldKind('Opportunity', 'StageName')
      );
      Assert.areEqual(
        'boolean',
        ODQueryPlanner.fieldKind('Opportunity', 'IsPrivate')
      );
      Assert.areEqual(
        'currency',
        ODQueryPlanner.fieldKind('Opportunity', 'amount'),
        'cached'
      );
    }
  }

  @IsTest
  static void picklistLabelsComeFromDescribe() {
    System.runAs(ODTestFactory.adminUser()) {
      Map<String, String> labels = ODQueryPlanner.picklistLabels(
        'Opportunity',
        'stagename'
      );
      List<Schema.PicklistEntry> entries = Opportunity.StageName.getDescribe()
        .getPicklistValues();
      Assert.areEqual(entries.size(), labels.size());
      for (Schema.PicklistEntry pe : entries) {
        Assert.areEqual(pe.getLabel(), labels.get(pe.getValue()));
      }
      Assert.isTrue(
        labels === ODQueryPlanner.picklistLabels('opportunity', 'StageName'),
        'cached per field'
      );
      Assert.isTrue(
        ODQueryPlanner.picklistLabels('Opportunity', 'Name').isEmpty()
      );
      Assert.isTrue(
        ODQueryPlanner.picklistLabels('Opportunity', 'Nope__c').isEmpty()
      );
      Assert.isTrue(ODQueryPlanner.picklistLabels(null, 'Name').isEmpty());
      // Multi-select picklists, where the org has one on a standard object.
      for (
        String objectName : new List<String>{
          'QuickText',
          'Idea',
          'Contact',
          'Account',
          'Product2'
        }
      ) {
        ODQueryPlanner.ObjectInfo oi = ODQueryPlanner.info(objectName);
        if (oi == null) {
          continue;
        }
        for (String fieldName : oi.fieldMap.keySet()) {
          if (
            oi.field(fieldName).getType() == Schema.DisplayType.MULTIPICKLIST
          ) {
            Assert.areEqual(
              'multipicklist',
              ODQueryPlanner.fieldKind(objectName, fieldName)
            );
            Assert.areEqual(
              oi.field(fieldName).getPicklistValues().size(),
              ODQueryPlanner.picklistLabels(objectName, fieldName).size()
            );
            return;
          }
        }
      }
    }
  }

  @IsTest
  static void planSurvivesJsonRoundTrip() {
    System.runAs(ODTestFactory.adminUser()) {
      ODQueryPlanner.Plan p = plan(
        'Account',
        '{{Name}}{{#each Contacts}}{{LastName}}{{/each}}'
      );
      ODQueryPlanner.Plan back = (ODQueryPlanner.Plan) JSON.deserialize(
        JSON.serialize(p),
        ODQueryPlanner.Plan.class
      );
      Assert.areEqual(
        ODQueryPlanner.rootSoql(p),
        ODQueryPlanner.rootSoql(back)
      );
    }
  }
}
