/**
 * Invocable action for Agentforce and Flow: lists the active document templates for an object,
 * so an agent can pick one before calling Generate Document.
 */
public with sharing class ODFindTemplatesAction {
  public class Input {
    @InvocableVariable(
      label='Object API Name'
      description='API name of the object to find templates for, for example Opportunity or Account. Use this or Record Id.'
    )
    public String objectApiName;

    @InvocableVariable(
      label='Record Id'
      description='Id of a record. Templates for that record\'s object are returned. Use this or Object API Name.'
    )
    public Id recordId;

    @InvocableVariable(
      label='Search Text'
      description='Optional text to match in the template name or description, for example "invoice".'
    )
    public String searchText;
  }

  public class Output {
    @InvocableVariable(
      label='Template Names'
      description='Names of the matching active templates, in alphabetical order.'
    )
    public List<String> templateNames;

    @InvocableVariable(
      label='Template Ids'
      description='Ids of the matching templates, in the same order as Template Names.'
    )
    public List<Id> templateIds;

    @InvocableVariable(
      label='Template Types'
      description='Type of each template, in the same order as Template Names: "HTML" or "Word". A Word template makes Word (DOCX) files in every context; a PDF from it needs the hosted renderer.'
    )
    public List<String> templateTypes;

    @InvocableVariable(
      label='Output Formats'
      description='Default output format of each template, in the same order as Template Names: "PDF", "DOCX" or "EMAIL" (the template is sent as an email with no file; Generate Document then needs Email To). Generate Document uses it when its Format input is blank.'
    )
    public List<String> outputFormats;

    @InvocableVariable(
      label='Count'
      description='Number of matching templates.'
    )
    public Integer count;

    @InvocableVariable(
      label='Summary'
      description='One line per template: name, its type and default format in brackets, then description, for example "Quote [HTML, PDF]: Customer quote". Use it to choose a template for Generate Document.'
    )
    public String summary;
  }

  @InvocableMethod(
    label='Find Document Templates'
    description='Lists the active Open Documents templates the running user may use for an object or record, with their names, Ids, types (HTML or Word), default output formats (PDF, DOCX or EMAIL) and descriptions. Use a returned name or Id with Generate Document.'
    category='Open Documents'
  )
  public static List<Output> find(List<Input> inputs) {
    Set<String> objects = new Set<String>();
    for (Input i : inputs) {
      String o = objectOf(i);
      if (o != null) {
        objects.add(o);
      }
    }
    Map<String, List<Document_Template__c>> byObject = new Map<String, List<Document_Template__c>>();
    if (!objects.isEmpty()) {
      for (Document_Template__c t : [
        SELECT
          Id,
          Name,
          Description__c,
          Root_Object__c,
          Required_Permission__c,
          Template_Type__c,
          Output_Format__c
        FROM Document_Template__c
        WHERE
          Active__c = TRUE
          AND Active_Version__c != NULL
          AND Root_Object__c IN :objects
        WITH USER_MODE
        ORDER BY Name
        LIMIT 2000
      ]) {
        if (!ODTemplateAccess.canUse(t)) {
          continue;
        }
        String k = t.Root_Object__c.toLowerCase();
        if (!byObject.containsKey(k)) {
          byObject.put(k, new List<Document_Template__c>());
        }
        byObject.get(k).add(t);
      }
    }
    List<Output> outs = new List<Output>();
    for (Input i : inputs) {
      Output o = new Output();
      o.templateNames = new List<String>();
      o.templateIds = new List<Id>();
      o.templateTypes = new List<String>();
      o.outputFormats = new List<String>();
      List<String> lines = new List<String>();
      String obj = objectOf(i);
      List<Document_Template__c> ts = obj == null
        ? null
        : byObject.get(obj.toLowerCase());
      String needle = i == null || String.isBlank(i.searchText)
        ? null
        : i.searchText.trim().toLowerCase();
      if (ts != null) {
        for (Document_Template__c t : ts) {
          String descr = t.Description__c == null ? '' : t.Description__c;
          if (
            needle != null &&
            !t.Name.toLowerCase().contains(needle) &&
            !descr.toLowerCase().contains(needle)
          ) {
            continue;
          }
          String type = ODMergeService.normaliseTemplateType(
            t.Template_Type__c
          );
          String format = ODMergeService.outputFormatValue(t.Output_Format__c);
          o.templateNames.add(t.Name);
          o.templateIds.add(t.Id);
          o.templateTypes.add(type);
          o.outputFormats.add(format);
          lines.add(
            t.Name +
              ' [' +
              type +
              ', ' +
              format +
              ']' +
              (String.isBlank(descr)
                ? ''
                : ': ' + descr.normalizeSpace().left(200))
          );
        }
      }
      o.count = o.templateNames.size();
      o.summary = obj == null
        ? 'Provide an object API name or a record Id.'
        : (lines.isEmpty()
            ? 'No active templates for ' + obj + '.'
            : String.join(lines, '\n'));
      outs.add(o);
    }
    return outs;
  }

  private static String objectOf(Input i) {
    if (i == null) {
      return null;
    }
    if (i.recordId != null) {
      return String.valueOf(i.recordId.getSObjectType());
    }
    return String.isBlank(i.objectApiName) ? null : i.objectApiName.trim();
  }
}
