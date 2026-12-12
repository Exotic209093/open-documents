// Native renderer benchmark: query + merge + Blob.toPdf for the "[OD Demo] Quote N lines" Opportunities.
//
//   sf apex run --file scripts/bench/bench-native.apex --target-org <alias>
//   node scripts/bench/run-native.mjs --org <alias>      (one transaction per size, JSON output)
//
// Needs the demo data (scripts/seed/seed-demo-data.apex). Does not depend on any Open Documents
// class. It inlines a minimal merge (a tokenised template filled through SObject.get, the same
// approach the real engine takes). When ODMergeService exists, replace the "merge" block with
// ODMergeService.mergeDraft(...).html and keep the timing code around it.
//
// Output: one "OD_BENCH {json}" debug line per size with
//   lines, queryCpuMs, mergeCpuMs, renderCpuMs, totalCpuMs, wallMs (query/merge/render/total),
//   htmlBytes, pdfBytes, heapBytes (Limits.getHeapSize() with html and pdf still alive).
//
// A System.LimitException (CPU, heap) cannot be caught in Apex and aborts the whole transaction,
// so the biggest sizes may end the run before they print. run-native.mjs runs each size in its
// own transaction and records that as "limit exceeded".

final List<Integer> SIZES = new List<Integer>{ 1, 25, 200, 1000 };

// Same layout as samples/templates/opportunity-quote: table based, CSS 2.1 only.
// {{Path}} = escaped value, {{Path|m}} = money, {{Path|d}} = date, {{@n}} = row number.
final String PRE =
  '<html><head><style>' +
  '@page { size: A4; margin: 20mm 15mm; @bottom-center { content: "Page " counter(page) " of " counter(pages); font-size: 8pt; } }' +
  'body { font-family: Arial, Helvetica, sans-serif; font-size: 9pt; color: #181818; }' +
  'h1 { font-size: 18pt; margin: 0 0 4mm 0; }' +
  'table { width: 100%; border-collapse: collapse; }' +
  'th { text-align: left; border-bottom: 1px solid #444444; padding: 2mm 1mm; font-size: 8pt; }' +
  'td { padding: 1.5mm 1mm; border-bottom: 1px solid #dddddd; vertical-align: top; }' +
  'thead { display: table-header-group; } tr { page-break-inside: avoid; }' +
  '.num { text-align: right; } .total td { font-weight: bold; border-top: 2px solid #444444; }' +
  '</style></head><body>' +
  '<h1>Quote {{Name}}</h1>' +
  '<table><tr><td><b>Prepared for</b><br/>{{Account.Name}}<br/>{{Account.BillingStreet}}<br/>' +
  '{{Account.BillingCity}} {{Account.BillingPostalCode}}<br/>{{Account.BillingCountry}}</td>' +
  '<td><b>Valid until</b> {{CloseDate|d}}<br/><b>Prepared by</b> {{Owner.Name}}<br/>{{Owner.Email}}</td></tr></table>' +
  '<p>{{Description}}</p>' +
  '<table><thead><tr><th>#</th><th>Item</th><th>Description</th><th class="num">Qty</th>' +
  '<th class="num">Unit price</th><th class="num">Total</th></tr></thead><tbody>';
final String ROW =
  '<tr><td>{{@n}}</td><td>{{Product2.Name}}<br/><i>{{Product2.ProductCode}}</i></td><td>{{Description}}</td>' +
  '<td class="num">{{Quantity}}</td><td class="num">{{UnitPrice|m}}</td><td class="num">{{TotalPrice|m}}</td></tr>';
final String POST =
  '</tbody></table><table><tr class="total"><td class="num">Subtotal</td><td class="num" style="width:30mm">{{@subtotal|m}}</td></tr></table>' +
  '<p>Prices exclude tax. This quote is valid until the date shown above.</p></body></html>';

