/**
 * Invocable action for Agentforce and Flow: the compact field list of an object or relationship
 * path as text, so an agent drafting or fixing a template can look up merge fields. Same data as
 * GET /opendocs/v1/describe/{path} (ODDescribeRest): only fields and child objects the running
 * user can read.
 */
public with sharing class ODDescribeFieldsAction {
  public class Input {
    @InvocableVariable(
      label='Object or Path'
      description='API name of the object, for example Opportunity, or an object followed by relationship names, for example Opportunity.Account or Opportunity.OpportunityLineItems.'
      required=true
    )
    public String objectPath;

    @InvocableVariable(
      label='Search Text'
      description='Optional text to match in field and relationship API names, for example "amount". Leave blank for all fields.'
    )
    public String searchText;
  }

  public class Output {
    @InvocableVariable(
      label='Success'
      description='True when the object or path was found and Field List is filled.'
    )
    public Boolean success;

    @InvocableVariable(
      label='Field List'
      description='Text with the object, then a line of fields (ApiName:type), a line of lookups (Relationship -> Object; merge as {{Relationship.Field}}) and a line of child relationships (Relationship -> Object; loop with {{#each Relationship}}). Blank when Success is false.'
    )
    public String fieldList;

    @InvocableVariable(
      label='Message'
      description='How many fields were found, or why the object or path could not be described.'
    )
    public String message;
  }

  @InvocableMethod(
    label='Describe Fields for Template'
    description='Lists the fields, lookups and child relationships the running user can read on an object or relationship path, in a compact form for writing Open Documents template merge tags.'
    category='Open Documents'
  )
  public static List<Output> describe(List<Input> inputs) {
    List<Output> outs = new List<Output>();
    for (Input i : inputs) {
      outs.add(describeOne(i));
    }
    return outs;
  }

  private static Output describeOne(Input i) {
    Output o = new Output();
    o.success = false;
    String path = i == null || String.isBlank(i.objectPath)
      ? null
      : i.objectPath.trim();
    if (path == null) {
      o.message = 'Provide an object API name or path, for example Opportunity or Opportunity.Account.';
      return o;
    }
    ODTemplateController.DescribeTarget target;
    try {
      target = ODTemplateController.describeTarget(path);
    } catch (ODException e) {
      o.message = e.getMessage();
      return o;
    }
    String q = String.isBlank(i.searchText)
      ? null
      : i.searchText.trim().toLowerCase();
    ODDescribeRest.Compact c = ODDescribeRest.compact(target, q, true, false);
    o.success = true;
    o.fieldList = text(c);
    o.message =
      c.f.size() +
      ' fields, ' +
      c.r.size() +
      ' lookups and ' +
      c.c.size() +
      ' child relationships on ' +
      c.o +
      (q == null ? '.' : ' matching "' + i.searchText.trim() + '".');
    return o;
  }

  @TestVisible
  private static String text(ODDescribeRest.Compact c) {
    List<String> lines = new List<String>{ 'Object: ' + c.o };
    if (c.p != null) {
      lines.add(
        'Merge prefix: ' +
          c.p +
          ' (put it before these fields in a template on the first object of the path)'
      );
    }
    lines.add('Fields: ' + String.join(c.f, ', '));
    lines.add('Lookups: ' + pairs(c.r));
    lines.add('Child relationships: ' + pairs(c.c));
    return String.join(lines, '\n');
  }

  private static String pairs(Map<String, String> m) {
    List<String> out = new List<String>();
    for (String k : m.keySet()) {
      out.add(k + ' -> ' + m.get(k));
    }
    return String.join(out, ', ');
  }
}
