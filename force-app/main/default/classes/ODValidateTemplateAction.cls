/**
 * Invocable action for Agentforce and Flow: checks a template body without saving it, as the
 * Studio's validate and POST /opendocs/v1/lint do (ODTemplateController.lint), and returns one
 * line per error or warning with its line and column.
 */
public with sharing class ODValidateTemplateAction {
  public class Input {
    @InvocableVariable(
      label='Template HTML'
      description='The template body to check: HTML with merge tags such as {{Name}} and {{#each OpportunityLineItems}}...{{/each}}.'
      required=true
    )
    public String html;

    @InvocableVariable(
      label='CSS'
      description='Optional template CSS, checked for styles the native PDF renderer cannot draw.'
    )
    public String css;

    @InvocableVariable(
      label='Root Object'
      description='API name of the object the template is for, for example Opportunity. Enables warnings for misspelt fields and relationships. Use this or Template Id.'
    )
    public String rootObject;

    @InvocableVariable(
      label='Template Id'
      description='Optional Document_Template__c Id. Its root object is used when Root Object is blank, and its preferred renderer sets how renderer warnings are reported.'
    )
    public Id templateId;
  }

  public class Output {
    @InvocableVariable(
      label='Valid'
      description='True when the template has no errors and can be saved. Warnings do not make it invalid.'
    )
    public Boolean valid;

    @InvocableVariable(
      label='Errors'
      description='One line per error: "line L, column C: message". Fix these before saving the template.'
    )
    public List<String> errors;

    @InvocableVariable(
      label='Warnings'
      description='One line per warning: "line L, column C [feature]: message", without the position when it is about the whole template. Warnings cover unknown fields and styles the native renderer cannot draw.'
    )
    public List<String> warnings;

    @InvocableVariable(
      label='Message'
      description='The errors, then the warnings, one per line, or a note that the template has none.'
    )
    public String message;
  }

  @InvocableMethod(
    label='Validate Document Template'
    description='Checks an Open Documents template body without saving it: tag errors, misspelt fields for the root object, and styles the native PDF renderer cannot draw, each with line and column.'
    category='Open Documents'
  )
  public static List<Output> validate(List<Input> inputs) {
    Set<Id> ids = new Set<Id>();
    for (Input i : inputs) {
      if (i != null && i.templateId != null) {
        ids.add(i.templateId);
      }
    }
    Map<Id, Document_Template__c> templates = new Map<Id, Document_Template__c>();
    if (!ids.isEmpty()) {
      // The fields ODTemplateController.templateFor selects: lint reads them all.
      templates = new Map<Id, Document_Template__c>(
        [
          SELECT
            Id,
            Name,
            Template_Type__c,
            Preferred_Renderer__c,
            Root_Object__c
          FROM Document_Template__c
          WHERE Id IN :ids
          WITH USER_MODE
        ]
      );
    }
    List<Output> outs = new List<Output>();
    for (Input i : inputs) {
      outs.add(validateOne(i, templates));
    }
    return outs;
  }

  private static Output validateOne(
    Input i,
    Map<Id, Document_Template__c> templates
  ) {
    Output o = new Output();
    o.valid = false;
    o.errors = new List<String>();
    o.warnings = new List<String>();
    if (i == null || i.html == null) {
      o.errors.add('Provide the template HTML.');
    } else if (i.templateId != null && !templates.containsKey(i.templateId)) {
      o.errors.add(
        'Template ' +
          i.templateId +
          ' was not found, or you don\'t have access to it.'
      );
    } else {
      ODTemplateController.ValidationResult r = ODTemplateController.lint(
        i.html,
        i.css,
        i.templateId == null ? null : templates.get(i.templateId),
        String.isBlank(i.rootObject) ? null : i.rootObject.trim()
      );
      o.valid = r.valid;
      for (ODTemplateCompiler.TemplateError e : r.errors) {
        o.errors.add(at(e.line, e.column, null) + e.message);
      }
      for (ODNativeCompat.Warning w : r.warnings) {
        o.warnings.add(at(w.line, w.column, w.feature) + w.message);
      }
    }
    List<String> lines = new List<String>();
    for (String e : o.errors) {
      lines.add('Error: ' + e);
    }
    for (String w : o.warnings) {
      lines.add('Warning: ' + w);
    }
    o.message = lines.isEmpty()
      ? 'No errors or warnings.'
      : String.join(lines, '\n');
    return o;
  }

  /** "line 2, column 1 [field]: ", leaving out what is missing. */
  private static String at(Integer line, Integer column, String feature) {
    String s = line == null
      ? ''
      : 'line ' + line + (column == null ? '' : ', column ' + column);
    if (feature != null) {
      s += (s == '' ? '' : ' ') + '[' + feature + ']';
    }
    return s == '' ? '' : s + ': ';
  }
}
