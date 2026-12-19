@IsTest
private class ODBudgetTest {
  private static ODQueryPlanner.Plan plan(String root, String body) {
    return ODQueryPlanner.plan(
      root,
      ODTemplateCompiler.compile(body).collectFieldPaths()
    );
  }

  private static ODGenerationService.Request req(Id templateId, Id recordId) {
    ODGenerationService.Request r = new ODGenerationService.Request();
    r.templateId = templateId;
    r.recordId = recordId;
    return r;
  }

  /** Leaves the data `bytes` of heap above what the transaction holds now. */
  private static void heapRoom(Integer bytes) {
    ODBudget.heapLimit = ((Limits.getHeapSize() + bytes) / 0.6).intValue();
  }

  private static ODBudget.OverBudgetException resolveOver(
    ODQueryPlanner.Plan p,
    Set<Id> ids
  ) {
    try {
      ODDataResolver.resolve(p, ids);
    } catch (ODBudget.OverBudgetException e) {
      return e;
    }
    return null;
  }

  @IsTest
  static void estimateCountsStepsRowsAndVerdicts() {
    System.runAs(ODTestFactory.adminUser()) {
      ODQueryPlanner.Plan p = plan(
        'Account',
        '{{Name}}{{#each Contacts}}{{LastName}}{{#each Cases}}{{Subject}}{{/each}}{{/each}}'
      );
      Integer cap = ODQueryPlanner.rowCap();
      ODBudget.Estimate one = ODBudget.estimate(p, 1, false);
      Assert.areEqual(2, one.queries);
      Assert.areEqual(1 + 20 + 400, one.rowsLikely);
      Assert.areEqual(1 + cap + (Long) cap * cap, one.rowsWorst);
      Assert.areEqual(ODBudget.SYNC, one.verdict);
      Assert.isTrue(one.recordsPerTransaction > 1, String.valueOf(one));
      Assert.areEqual('contacts.cases', one.heaviestNode);
      Assert.isTrue(one.notes[0].contains('Contacts, Cases'), one.notes[0]);
      Assert.isTrue(one.heapBytes > 0 && one.cpuMs > 0);

      // Heap and CPU scale with the records; queries don't.
      ODBudget.Estimate many = ODBudget.estimate(p, 1000, false);
      Assert.areEqual(2, many.queries);
      Assert.areEqual(one.rowsLikely, many.rowsLikely);
      Assert.areEqual(ODBudget.BATCH, many.verdict);
      Assert.areEqual(one.recordsPerTransaction, many.recordsPerTransaction);
      Assert.isTrue(many.heapBytes > one.heapBytes * 900);

      // The background budgets are larger: as many or more records fit a transaction there.
      ODBudget.Estimate async = ODBudget.estimate(p, 1000, true);
      Assert.isTrue(
        async.recordsPerTransaction >= one.recordsPerTransaction,
        async.recordsPerTransaction + ' vs ' + one.recordsPerTransaction
      );

      // Too large for this transaction's heap, but not for a background one.
      ODBudget.heapLimit = 1000;
      ODBudget.Estimate big = ODBudget.estimate(p, 1, false);
      Assert.areEqual(ODBudget.ASYNC, big.verdict);
      Assert.isTrue(big.recordsPerTransaction >= 1);
      ODBudget.heapLimit = null;

      // Four levels at 20 rows each: 160,000 likely rows, more than any transaction allows.
      ODQueryPlanner.Plan deep = plan(
        'Account',
        '{{#each ChildAccounts}}{{#each ChildAccounts}}{{#each ChildAccounts}}{{#each Contacts}}{{LastName}}{{/each}}{{/each}}{{/each}}{{/each}}'
      );
      ODBudget.Estimate huge = ODBudget.estimate(deep, 1, true);
      Assert.areEqual(ODBudget.TOO_LARGE, huge.verdict);
      Assert.areEqual(0, huge.recordsPerTransaction);
      Assert.isTrue(
        huge.notes[huge.notes.size() - 1].contains('childaccounts'),
        String.valueOf(huge.notes)
      );

      // Two queries are more than the one left here, so one record needs the background.
      ODBudget.queryLimit = ODBudget.RESERVED_QUERIES + 1;
      Assert.areEqual(ODBudget.ASYNC, ODBudget.estimate(p, 1, false).verdict);
    }
  }

