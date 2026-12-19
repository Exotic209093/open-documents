/**
 * Content blocks (docs/contracts.md, Content blocks): named, versioned pieces of template markup
 * that HTML templates include with {{> Name}}. A block is a Document_Template__c of type Block;
 * its content is the Body_Html__c of its published (active) version. expand() replaces each
 * include with the block's markup, following nested includes, and reports missing blocks,
 * duplicate names, invalid blocks, cycles and nesting that is too deep as template errors at the
 * position of the include in the source being checked. Blocks are read in user mode.
 */
public with sharing class ODContentBlocks {
  /** Document_Template__c.Template_Type__c of a content block. */
  public static final String TEMPLATE_TYPE_BLOCK = 'Block';
  /** Blocks may include blocks, at most this many levels deep. */
  public static final Integer MAX_DEPTH = 5;

  /** Lowercase include name => blocks with that name; loaded once per transaction. */
  private static final Map<String, List<Block>> BLOCKS = new Map<String, List<Block>>();

  private class Block {
    String name;
    Id versionId;
    String body;
    String stamp;
  }

  /** The result of expand(). */
  public class Expansion {
    /** The source with every {{> }} tag replaced by its block's markup (nothing on an error). */
    public String body;
    /** Problems, with the line and column of the include in the source. */
    public List<ODTemplateCompiler.TemplateError> errors = new List<ODTemplateCompiler.TemplateError>();
    /** Block name => published version Id used. */
    public Map<String, Id> versions = new Map<String, Id>();
    /** Version Ids and stamps of the blocks used, for compile cache keys. */
    public String key = '';
  }

  /**
   * Expands the {{> }} tags of `source`, compiled as `tpl`. `selfName` is the name of the block
   * being checked (so a block that includes itself is a cycle before it is published), or null.
   */
  public static Expansion expand(
    String source,
    ODTemplateCompiler.Template tpl,
    String selfName
  ) {
    Expansion out = new Expansion();
    out.body = source;
    if (tpl == null || tpl.includes.isEmpty()) {
      return out;
    }
    List<String> chain = new List<String>();
    if (String.isNotBlank(selfName)) {
      chain.add(selfName.trim().replaceAll('\\s', '_'));
    }
    preload(tpl);
    String src = source == null ? '' : source;
    out.body = expandInto(src, tpl, chain, out, src, null);
    return out;
  }

  /** True when the template type is Block. */
  public static Boolean isBlock(String templateType) {
    return TEMPLATE_TYPE_BLOCK.equalsIgnoreCase(templateType);
  }

  /**
   * Loads the blocks of every nesting level before expanding, one query per level, so an
   * expansion takes at most MAX_DEPTH + 1 queries however many blocks include other blocks.
   */
  private static void preload(ODTemplateCompiler.Template tpl) {
    Set<String> level = new Set<String>();
    for (ODTemplateCompiler.Include inc : tpl.includes) {
      level.add(inc.name.toLowerCase());
    }
    for (Integer depth = 0; depth <= MAX_DEPTH && !level.isEmpty(); depth++) {
      load(level);
      Set<String> next = new Set<String>();
      for (String n : level) {
        for (Block b : BLOCKS.get(n)) {
          for (ODTemplateCompiler.Include inc : compiled(b).includes) {
            String key = inc.name.toLowerCase();
            if (!BLOCKS.containsKey(key)) {
              next.add(key);
            }
          }
        }
      }
      level = next;
    }
  }

  private static ODTemplateCompiler.Template compiled(Block b) {
    return ODTemplateCompiler.compileCached(
      'blk' + b.versionId + b.stamp,
      b.body
    );
  }

  private static String expandInto(
    String source,
    ODTemplateCompiler.Template tpl,
    List<String> chain,
    Expansion out,
    String topSource,
    Integer topOffset
  ) {
    Set<String> names = new Set<String>();
    for (ODTemplateCompiler.Include inc : tpl.includes) {
      names.add(inc.name.toLowerCase());
    }
    load(names);
    List<String> parts = new List<String>();
    Integer pos = 0;
    for (ODTemplateCompiler.Include inc : tpl.includes) {
      parts.add(source.substring(pos, inc.offset));
      pos = inc.endOffset;
      Integer at = topOffset == null ? inc.offset : topOffset;
      String problem;
      Integer seen = indexOfIgnoreCase(chain, inc.name);
      List<Block> found = BLOCKS.get(inc.name.toLowerCase());
      if (seen >= 0) {
        List<String> cycle = new List<String>();
        for (Integer i = seen; i < chain.size(); i++) {
          cycle.add(chain[i]);
        }
        cycle.add(inc.name);
        problem =
          'Block "' +
          chain[seen] +
          '" includes itself: ' +
          String.join(cycle, ' > ') +
          '.';
      } else if (chain.size() >= MAX_DEPTH) {
        problem =
          'Blocks are nested more than ' +
          MAX_DEPTH +
          ' deep: ' +
          String.join(chain, ' > ') +
          ' > ' +
          inc.name +
          '.';
      } else if (found == null || found.isEmpty()) {
        problem = 'No published block is named "' + inc.name + '".';
      } else if (found.size() > 1) {
        problem =
          'More than one block is named "' +
          inc.name +
          '". Rename one of them.';
      } else {
        Block b = found[0];
        ODTemplateCompiler.Template bt = compiled(b);
        if (!bt.isValid()) {
          problem =
            'Block "' +
            inc.name +
            '" has template errors. ' +
            bt.errors[0].toString();
        } else {
          out.versions.put(b.name, b.versionId);
          out.key += b.versionId + b.stamp + ';';
          chain.add(inc.name);
          parts.add(expandInto(b.body, bt, chain, out, topSource, at));
          chain.remove(chain.size() - 1);
        }
      }
      if (problem != null) {
        out.errors.add(errorAt(problem, topSource, at));
      }
    }
    parts.add(source.substring(pos));
    return String.join(parts, '');
  }

  private static Integer indexOfIgnoreCase(List<String> values, String value) {
    for (Integer i = 0; i < values.size(); i++) {
      if (values[i].equalsIgnoreCase(value)) {
        return i;
      }
    }
    return -1;
  }

  /** Loads the published blocks for lowercase include names not loaded yet (user mode). */
  private static void load(Set<String> names) {
    List<String> missing = new List<String>();
    for (String n : names) {
      if (!BLOCKS.containsKey(n)) {
        missing.add(n);
        BLOCKS.put(n, new List<Block>());
      }
    }
    if (missing.isEmpty()) {
      return;
    }
    // Include names are letters, digits and _ (ODTemplateCompiler); _ is the LIKE wildcard for one
    // character, so the query finds names with spaces too and the match is checked below.
    Map<String, Object> binds = new Map<String, Object>{
      'blockType' => TEMPLATE_TYPE_BLOCK
    };
    List<String> likes = new List<String>();
    for (Integer i = 0; i < missing.size(); i++) {
      binds.put('n' + i, missing[i]);
      likes.add('Name LIKE :n' + i);
    }
    List<Document_Template__c> rows;
    try {
      rows = Database.queryWithBinds(
        'SELECT Id, Name, Active_Version__c, Active_Version__r.Body_Html__c,' +
          ' Active_Version__r.SystemModstamp FROM Document_Template__c' +
          ' WHERE Template_Type__c = :blockType AND Active_Version__c != NULL AND (' +
          String.join(likes, ' OR ') +
          ')',
        binds,
        AccessLevel.USER_MODE
      );
    } catch (QueryException e) {
      throw new ODException(
        'You don\'t have access to content blocks. Ask your admin for the Open Documents User permission set.'
      );
    }
    for (Document_Template__c t : rows) {
      String key = t.Name.trim().replaceAll('\\s', '_').toLowerCase();
      if (!BLOCKS.containsKey(key)) {
        continue;
      }
      Block b = new Block();
      b.name = t.Name;
      b.versionId = t.Active_Version__c;
      b.body = t.Active_Version__r.Body_Html__c == null
        ? ''
        : t.Active_Version__r.Body_Html__c;
      b.stamp = String.valueOf(t.Active_Version__r.SystemModstamp?.getTime());
      BLOCKS.get(key).add(b);
    }
  }

  private static ODTemplateCompiler.TemplateError errorAt(
    String message,
    String source,
    Integer offset
  ) {
    Integer off = Math.min(Math.max(offset, 0), source.length());
    String before = source.left(off);
    Integer line = before.countMatches('\n') + 1;
    Integer col = off - before.lastIndexOf('\n');
    return new ODTemplateCompiler.TemplateError(message, line, col);
  }

  @TestVisible
  private static void clearCache() {
    BLOCKS.clear();
  }
}
