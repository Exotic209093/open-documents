/**
 * Field warnings with line and column (docs/contracts.md, Field warnings). Runs ODQueryPlanner on
 * a template's field paths and maps each planner warning back to the tags that use the path,
 * through the source offsets ODTemplateCompiler records. Reads describes only, no records.
 */
public with sharing class ODTemplateLint {
  /** A field or lookup that can't be loaded. */
  public static final String FEATURE_FIELD = 'field';
  /** A loop over something that is not a child relationship, or nested too deeply. */
  public static final String FEATURE_RELATIONSHIP = 'relationship';

  /** Field warnings for `bodyHtml` on `rootObject`; empty when the root object is blank. */
  public static List<ODNativeCompat.Warning> fieldWarnings(
    String bodyHtml,
    String rootObject
  ) {
    return fieldWarnings(
      bodyHtml,
      ODTemplateCompiler.compile(bodyHtml),
      rootObject
    );
  }

  /** As fieldWarnings(String, String), for a body already compiled from `bodyHtml`. */
  public static List<ODNativeCompat.Warning> fieldWarnings(
    String bodyHtml,
    ODTemplateCompiler.Template body,
    String rootObject
  ) {
    if (String.isBlank(rootObject)) {
      return new List<ODNativeCompat.Warning>();
    }
    ODQueryPlanner.Plan plan;
    try {
      plan = ODQueryPlanner.plan(rootObject, body.collectFieldPaths());
    } catch (ODException e) {
      return new List<ODNativeCompat.Warning>{
        warning(FEATURE_RELATIONSHIP, e.getMessage())
      };
    }
    return fieldWarnings(bodyHtml, body, plan);
  }

  /**
   * Maps the warnings of `plan` to the tags of `body` (compiled from `bodyHtml`): one warning per
   * tag, ordered by position. Warnings no tag explains (for example from the file name pattern)
   * follow without a line or column.
   */
  public static List<ODNativeCompat.Warning> fieldWarnings(
    String bodyHtml,
    ODTemplateCompiler.Template body,
    ODQueryPlanner.Plan plan
  ) {
    List<ODNativeCompat.Warning> out = new List<ODNativeCompat.Warning>();
    if (plan == null || plan.pathWarnings == null) {
      return out;
    }
    Map<String, List<ODTemplateCompiler.FieldUse>> uses = new Map<String, List<ODTemplateCompiler.FieldUse>>();
    for (ODTemplateCompiler.FieldUse u : body.collectFieldUses()) {
      if (u.offset == null) {
        continue;
      }
      String k = useKey(u.isLoop, u.context, u.path);
      if (!uses.containsKey(k)) {
        uses.put(k, new List<ODTemplateCompiler.FieldUse>());
      }
      uses.get(k).add(u);
    }
    Map<String, String> badLoops = new Map<String, String>();
    for (ODQueryPlanner.PathWarning pw : plan.pathWarnings) {
      if (pw.isLoop && !badLoops.containsKey(pw.context)) {
        badLoops.put(pw.context, pw.message);
      }
    }

    Lines lines = new Lines(bodyHtml == null ? '' : bodyHtml);
    Map<Integer, ODNativeCompat.Warning> located = new Map<Integer, ODNativeCompat.Warning>();
    Set<String> unlocated = new Set<String>();
    List<ODNativeCompat.Warning> rest = new List<ODNativeCompat.Warning>();
    for (ODQueryPlanner.PathWarning pw : plan.pathWarnings) {
      if (pw.isLoop && underBadLoop(pw.context, pw.message, badLoops)) {
        continue;
      }
      String feature = pw.isLoop ? FEATURE_RELATIONSHIP : FEATURE_FIELD;
      List<ODTemplateCompiler.FieldUse> found = uses.get(
        useKey(pw.isLoop, pw.context, pw.isLoop ? null : pw.path)
      );
      if (found == null) {
        if (unlocated.add(pw.message)) {
          rest.add(warning(feature, pw.message));
        }
        continue;
      }
      for (ODTemplateCompiler.FieldUse u : found) {
        // One warning per tag position: case variants of a path plan separately.
        if (located.containsKey(u.offset)) {
          continue;
        }
        ODNativeCompat.Warning w = warning(feature, pw.message);
        List<Integer> pos = lines.at(u.offset);
        w.line = pos[0];
        w.column = pos[1];
        located.put(u.offset, w);
      }
    }
    List<Integer> offsets = new List<Integer>(located.keySet());
    offsets.sort();
    for (Integer o : offsets) {
      out.add(located.get(o));
    }
    out.addAll(rest);
    return out;
  }

  private static String useKey(Boolean isLoop, String context, String path) {
    return (isLoop ? 'L|' : 'F|') + context + '|' + (path == null ? '' : path);
  }

  /**
   * True when a loop that contains `context` already has a relationship warning for the same
   * problem: the same message, or the outer loop is already too deep. A context that only starts
   * with a bad context's text (Account.Contactz after Account) is a list on a looked-up record,
   * not a loop inside it, and keeps its own warning.
   */
  private static Boolean underBadLoop(
    String context,
    String message,
    Map<String, String> badLoops
  ) {
    Integer dot = context.lastIndexOf('.');
    while (dot > 0) {
      context = context.left(dot);
      String outerMessage = badLoops.get(context);
      if (
        outerMessage != null &&
        (outerMessage == message ||
        outerMessage.startsWith(ODQueryPlanner.LOOP_DEPTH_WARNING))
      ) {
        return true;
      }
      dot = context.lastIndexOf('.');
    }
    return false;
  }

  private static ODNativeCompat.Warning warning(
    String feature,
    String message
  ) {
    return new ODNativeCompat.Warning(
      feature,
      message,
      ODNativeCompat.SOURCE_HTML,
      ODNativeCompat.SEVERITY_WARNING
    );
  }

  /** 1-based line and column of a source offset, from the line starts. */
  private class Lines {
    List<Integer> starts = new List<Integer>{ 0 };

    Lines(String source) {
      Integer i = source.indexOf('\n');
      while (i >= 0) {
        starts.add(i + 1);
        i = source.indexOf('\n', i + 1);
      }
    }

    List<Integer> at(Integer offset) {
      Integer lo = 0;
      Integer hi = starts.size() - 1;
      while (lo < hi) {
        Integer mid = (lo + hi + 1) / 2;
        if (starts[mid] <= offset) {
          lo = mid;
        } else {
          hi = mid - 1;
        }
      }
      return new List<Integer>{ lo + 1, offset - starts[lo] + 1 };
    }
  }
}
