/**
 * Template access control. Locked templates (Locked__c) can be changed only by users with the
 * Open_Documents_Manage_Locked_Templates custom permission. Restricted templates
 * (Required_Permission__c: custom permission API names, separated by commas) can be seen and
 * generated from only by users with at least one of those permissions.
 */
public with sharing class ODTemplateAccess {
  public static final String MANAGE_LOCKED = 'Open_Documents_Manage_Locked_Templates';
  /** An API name, optionally with a namespace prefix (ns__Name). */
  private static final Pattern API_NAME = Pattern.compile(
    '([A-Za-z][A-Za-z0-9]*(_[A-Za-z0-9]+)*__)?[A-Za-z][A-Za-z0-9]*(_[A-Za-z0-9]+)*'
  );
  /** Permission checks for this transaction, keyed by user Id and lower-case name. */
  private static Map<String, Boolean> granted = new Map<String, Boolean>();

  /** True when the running user has the custom permission. Unknown names are false. */
  public static Boolean hasPermission(String apiName) {
    if (String.isBlank(apiName)) {
      return false;
    }
    String key = UserInfo.getUserId() + ':' + apiName.trim().toLowerCase();
    Boolean ok = granted.get(key);
    if (ok == null) {
      try {
        ok = FeatureManagement.checkPermission(apiName.trim());
      } catch (Exception e) {
        ok = false;
      }
      ok = ok == true;
      granted.put(key, ok);
    }
    return ok;
  }

  // ------------------------------------------------------------------ app access

  public static final String NO_APP_ACCESS_MESSAGE = 'You don\'t have access to Open Documents. Ask your Salesforce admin to assign you the Open Documents User permission set.';

  /**
   * True when the user can read templates and their versions and create generation log rows,
   * which is what the Open Documents User permission set grants.
   */
  public static Boolean canGenerate() {
    return Schema.SObjectType.Document_Template__c.isAccessible() &&
      Schema.SObjectType.Document_Template_Version__c.isAccessible() &&
      Schema.SObjectType.Document_Generation__c.isCreateable();
  }

  /** Throws ODException with NO_APP_ACCESS_MESSAGE when the user can't generate (see canGenerate). */
  public static void checkCanGenerate() {
    if (!canGenerate()) {
      throw new ODException(NO_APP_ACCESS_MESSAGE);
    }
  }

  // ------------------------------------------------------------------ locked templates

  public static Boolean canManageLocked() {
    return hasPermission(MANAGE_LOCKED);
  }

  /** False when the template is locked and the user lacks the Manage Locked Templates permission. */
  public static Boolean canEdit(Document_Template__c t) {
    return t == null || t.Locked__c != true || canManageLocked();
  }

  /** Throws ODException when the user may not change the template (see canEdit). */
  public static void checkEditable(Document_Template__c t) {
    if (!canEdit(t)) {
      throw new ODException(lockedMessage(t.Name));
    }
  }

  public static String lockedMessage(String templateName) {
    return 'Template "' +
      templateName +
      '" is locked. Only users with the Manage Locked Templates permission can change it.';
  }

  // ------------------------------------------------------------------ restricted templates

  /** True when the template has no Required_Permission__c or the user has one of its permissions. */
  public static Boolean canUse(Document_Template__c t) {
    return t == null || canUse(t.Required_Permission__c);
  }

  public static Boolean canUse(String requiredPermission) {
    List<String> names = permissionNames(requiredPermission);
    if (names.isEmpty()) {
      return true;
    }
    for (String n : names) {
      if (hasPermission(n)) {
        return true;
      }
    }
    return false;
  }

  /** Throws ODException when the user may not use the template (see canUse). */
  public static void checkCanUse(Document_Template__c t) {
    if (!canUse(t)) {
      throw new ODException(noAccessMessage(t.Name));
    }
  }

  public static String noAccessMessage(String templateName) {
    return 'You don\'t have permission to use template "' + templateName + '".';
  }

  /** The permission names in a Required_Permission__c value: trimmed, without blanks or repeats. */
  public static List<String> permissionNames(String value) {
    List<String> out = new List<String>();
    if (String.isBlank(value)) {
      return out;
    }
    Set<String> seen = new Set<String>();
    for (String part : value.split('[,;\\n]')) {
      String n = part.trim();
      if (n.length() > 0 && seen.add(n.toLowerCase())) {
        out.add(n);
      }
    }
    return out;
  }

  /**
   * A Required_Permission__c value ready to save: "Name1, Name2", or null when blank. Throws
   * ODException for names that are not API names, and, when the user can read custom
   * permissions, for names that don't exist in the org.
   */
  public static String normalise(String value) {
    List<String> names = permissionNames(value);
    if (names.isEmpty()) {
      return null;
    }
    for (String n : names) {
      if (!API_NAME.matcher(n).matches()) {
        throw new ODException(
          '"' +
            n +
            '" is not a custom permission API name. Use names like Generate_HR_Documents, separated by commas.'
        );
      }
    }
    List<String> unknown = unknownPermissions(names);
    if (!unknown.isEmpty()) {
      throw new ODException(
        'No custom permission is named ' + String.join(unknown, ', ') + '.'
      );
    }
    String joined = String.join(names, ', ');
    if (joined.length() > 255) {
      throw new ODException(
        'The required permissions are longer than 255 characters.'
      );
    }
    return joined;
  }

  /** Names with no matching CustomPermission; empty when the user can't read custom permissions. */
  private static List<String> unknownPermissions(List<String> names) {
    Set<String> devNames = new Set<String>();
    for (String n : names) {
      devNames.add(n.contains('__') ? n.substringAfterLast('__') : n);
    }
    Set<String> known = new Set<String>();
    try {
      for (CustomPermission cp : [
        SELECT DeveloperName, NamespacePrefix
        FROM CustomPermission
        WHERE DeveloperName IN :devNames
        WITH USER_MODE
      ]) {
        known.add(cp.DeveloperName.toLowerCase());
        if (cp.NamespacePrefix != null) {
          known.add(
            (cp.NamespacePrefix + '__' + cp.DeveloperName).toLowerCase()
          );
        }
      }
    } catch (Exception e) {
      return new List<String>();
    }
    List<String> unknown = new List<String>();
    for (String n : names) {
      if (!known.contains(n.toLowerCase())) {
        unknown.add(n);
      }
    }
    return unknown;
  }
}
