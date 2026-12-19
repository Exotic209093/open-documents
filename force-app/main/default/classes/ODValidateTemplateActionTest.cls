@IsTest
private class ODValidateTemplateActionTest {
  private static final String BODY = '<p>{{Nmae}}</p>\n{{#if Name}}\n<div style="display: flex">x</div>';

  private static ODValidateTemplateAction.Input input(
    String html,
    String rootObject,
    Id templateId
  ) {
    ODValidateTemplateAction.Input i = new ODValidateTemplateAction.Input();
    i.html = html;
    i.rootObject = rootObject;
    i.templateId = templateId;
    return i;
  }

  @IsTest
  static void validatesSeveralBodiesInOneCall() {
    System.runAs(ODTestFactory.adminUser()) {
      Document_Template__c a = ODTestFactory.template(
        'Validate Action A',
        'Account',
        '{{Name}}'
      );
      Document_Template__c b = ODTestFactory.template(
        'Validate Action B',
        'Contact',
        '{{LastName}}'
      );
      Document_Template__c gone = ODTestFactory.template(
        'Validate Action Gone',
        'Account',
        '{{Name}}'
      );
      Id goneId = gone.Id;
      delete gone;

      Test.startTest();
      Integer before = Limits.getQueries();
      List<ODValidateTemplateAction.Output> outs = ODValidateTemplateAction.validate(
        new List<ODValidateTemplateAction.Input>{
          input(BODY, 'Account', null),
          input('<p>{{Name}}</p>', 'Account', null),
          input('<p>{{LastName}} {{Nmae}}</p>', null, b.Id),
          input('<p>{{Nmae}}</p>', null, a.Id),
          input('<p>{{Name}}</p>', null, goneId),
          input(null, 'Account', null),
          null
        }
      );
      Integer used = Limits.getQueries() - before;
      Test.stopTest();
      Assert.areEqual(1, used, 'one template query for the whole call');
      Assert.areEqual(7, outs.size());

      ODValidateTemplateAction.Output bad = outs[0];
      Assert.isFalse(bad.valid);
      Assert.areEqual(1, bad.errors.size(), String.valueOf(bad.errors));
      Assert.isTrue(
        bad.errors[0].startsWith('line 2, column 1: '),
        bad.errors[0]
      );
      Assert.areEqual(2, bad.warnings.size(), String.valueOf(bad.warnings));
      Assert.isTrue(
        bad.warnings[0]
          .startsWith(
            'line 1, column 6 [' + ODTemplateLint.FEATURE_FIELD + ']: '
          ),
        bad.warnings[0]
      );
      Assert.isTrue(bad.warnings[0].contains('Nmae'), bad.warnings[0]);
      Assert.isTrue(bad.warnings[1].startsWith('line 3, '), bad.warnings[1]);
      List<String> lines = bad.message.split('\n');
      Assert.areEqual(3, lines.size(), bad.message);
      Assert.isTrue(lines[0].startsWith('Error: line 2'), lines[0]);
      Assert.isTrue(lines[1].startsWith('Warning: line 1'), lines[1]);

      ODValidateTemplateAction.Output clean = outs[1];
      Assert.isTrue(clean.valid);
      Assert.isTrue(clean.errors.isEmpty());
      Assert.isTrue(clean.warnings.isEmpty(), String.valueOf(clean.warnings));
      Assert.areEqual('No errors or warnings.', clean.message);

      ODValidateTemplateAction.Output contact = outs[2];
      Assert.isTrue(contact.valid, contact.message);
      Assert.areEqual(
        1,
        contact.warnings.size(),
        'the template root object (Contact) checks the fields: ' +
        contact.warnings
      );
      Assert.isTrue(contact.warnings[0].contains('Nmae'), contact.message);

      Assert.areEqual(1, outs[3].warnings.size(), outs[3].message);

      ODValidateTemplateAction.Output missing = outs[4];
      Assert.isFalse(missing.valid);
      Assert.isTrue(
        missing.errors[0].contains('was not found'),
        missing.message
      );

      for (Integer k = 5; k < 7; k++) {
        Assert.isFalse(outs[k].valid);
        Assert.areEqual(
          'Provide the template HTML.',
          outs[k].errors[0],
          outs[k].message
        );
      }
    }
  }
}
