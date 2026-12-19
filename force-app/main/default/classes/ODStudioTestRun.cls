/**
 * Template Studio test runs (docs/contracts.md, Template Studio test mode): merges a draft for one
 * record as the preview does, and reports what that cost against the governor limits and which
 * {{#if}}, {{#unless}} and {{#each}} branches the record took.
 *
 * Branches are found by merging a copy of the draft with a marker at the start of each branch body
 * (and an added {{else}} where a block has none). The copy is merged after the real merge, reusing
 * its query plan, and only while the transaction has room for it; its output is only counted, never
 * shown. Both merges run through ODMergeService.mergeDraft, so the data is read in user mode.
 */
public with sharing class ODStudioTestRun {
  /** Share of a limit (of the share ODBudget gives the data) at which a test warns. */
  public static final Decimal NEAR = 0.8;
  /** Longest branch label returned. */
  private static final Integer LABEL_MAX = 80;

  private static final String MARK_OPEN = String.fromCharArray(
    new List<Integer>{ 57344 }
  );
  private static final String MARK_CLOSE = String.fromCharArray(
    new List<Integer>{ 57345 }
  );
  private static final Pattern MARK = Pattern.compile(
    MARK_OPEN + '(\\d+)([tf])' + MARK_CLOSE
  );

  /** One block in the draft: `kind` is if, elseif, unless or each; `label` the tag's text. */
  public class Branch {
    @AuraEnabled
    public Integer id;
    @AuraEnabled
    public String kind;
    @AuraEnabled
    public String label;
    @AuraEnabled
    public Integer line;
    @AuraEnabled
    public Integer column;
    /** The {{else if}} that continues this block, whose paths make up this block's else path. */
    public Integer chainedBy;
  }

  /**
   * How often a record took a block's paths: `shown` the body (for a list, its rows), `other`
   * the else path (for a list, an empty list). Both 0: the record never reached the block.
   */
  public class Hit {
    @AuraEnabled
    public Integer id;
    @AuraEnabled
    public Integer shown = 0;
    @AuraEnabled
    public Integer other = 0;
  }

  /**
   * What the merge used in this synchronous transaction, the synchronous limits, the ODBudget
   * estimate for the plan, and `near`: the limits the merge came close to (queries, rows, heap, cpu).
   */
  public class Health {
    @AuraEnabled
    public Integer queries;
    @AuraEnabled
    public Integer queryLimit;
    @AuraEnabled
    public Integer rows;
    @AuraEnabled
    public Integer rowLimit;
    @AuraEnabled
    public Integer heapBytes;
    @AuraEnabled
    public Integer heapLimit;
    @AuraEnabled
    public Integer cpuMs;
    @AuraEnabled
    public Integer cpuLimit;
    @AuraEnabled
    public Integer queryMs;
    @AuraEnabled
    public Integer mergeMs;
    @AuraEnabled
    public String verdict;
    @AuraEnabled
    public Integer recordsPerTransaction;
    @AuraEnabled
    public List<String> notes = new List<String>();
    @AuraEnabled
    public List<String> near = new List<String>();
  }

  public class Result {
    /** The merge, as previewDraft returns it; null when it failed. */
    @AuraEnabled
    public ODMergeService.MergeResult output;
    /** Why the merge failed, or null. */
    @AuraEnabled
    public String error;
    @AuraEnabled
    public Health health;
    @AuraEnabled
    public List<Branch> branches = new List<Branch>();
    /** Per branch, in `branches` order; null when branches were not measured (see coverageNote). */
    @AuraEnabled
    public List<Hit> hits;
    @AuraEnabled
    public String coverageNote;
  }

  /** A draft with branch markers, and its branches. */
  public class Instrumented {
    public String source;
    public List<Branch> branches = new List<Branch>();
  }

  /**
   * Merges the draft for `recordId` (as ODTemplateController.previewDraft, reusing `plan` while it
   * covers the draft), then measures its branches. A failed merge is returned in `error`, not thrown.
   */
  public static Result run(
    String bodyHtml,
    String css,
    String rootObject,
    Id recordId,
    String plan
  ) {
    Result out = new Result();
    Instrumented inst = instrument(bodyHtml);
    out.branches = inst.branches;
    Integer q0 = Limits.getQueries();
    Integer r0 = Limits.getQueryRows();
    Integer h0 = Limits.getHeapSize();
    Integer c0 = Limits.getCpuTime();
    try {
      out.output = ODMergeService.mergeDraft(
        bodyHtml,
        css,
        rootObject,
        recordId,
        plan
      );
    } catch (Exception e) {
      out.error = e.getMessage();
    }
    out.health = health(q0, r0, h0, c0, out.output);
    if (out.output == null) {
      out.coverageNote = 'Branches were not measured, because the merge failed.';
    } else if (inst.branches.isEmpty()) {
      out.hits = new List<Hit>();
    } else if (!hasRoomForCopy(out.health)) {
      out.coverageNote = 'Branches were not measured: this record uses too much of the transaction to merge it twice.';
    } else {
      try {
        ODMergeService.MergeResult copy = ODMergeService.mergeDraft(
          inst.source,
          '',
          rootObject,
          recordId,
          out.output.plan
        );
        out.hits = count(copy.html, inst.branches);
      } catch (Exception e) {
        out.coverageNote = 'Branches were not measured: ' + e.getMessage();
      }
    }
    return out;
  }

  private static Health health(
    Integer q0,
    Integer r0,
    Integer h0,
    Integer c0,
    ODMergeService.MergeResult output
  ) {
    Health h = new Health();
    h.queries = Limits.getQueries() - q0;
    h.rows = Limits.getQueryRows() - r0;
    h.heapBytes = Math.max(0, Limits.getHeapSize() - h0);
    h.cpuMs = Limits.getCpuTime() - c0;
    h.queryLimit = Limits.getLimitQueries();
    h.rowLimit = Limits.getLimitQueryRows();
    h.heapLimit = Limits.getLimitHeapSize();
    h.cpuLimit = Limits.getLimitCpuTime();
    if (output != null) {
      h.queryMs = output.queryMs;
      h.mergeMs = output.mergeMs;
    }
    if (h.queries >= NEAR * (h.queryLimit - ODBudget.RESERVED_QUERIES)) {
      h.near.add('queries');
    }
    if (h.rows >= NEAR * ODBudget.ROWS_SHARE * h.rowLimit) {
      h.near.add('rows');
    }
    if (h.heapBytes >= NEAR * ODBudget.HEAP_SHARE * h.heapLimit) {
      h.near.add('heap');
    }
    if (h.cpuMs >= NEAR * ODBudget.CPU_SHARE * h.cpuLimit) {
      h.near.add('cpu');
    }
    if (output != null && String.isNotBlank(output.plan)) {
      try {
        ODBudget.Estimate e = ODBudget.estimate(
          (ODQueryPlanner.Plan) JSON.deserialize(
            output.plan,
            ODQueryPlanner.Plan.class
          ),
          1,
          false
        );
        h.verdict = e.verdict;
        h.recordsPerTransaction = e.recordsPerTransaction;
        h.notes = e.notes;
      } catch (Exception e) {
        // The estimate is extra information; the measured figures stand without it.
        h.verdict = null;
      }
    }
    return h;
  }

  /** True when a second merge of the same size fits what the guard allows the data. */
  private static Boolean hasRoomForCopy(Health h) {
    return Limits.getQueries() + h.queries + ODBudget.RESERVED_QUERIES <=
      h.queryLimit &&
      Limits.getQueryRows() + h.rows <= ODBudget.ROWS_SHARE * h.rowLimit &&
      Limits.getHeapSize() + 2 * h.heapBytes <=
      ODBudget.HEAP_CEILING * h.heapLimit &&
      Limits.getCpuTime() + 2 * h.cpuMs <= ODBudget.CPU_SHARE * h.cpuLimit;
  }

  /** Counts the markers in a merged copy; a chained {{else if}} makes up its block's else path. */
  @TestVisible
  private static List<Hit> count(String html, List<Branch> branches) {
    Map<Integer, Hit> byId = new Map<Integer, Hit>();
    List<Hit> hits = new List<Hit>();
    for (Branch b : branches) {
      Hit h = new Hit();
      h.id = b.id;
      byId.put(b.id, h);
      hits.add(h);
    }
    Matcher m = MARK.matcher(html == null ? '' : html);
    while (m.find()) {
      Hit h = byId.get(Integer.valueOf(m.group(1)));
      if (h == null) {
        continue;
      }
      if (m.group(2) == 't') {
        h.shown++;
      } else {
        h.other++;
      }
    }
    // An {{else if}} comes after its block, so walking back totals each chain from its end.
    for (Integer i = branches.size() - 1; i >= 0; i--) {
      Branch b = branches[i];
      if (b.chainedBy != null) {
        Hit next = byId.get(b.chainedBy);
        byId.get(b.id).other = next.shown + next.other;
      }
    }
    return hits;
  }

  /**
   * The draft with a marker after each block's opening tag and {{else}}, and an {{else}} with a
   * marker before the closing tag of a block that has none. Tags are read as ODTemplateCompiler
   * reads them; comments and {{{ }}} are copied unchanged. Lines and columns are 1-based.
   */
  public static Instrumented instrument(String body) {
    Instrumented out = new Instrumented();
    String src = body == null ? '' : body;
    List<String> parts = new List<String>();
    List<Frame> stack = new List<Frame>();
    Integer len = src.length();
    Integer pos = 0;
    Integer line = 1;
    Integer lineStart = 0;
    Integer counted = 0;
    while (pos < len) {
      Integer open = src.indexOf('{{', pos);
      if (open < 0) {
        parts.add(src.substring(pos));
        break;
      }
      parts.add(src.substring(pos, open));
      Integer endAt;
      if (src.mid(open, 5).startsWith('{{!--')) {
        Integer c = src.indexOf('--}}', open + 5);
        endAt = c < 0 ? -1 : c + 4;
      } else if (src.mid(open, 3) == '{{!') {
        Integer c = src.indexOf('}}', open + 3);
        endAt = c < 0 ? -1 : c + 2;
      } else if (src.mid(open, 3) == '{{{') {
        Integer c = src.indexOf('}}}', open + 3);
        endAt = c < 0 ? -1 : c + 3;
      } else {
        Integer c = src.indexOf('}}', open + 2);
        endAt = c < 0 ? -1 : c + 2;
        if (c >= 0) {
          // Line and column of the tag, counting only the text not counted yet.
          for (Integer i = src.indexOf('\n', counted); i >= 0 && i < open;) {
            line++;
            lineStart = i + 1;
            i = src.indexOf('\n', i + 1);
          }
          counted = open;
          String tagText = innerText(src.substring(open + 2, c));
          String tag = src.substring(open, endAt);
          String lower = tagText.toLowerCase();
          if (lower.startsWith('#')) {
            String name = firstWord(lower.substring(1));
            if (name == 'if' || name == 'unless' || name == 'each') {
              Branch b = branch(out, name, tagText, line, open - lineStart + 1);
              stack.add(new Frame(b.id, false));
              parts.add(tag + mark(b.id, 't'));
              pos = endAt;
              continue;
            }
          } else if (lower.startsWith('/')) {
            Integer top = stack.size() - 1;
            if (top >= 0 && !stack[top].hasElse) {
              parts.add('{{else}}' + mark(stack[top].id, 'f'));
            }
            while (!stack.isEmpty() && stack[stack.size() - 1].implicit) {
              stack.remove(stack.size() - 1);
            }
            if (!stack.isEmpty()) {
              stack.remove(stack.size() - 1);
            }
          } else if (
            (lower == 'else' || lower.startsWith('else ')) && !stack.isEmpty()
          ) {
            Frame f = stack[stack.size() - 1];
            f.hasElse = true;
            String rest = tagText.substring(4).trim();
            if (firstWord(rest.toLowerCase()) == 'if') {
              Branch b = branch(
                out,
                'elseif',
                tagText,
                line,
                open - lineStart + 1
              );
              out.branches[f.id].chainedBy = b.id;
              stack.add(new Frame(b.id, true));
              parts.add(tag + mark(b.id, 't'));
            } else {
              parts.add(tag + mark(f.id, 'f'));
            }
            pos = endAt;
            continue;
          }
        }
      }
      if (endAt < 0) {
        // Not closed: the compiler stops here too, so the rest is copied as it is.
        parts.add(src.substring(open));
        break;
      }
      parts.add(src.substring(open, endAt));
      pos = endAt;
    }
    out.source = String.join(parts, '');
    return out;
  }

  private class Frame {
    Integer id;
    Boolean implicit;
    Boolean hasElse = false;
    Frame(Integer id, Boolean implicit) {
      this.id = id;
      this.implicit = implicit;
    }
  }

  private static Branch branch(
    Instrumented out,
    String kind,
    String tagText,
    Integer line,
    Integer column
  ) {
    Branch b = new Branch();
    b.id = out.branches.size();
    b.kind = kind;
    b.label = tagText.abbreviate(LABEL_MAX);
    b.line = line;
    b.column = column;
    out.branches.add(b);
    return b;
  }

  /** The tag's text without braces, white space or ~, as the compiler reads it. */
  private static String innerText(String raw) {
    String t = raw.trim();
    if (t.startsWith('~')) {
      t = t.substring(1).trim();
    }
    if (t.endsWith('~')) {
      t = t.left(t.length() - 1).trim();
    }
    return t;
  }

  private static String firstWord(String s) {
    String t = s.trim();
    for (Integer i = 0; i < t.length(); i++) {
      Integer c = t.charAt(i);
      if (c == 32 || c == 9 || c == 10 || c == 13) {
        return t.left(i);
      }
    }
    return t;
  }

  private static String mark(Integer id, String path) {
    return MARK_OPEN + id + path + MARK_CLOSE;
  }
}