  @IsTest
  static void estimateCountsRerootsAndListsOnLookedUpRecords() {
    System.runAs(ODTestFactory.adminUser()) {
      ODQueryPlanner.Plan p = plan(
        'Contact',
        '{{Account.Parent.Parent.Parent.Parent.Parent.Name}}{{#each Account.Contacts}}{{LastName}}{{/each}}'
      );
      ODBudget.Estimate e = ODBudget.estimate(p, 1, false);
      Assert.areEqual(ODQueryGraph.compile(p).size(), e.queries);
      // The root row, one re-root row and 20 contacts of the looked-up Account.
      Assert.areEqual(1 + 1 + 20, e.rowsLikely);
    }
  }

  @IsTest
  static void guardStopsBeforeAQueryWhenQueriesRunOut() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = ODTestFactory.accountWithContacts('Guard Co', 2);
      ODQueryPlanner.Plan p = plan(
        'Account',
        '{{Name}}{{#each Contacts}}{{LastName}}{{/each}}'
      );
      Test.startTest();
      ODBudget.queryLimit = ODBudget.RESERVED_QUERIES;
      Integer q0 = Limits.getQueries();
      ODBudget.OverBudgetException e = resolveOver(p, new Set<Id>{ a.Id });
      Integer queries = Limits.getQueries() - q0;
      Test.stopTest();
      Assert.isNotNull(e);
      Assert.areEqual(ODBudget.REASON_QUERIES, e.reason);
      Assert.areEqual('', e.node);
      Assert.areEqual(0, queries, 'no query ran');
      Assert.areEqual(
        'This record\'s data is too large for one transaction: the record query needs more queries than this transaction has left.',
        e.getMessage()
      );
    }
  }

  @IsTest
  static void guardStopsAfterAStepThatUsedTheRows() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = ODTestFactory.accountWithContacts('Rows Co', 3);
      ODQueryPlanner.Plan p = plan(
        'Account',
        '{{Name}}{{#each Contacts}}{{LastName}}{{/each}}'
      );
      Test.startTest();
      // 80% of 3 is 2 rows; the root query returns 4.
      ODBudget.rowLimit = 3;
      ODBudget.OverBudgetException e = resolveOver(p, new Set<Id>{ a.Id });
      Test.stopTest();
      Assert.isNotNull(e);
      Assert.areEqual(ODBudget.REASON_ROWS, e.reason);
      Assert.isTrue(e.getMessage().contains('query rows'), e.getMessage());
    }
  }

  @IsTest
  static void keyedStepStopsInsteadOfLeavingRowsOut() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = ODTestFactory.accountWithContacts('Keyed Co', 3);
      List<Case> cases = new List<Case>();
      for (Contact c : [SELECT Id FROM Contact WHERE AccountId = :a.Id]) {
        cases.add(new Case(ContactId = c.Id, Subject = 'One'));
        cases.add(new Case(ContactId = c.Id, Subject = 'Two'));
      }
      insert cases;
      ODQueryPlanner.Plan p = plan(
        'Account',
        '{{Name}}{{#each Contacts}}{{LastName}}{{#each Cases}}{{Subject}}{{/each}}{{/each}}'
      );
      Test.startTest();
      // 8 rows of budget: the root step uses 4, and the 6 cases don't fit in the 4 left.
      ODBudget.rowLimit = 10;
      Integer q0 = Limits.getQueries();
      ODBudget.OverBudgetException e = resolveOver(p, new Set<Id>{ a.Id });
      Integer queries = Limits.getQueries() - q0;
      Test.stopTest();
      Assert.isNotNull(e);
      Assert.areEqual(ODBudget.REASON_ROWS, e.reason);
      Assert.areEqual('contacts.cases', e.node);
      Assert.isTrue(e.getMessage().contains('the Cases list'), e.getMessage());
      Assert.areEqual(
        2,
        queries,
        'the keyed query ran with the budget as its limit'
      );

      // With the budget back, the same plan resolves every case.
      ODBudget.rowLimit = null;
      ODDataResolver.Result res = ODDataResolver.resolve(
        p,
        new Set<Id>{ a.Id }
      );
      List<Object> contacts = (List<Object>) res.records.get(a.Id)
        .get('contacts');
      Integer n = 0;
      for (Object c : contacts) {
        n += ((List<Object>) ((Map<String, Object>) c).get('cases')).size();
      }
      Assert.areEqual(6, n);
      Assert.isTrue(res.warnings.isEmpty(), String.valueOf(res.warnings));
    }
  }

  @IsTest
  static void guardStopsWhenTheHeapRunsOut() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = ODTestFactory.accountWithContacts('Heap Co', 150);
      ODQueryPlanner.Plan p = plan(
        'Account',
        '{{Name}}{{#each Contacts}}{{LastName}} {{FirstName}} {{Email}}{{/each}}'
      );
      Test.startTest();
      heapRoom(2000);
      ODBudget.OverBudgetException e = resolveOver(p, new Set<Id>{ a.Id });
      Test.stopTest();
      Assert.isNotNull(e);
      Assert.areEqual(ODBudget.REASON_HEAP, e.reason);
      Assert.isTrue(e.getMessage().contains('memory'), e.getMessage());
    }
  }

  /**
   * 200 records whose data doesn't fit together: the chunk is halved until it fits, the rest is
   * Queued, and nothing throws. Queries stay within the limit.
   */
  @IsTest
  static void bulkRunHalvesChunksAndQueuesTheRest() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(200);
      List<Contact> cs = new List<Contact>();
      for (Account a : accs) {
        for (Integer i = 0; i < 3; i++) {
          cs.add(
            new Contact(
              AccountId = a.Id,
              LastName = 'Contact ' + i,
              FirstName = 'Bulk'
            )
          );
        }
      }
      insert cs;
      Document_Template__c t = ODTestFactory.template(
        'Budget bulk',
        'Account',
        '{{Name}}{{#each Contacts}}<p>{{FirstName}} {{LastName}}</p>{{/each}}'
      );
      List<ODGenerationService.Request> reqs = new List<ODGenerationService.Request>();
      for (Account a : accs) {
        reqs.add(req(t.Id, a.Id));
      }
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      Test.startTest();
      heapRoom(120000);
      List<ODGenerationService.Result> rs = ODGenerationService.generateAll(
        reqs
      );
      Integer queries = Limits.getQueries();
      Integer succeeded = 0;
      Integer queued = 0;
      for (ODGenerationService.Result r : rs) {
        Assert.isTrue(r.success, r.message);
        if (r.status == ODGenerationService.STATUS_SUCCEEDED) {
          succeeded++;
        } else {
          Assert.areEqual(ODGenerationService.STATUS_QUEUED, r.status);
          queued++;
        }
      }
      Assert.areEqual(200, succeeded + queued);
      Assert.isTrue(succeeded > 0, 'the first chunk that fits is generated');
      Assert.isTrue(queued > 0, 'the rest is queued');
      Assert.isTrue(queries < Limits.getLimitQueries(), 'queries: ' + queries);
      Assert.areEqual(
        queued,
        [SELECT COUNT() FROM Document_Generation__c WHERE Status__c = 'Queued']
      );
    }
  }

  @IsTest
  static void oneRecordTooLargeIsQueuedOrFailsInTheBackground() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = ODTestFactory.accountWithContacts('Large Co', 60);
      Document_Template__c t = ODTestFactory.template(
        'Budget one',
        'Account',
        '{{Name}}{{#each Contacts}}<p>{{LastName}}</p>{{/each}}'
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      Test.startTest();
      heapRoom(500);
      ODGenerationService.Result queued = ODGenerationService.generate(
        req(t.Id, a.Id)
      );
      Assert.areEqual(ODGenerationService.STATUS_QUEUED, queued.status);
      Assert.areEqual(ODGenerationService.QUEUED_LARGE_MESSAGE, queued.message);

      // The small heap limit stands for a record too large for any transaction, so the heap
      // this test holds doesn't count as spent by earlier code.
      ODBudget.asyncOverride = true;
      ODBudget.spentOverride = false;
      heapRoom(500);
      ODGenerationService.Result failed = ODGenerationService.generate(
        req(t.Id, a.Id)
      );
      Assert.isFalse(failed.success);
      Assert.areEqual(ODGenerationService.ERR_DATA_TOO_LARGE, failed.errorCode);
      Assert.isTrue(
        failed.message.endsWith(ODGenerationService.DATA_TOO_LARGE_HINT),
        failed.message
      );
      Assert.isTrue(failed.message.contains('memory'), failed.message);
    }
  }

  /**
   * #516: in a background transaction whose limits other code already used, a record that
   * doesn't fit what is left is queued for a transaction of its own, not failed as too large.
   */
  @IsTest
  static void spentBackgroundTransactionQueuesInsteadOfFailing() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = ODTestFactory.accountWithContacts('Spent Co', 60);
      Document_Template__c t = ODTestFactory.template(
        'Budget spent before',
        'Account',
        '{{Name}}{{#each Contacts}}<p>{{LastName}}</p>{{/each}}'
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      Test.startTest();
      ODBudget.asyncOverride = true;
      // The record needs 61 rows. Code before generate uses 60 of the 96 the data may use.
      ODBudget.rowLimit = 120;
      Assert.isFalse(ODBudget.spent());
      List<Contact> before = [SELECT Id FROM Contact WHERE AccountId = :a.Id];
      Assert.areEqual(60, before.size());
      Assert.isTrue(ODBudget.spent());
      ODGenerationService.Result queued = ODGenerationService.generate(
        req(t.Id, a.Id)
      );
      Assert.isTrue(queued.success, queued.message);
      Assert.areEqual(ODGenerationService.STATUS_QUEUED, queued.status);
      Assert.areEqual(ODGenerationService.QUEUED_LARGE_MESSAGE, queued.message);
      Document_Generation__c g = [
        SELECT Status__c, Request_Json__c, Job_Id__c
        FROM Document_Generation__c
        WHERE Id = :queued.generationId
      ];
      Assert.areEqual('Queued', g.Status__c);
      Assert.isNotNull(g.Job_Id__c);
      Assert.isTrue(
        g.Request_Json__c.contains('"startSmall":true'),
        g.Request_Json__c
      );

      // The same record in a background transaction nothing else used: too large, so the
      // queue can't loop.
      ODBudget.rowLimit = ((Limits.getQueryRows() + 40) / 0.8).intValue();
      ODBudget.spentOverride = false;
      ODGenerationService.Result failed = ODGenerationService.generate(
        req(t.Id, a.Id)
      );
      Assert.areEqual(ODGenerationService.ERR_DATA_TOO_LARGE, failed.errorCode);
    }
  }

  /** #516: when the spent transaction can't start a background job either, the message says so. */
  @IsTest
  static void spentTransactionThatCantQueueSaysSo() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = ODTestFactory.accountWithContacts('Spent Co', 60);
      Document_Template__c t = ODTestFactory.template(
        'Budget spent no queue',
        'Account',
        '{{Name}}{{#each Contacts}}<p>{{LastName}}</p>{{/each}}'
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      Test.startTest();
      while (Limits.getQueueableJobs() < Limits.getLimitQueueableJobs()) {
        System.enqueueJob(
          new ODGenerationJob(new List<ODGenerationService.Request>())
        );
      }
      ODBudget.asyncOverride = true;
      ODBudget.spentOverride = true;
      heapRoom(500);
      ODGenerationService.Result r = ODGenerationService.generate(
        req(t.Id, a.Id)
      );
      Assert.isFalse(r.success);
      Assert.areEqual(ODGenerationService.ERR_QUEUE_FAILED, r.errorCode);
      Assert.isTrue(
        r.message.startsWith(ODGenerationService.QUEUE_FAILED_LARGE),
        r.message
      );
      Assert.isTrue(
        r.message.contains('cannot start another background job'),
        r.message
      );
      // The request is kept, so the generation can be retried.
      Document_Generation__c g = [
        SELECT Status__c, Request_Json__c
        FROM Document_Generation__c
        WHERE Id = :r.generationId
      ];
      Assert.areEqual('Failed', g.Status__c);
      Assert.isNotNull(g.Request_Json__c);
    }
  }

  @IsTest
  static void noQueriesLeftQueuesTheRest() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(3);
      Document_Template__c t = ODTestFactory.template(
        'Budget queries',
        'Account',
        '{{Name}}'
      );
      List<ODGenerationService.Request> reqs = new List<ODGenerationService.Request>();
      for (Account a : accs) {
        reqs.add(req(t.Id, a.Id));
      }
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      Test.startTest();
      ODBudget.queryLimit = ODBudget.RESERVED_QUERIES;
      List<ODGenerationService.Result> rs = ODGenerationService.generateAll(
        reqs
      );
      for (ODGenerationService.Result r : rs) {
        Assert.areEqual(ODGenerationService.STATUS_QUEUED, r.status, r.message);
      }

      // In the background with nothing merged, the plan alone needs too many queries.
      ODBudget.asyncOverride = true;
      List<ODGenerationService.Result> bg = ODGenerationService.generateAll(
        new List<ODGenerationService.Request>{ req(t.Id, accs[0].Id) }
      );
      Assert.areEqual(ODGenerationService.ERR_DATA_TOO_LARGE, bg[0].errorCode);
    }
  }

  @IsTest
  static void packTooLargeIsQueued() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = ODTestFactory.accountWithContacts('Pack Co', 60);
      Document_Pack__c pack = new Document_Pack__c(
        Name = 'Budget pack',
        Root_Object__c = 'Account',
        Active__c = true
      );
      insert pack;
      List<Document_Pack_Item__c> items = new List<Document_Pack_Item__c>();
      for (Integer i = 0; i < 2; i++) {
        Document_Template__c t = ODTestFactory.template(
          'Pack part ' + i,
          'Account',
          '{{Name}}{{#each Contacts}}<p>{{LastName}}</p>{{/each}}'
        );
        items.add(
          new Document_Pack_Item__c(
            Pack__c = pack.Id,
            Template__c = t.Id,
            Order__c = i
          )
        );
      }
      insert items;
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      Test.startTest();
      heapRoom(500);
      List<ODGenerationService.Result> rs = ODGenerationService.generatePack(
        pack.Id,
        a.Id
      );
      Assert.areEqual(2, rs.size());
      for (ODGenerationService.Result r : rs) {
        Assert.areEqual(ODGenerationService.STATUS_QUEUED, r.status, r.message);
      }
    }
  }

  @IsTest
  static void batchScopeComesFromTheEstimate() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c small = ODTestFactory.template(
        'Scope small',
        'Account',
        '{{Name}}'
      );
      // No stored plan: the default scope.
      Assert.areEqual(
        ODBatchGenerate.DEFAULT_SCOPE,
        ODBatchGenerate.scopeFor(small.Id)
      );
      String body = '{{Name}}{{#each ChildAccounts}}{{Name}}{{#each Contacts}}{{LastName}}{{#each Cases}}{{Subject}}{{/each}}{{/each}}{{/each}}';
      // A draft as the active version, so its stored plan can be set (published plans are read-only).
      Document_Template__c deep = ODTestFactory.draftTemplate(
        'Scope deep',
        'Account',
        body
      );
      ODQueryPlanner.Plan p = plan('Account', body);
      Id versionId = [
        SELECT Id
        FROM Document_Template_Version__c
        WHERE Template__c = :deep.Id
      ]
      .Id;
      update new Document_Template_Version__c(
        Id = versionId,
        Query_Tree__c = JSON.serialize(p)
      );
      update new Document_Template__c(
        Id = deep.Id,
        Active_Version__c = versionId
      );
      Integer expected = Math.max(
        1,
        Math.min(
          ODBatchGenerate.ESTIMATED_MAX_SCOPE,
          ODBudget.estimate(p, 20, true).recordsPerTransaction
        )
      );
      Integer scope = ODBatchGenerate.scopeFor(deep.Id);
      Assert.areEqual(expected, scope);
      Assert.isTrue(
        scope < ODBatchGenerate.DEFAULT_SCOPE,
        'three levels of lists at 20 rows each are a large document: ' + scope
      );

      // #518: a small plan gets the largest estimated scope, by Id and by name, and the
      // template is read once per transaction.
      String smallBody = '{{Name}}';
      Document_Template__c light = ODTestFactory.draftTemplate(
        'Scope light',
        'Account',
        smallBody
      );
      Id lightVersion = [
        SELECT Id
        FROM Document_Template_Version__c
        WHERE Template__c = :light.Id
      ]
      .Id;
      update new Document_Template_Version__c(
        Id = lightVersion,
        Query_Tree__c = JSON.serialize(plan('Account', smallBody))
      );
      update new Document_Template__c(
        Id = light.Id,
        Active_Version__c = lightVersion
      );
      Integer q0 = Limits.getQueries();
      Assert.areEqual(
        ODBatchGenerate.ESTIMATED_MAX_SCOPE,
        ODBatchGenerate.scopeFor(light.Id)
      );
      Assert.areEqual(1, Limits.getQueries() - q0);
      Assert.areEqual(
        ODBatchGenerate.ESTIMATED_MAX_SCOPE,
        ODBatchGenerate.estimatedScope(light.Id, null)
      );
      Assert.areEqual(1, Limits.getQueries() - q0, 'kept for the transaction');
      Assert.areEqual(
        ODBatchGenerate.ESTIMATED_MAX_SCOPE,
        ODBatchGenerate.estimatedScope(null, 'Scope light')
      );
      Assert.areEqual(
        scope,
        ODBatchGenerate.estimatedScope(null, 'scope DEEP')
      );
      Assert.areEqual(
        ODBatchGenerate.DEFAULT_SCOPE,
        ODBatchGenerate.estimatedScope(null, 'No such template')
      );
      Assert.isTrue(
        ODBatchGenerate.ESTIMATED_MAX_SCOPE <= ODBatchGenerate.MAX_SCOPE
      );
      Assert.areEqual(
        ODBatchGenerate.DEFAULT_SCOPE,
        ODBatchGenerate.scopeFor(
          ODTestFactory.fakeId(Document_Template__c.SObjectType)
        )
      );
    }
  }

  @IsTest
  static void generateCardOffersBackgroundGeneration() {
    System.runAs(ODTestFactory.adminUser()) {
      Account a = ODTestFactory.accountWithContacts('Card Co', 60);
      Document_Template__c t = ODTestFactory.template(
        'Budget card',
        'Account',
        '{{Name}}{{#each Contacts}}<p>{{LastName}}</p>{{/each}}'
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      Test.startTest();
      heapRoom(500);
      Map<String, Object> prepared = ODGenerateController.prepare(t.Id, a.Id);
      Assert.areEqual(true, prepared.get('background'));
      Assert.isNull(prepared.get('generationId'));
      Assert.areEqual(
        ODGenerateController.BACKGROUND_MESSAGE,
        prepared.get('message')
      );
      Assert.areEqual(0, [SELECT COUNT() FROM Document_Generation__c]);

      heapRoom(500);
      ODGenerateController.CompleteResult r = ODGenerateController.generateInBackground(
        t.Id,
        a.Id,
        'DRAFT',
        'DOCX'
      );
      Assert.areEqual(ODGenerationService.STATUS_QUEUED, r.status);
      Assert.isNotNull(r.generationId);
      Assert.isNull(r.contentDocumentId);
      // The card's Draft watermark stays with the queued document.
      ODGenerationService.Request queued = (ODGenerationService.Request) JSON.deserialize(
        [
          SELECT Request_Json__c
          FROM Document_Generation__c
          WHERE Id = :r.generationId
        ]
        .Request_Json__c,
        ODGenerationService.Request.class
      );
      Assert.areEqual('DRAFT', queued.watermark);
      // So does the format chosen on the card (#517).
      Assert.areEqual('DOCX', queued.format);

      // A record that fits is saved at once.
      ODBudget.heapLimit = null;
      ODGenerateController.CompleteResult saved = ODGenerateController.generateInBackground(
        t.Id,
        a.Id,
        null,
        null
      );
      Assert.areEqual(ODGenerationService.STATUS_SUCCEEDED, saved.status);
      Assert.isNotNull(saved.contentDocumentId);
      // No format: the template's own (PDF), and the saved file's name comes back.
      Assert.isTrue(saved.fileName.endsWith('.pdf'), saved.fileName);
      Assert.areEqual(
        'PDF',
        [
          SELECT Output_Format__c
          FROM Document_Generation__c
          WHERE Id = :saved.generationId
        ]
        .Output_Format__c
      );
    }
  }

  /** A user who can't read a field: the stripInaccessible retry fits the same query budget. */
  @IsTest
  static void restrictedUserRetryStaysWithinTheBudget() {
    User u = ODTestFactory.user(
      new List<String>{ 'Open_Documents_User' },
      new List<String>{ 'Description' },
      null
    );
    Account a = new Account(
      Name = 'Restricted Co',
      Phone = '0123',
      OwnerId = u.Id
    );
    insert a;
    System.runAs(u) {
      ODQueryPlanner.Plan p = plan('Account', '{{Name}} {{Phone}}');
      ODQueryPlanner.rowCap();
      Test.startTest();
      // One query allowed: the failed user-mode attempt doesn't count, the retry does.
      ODBudget.queryLimit = ODBudget.RESERVED_QUERIES + 1;
      ODDataResolver.Result res = ODDataResolver.resolve(
        p,
        new Set<Id>{ a.Id }
      );
      Test.stopTest();
      Map<String, Object> rec = res.records.get(a.Id);
      Assert.areEqual('Restricted Co', rec.get('name'));
      Assert.isNull(rec.get('phone'));
      Assert.isTrue(
        String.join(res.warnings, ' ').contains('Phone'),
        String.valueOf(res.warnings)
      );
    }
  }

  @IsTest
  static void rootAndRerootQueriesStopBeforeTheirRows() {
    System.runAs(ODTestFactory.adminUser()) {
      // A chain of seven Accounts, each the Parent of the next.
      List<Account> chain = new List<Account>();
      Id parentId = null;
      for (Integer i = 0; i < 7; i++) {
        Account a = new Account(Name = 'Chain ' + i, ParentId = parentId);
        insert a;
        chain.add(a);
        parentId = a.Id;
      }
      Account last = chain[6];
      ODQueryPlanner.Plan p = plan(
        'Account',
        '{{Parent.Parent.Parent.Parent.Parent.Parent.Name}}'
      );
      Assert.areEqual(1, p.reroots.size());
      Test.startTest();
      // 80% of 2 is 1 row: the root query's one row fits, the re-root's doesn't.
      ODBudget.rowLimit = 2;
      Integer before = Limits.getQueries();
      ODBudget.OverBudgetException e = resolveOver(p, new Set<Id>{ last.Id });
      Integer rerootQueries = Limits.getQueries() - before;
      // Three Ids can return three rows: refused before the root query.
      before = Limits.getQueries();
      ODBudget.OverBudgetException rootE = resolveOver(
        plan('Account', '{{Name}}'),
        new Set<Id>{ chain[0].Id, chain[1].Id, chain[2].Id }
      );
      Integer rootQueries = Limits.getQueries() - before;
      Test.stopTest();
      Assert.isNotNull(e);
      Assert.areEqual(ODBudget.REASON_ROWS, e.reason);
      Assert.areEqual(1, rerootQueries, 'only the root query ran');
      Assert.isNotNull(rootE);
      Assert.areEqual(ODBudget.REASON_ROWS, rootE.reason);
      Assert.areEqual(0, rootQueries, 'no query ran');
    }
  }

  @IsTest
  static void storedPlanWithOtherNamesIsPlannedAgain() {
    System.runAs(ODTestFactory.adminUser()) {
      String body = '{{Name}}';
      Document_Template__c t = ODTestFactory.draftTemplate(
        'Stored names',
        'Account',
        body
      );
      Id versionId = [
        SELECT Id
        FROM Document_Template_Version__c
        WHERE Template__c = :t.Id
      ]
      .Id;
      Account a = new Account(Name = 'Stored Co');
      insert a;
      ODQueryPlanner.Plan p = plan('Account', body);
      // Not a name the planner writes: used as is, it would add a list to the query.
      p.fields.add('Name, (SELECT Id FROM Contacts)');
      update new Document_Template_Version__c(
        Id = versionId,
        Query_Tree__c = JSON.serialize(p)
      );
      Test.startTest();
      ODMergeService.MergeResult r = ODMergeService.mergeVersion(
        versionId,
        a.Id
      );
      Test.stopTest();
      Assert.isTrue(r.html.contains('Stored Co'), r.html);
    }
  }

  @IsTest
  static void spentBudgetQueuesTheRestToStartSmall() {
    System.runAs(ODTestFactory.adminUser()) {
      List<Account> accs = ODTestFactory.accounts(20);
      List<Contact> cs = new List<Contact>();
      for (Account a : accs) {
        for (Integer i = 0; i < 3; i++) {
          cs.add(new Contact(AccountId = a.Id, LastName = 'Spent ' + i));
        }
      }
      insert cs;
      Document_Template__c t = ODTestFactory.template(
        'Budget spent',
        'Account',
        '{{Name}}{{#each Contacts}}<p>{{LastName}}</p>{{/each}}'
      );
      ODGenerationService.rendererOverride = new ODTestFactory.FakeRenderer();
      Test.startTest();
      // The 20 records need 80 rows; about 60 are left. The first try uses them up, so no
      // smaller chunk can start: the rest is queued to start small, not failed.
      ODBudget.rowLimit = ((Limits.getQueryRows() + 60) / 0.8).intValue();
      ODBudget.asyncOverride = true;
      List<ODGenerationService.Request> reqs = new List<ODGenerationService.Request>();
      for (Account a : accs) {
        reqs.add(req(t.Id, a.Id));
      }
      List<ODGenerationService.Result> rs = ODGenerationService.generateAll(
        reqs
      );
      for (ODGenerationService.Result r : rs) {
        Assert.areEqual(ODGenerationService.STATUS_QUEUED, r.status, r.message);
      }
      for (Document_Generation__c g : [
        SELECT Request_Json__c
        FROM Document_Generation__c
        WHERE Status__c = 'Queued'
      ]) {
        Assert.isTrue(
          g.Request_Json__c.contains('"startSmall":true'),
          g.Request_Json__c
        );
      }

      // The next transaction starts with one record and doubles: it generates some, queues the
      // rest, and fails none.
      ODBudget.rowLimit = ((Limits.getQueryRows() + 60) / 0.8).intValue();
      List<ODGenerationService.Request> again = new List<ODGenerationService.Request>();
      for (Account a : accs) {
        ODGenerationService.Request r = req(t.Id, a.Id);
        r.startSmall = true;
        again.add(r);
      }
      Integer saved = 0;
      Integer queued = 0;
      for (
        ODGenerationService.Result r : ODGenerationService.generateAll(again)
      ) {
        Assert.isTrue(r.success, r.message);
        if (r.status == ODGenerationService.STATUS_QUEUED) {
          queued++;
        } else {
          saved++;
        }
      }
      Assert.isTrue(saved > 0, 'saved ' + saved);
      Assert.isTrue(queued > 0, 'queued ' + queued);
      Assert.areEqual(20, saved + queued);
    }
  }
}