for (Integer size : SIZES) {
  String oppName = size == 1
    ? '[OD Demo] Quote 1 line'
    : '[OD Demo] Quote ' + size + ' lines';

  Integer cpu0 = Limits.getCpuTime();
  Long wall0 = System.currentTimeMillis();

  // ---- query (user mode, one SOQL with the line-item subquery) ----
  Opportunity opp = [
    SELECT
      Id,
      Name,
      Description,
      CloseDate,
      Account.Name,
      Account.BillingStreet,
      Account.BillingCity,
      Account.BillingPostalCode,
      Account.BillingCountry,
      Owner.Name,
      Owner.Email
    FROM Opportunity
    WHERE Name = :oppName
    WITH USER_MODE
    LIMIT 1
  ];
  // A subquery would return the lines inside the parent row, but direct assignment of more than 200
  // child rows throws, so the lines are a second query (what a query planner would also do).
  List<OpportunityLineItem> lines = [
    SELECT Product2.Name, Product2.ProductCode, Description, Quantity, UnitPrice, TotalPrice
    FROM OpportunityLineItem
    WHERE OpportunityId = :opp.Id
    WITH USER_MODE
    ORDER BY CreatedDate, Id
  ];
  Integer cpuQuery = Limits.getCpuTime();
  Long wallQuery = System.currentTimeMillis();

  // ---- merge (minimal engine: tokenise once, fill per record) ----
  List<String> segTemplates = new List<String>{ PRE, ROW, POST };
  Decimal subtotal = 0;
  for (OpportunityLineItem li : lines) {
    subtotal += li.TotalPrice == null ? 0 : li.TotalPrice;
  }
  List<String> out = new List<String>();
  for (Integer s = 0; s < 3; s++) {
    // Tokenise: even index = literal, odd index = tag.
    List<String> toks = segTemplates[s].split('\\{\\{');
    List<String> lits = new List<String>();
    List<String> tags = new List<String>();
    lits.add(toks[0]);
    tags.add(null);
    for (Integer t = 1; t < toks.size(); t++) {
      Integer close = toks[t].indexOf('}}');
      tags.add(toks[t].substring(0, close));
      lits.add(toks[t].substring(close + 2));
    }
    List<SObject> records = s == 1
      ? (List<SObject>) lines
      : new List<SObject>{ opp };
    for (Integer r = 0; r < records.size(); r++) {
      SObject rec = records[r];
      for (Integer k = 0; k < lits.size(); k++) {
        out.add(lits[k]);
        String tag = tags[k];
        if (tag == null) {
          continue;
        }
        String fmt = null;
        Integer bar = tag.indexOf('|');
        if (bar >= 0) {
          fmt = tag.substring(bar + 1);
          tag = tag.substring(0, bar);
        }
        Object v;
        if (tag == '@n') {
          v = r + 1;
        } else if (tag == '@subtotal') {
          v = subtotal;
        } else {
          SObject cur = rec;
          List<String> parts = tag.split('\\.');
          for (Integer p = 0; p < parts.size() - 1 && cur != null; p++) {
            cur = cur.getSObject(parts[p]);
          }
          v = cur == null ? null : cur.get(parts[parts.size() - 1]);
        }
        if (v == null) {
          continue;
        }
        if (fmt == 'm') {
          out.add(String.valueOf(((Decimal) v).setScale(2)));
        } else if (fmt == 'd') {
          out.add(((Date) v).format());
        } else {
          out.add(String.valueOf(v).escapeXml());
        }
      }
    }
  }
  String html = String.join(out, '');
  out = null;
  Integer cpuMerge = Limits.getCpuTime();
  Long wallMerge = System.currentTimeMillis();

  // ---- render (native) ----
  Blob pdf = Blob.toPdf(html);
  Integer cpuRender = Limits.getCpuTime();
  Long wallRender = System.currentTimeMillis();

  Map<String, Object> result = new Map<String, Object>{
    'lines' => lines.size(),
    'queryCpuMs' => cpuQuery - cpu0,
    'mergeCpuMs' => cpuMerge - cpuQuery,
    'renderCpuMs' => cpuRender - cpuMerge,
    'totalCpuMs' => cpuRender - cpu0,
    'queryWallMs' => wallQuery - wall0,
    'mergeWallMs' => wallMerge - wallQuery,
    'renderWallMs' => wallRender - wallMerge,
    'totalWallMs' => wallRender - wall0,
    'htmlBytes' => html.length(),
    'pdfBytes' => pdf.size(),
    'heapBytes' => Limits.getHeapSize(),
    'heapLimitBytes' => Limits.getLimitHeapSize(),
    'cpuLimitMs' => Limits.getLimitCpuTime()
  };
  System.debug(LoggingLevel.INFO, 'OD_BENCH ' + JSON.serialize(result));
  html = null;
  pdf = null;
}
