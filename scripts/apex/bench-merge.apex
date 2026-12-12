// Merge engine benchmark: compile and merge a quote-style template against in-memory data
// (no SOQL), at 1, 50, 500 and 2,000 rows with 10 fields per row. Prints CPU ms and heap.
//
//   sf apex run --file scripts/apex/bench-merge.apex --target-org <alias>
//
// Each size runs in the same transaction, so later sizes reuse warmed-up describes and caches;
// the compile step runs once per size to measure it.

String body =
    '<h1>{{Name}}</h1><p>{{Account.Name}} | {{date CloseDate "d MMMM yyyy"}}</p>' +
    '<table>{{#each OpportunityLineItems}}<tr>' +
    '<td>{{@number}}</td><td>{{Name}}</td><td>{{ProductCode}}</td><td>{{Description}}</td>' +
    '<td>{{number Quantity 2}}</td><td>{{currency UnitPrice}}</td><td>{{currency TotalPrice}}</td>' +
    '<td>{{percent Discount}}</td><td>{{date ServiceDate "d MMM yyyy"}}</td><td>{{SortOrder}}</td><td>{{ListPrice}}</td>' +
    '</tr>{{else}}<tr><td>No lines</td></tr>{{/each}}</table>' +
    '<p>Total {{currency (sum OpportunityLineItems "TotalPrice")}} for {{count OpportunityLineItems}} lines</p>';

List<Integer> sizes = new List<Integer>{ 1, 50, 500, 2000 };
List<String> lines = new List<String>{ 'rows | compile ms | merge cpu ms | total cpu ms | wall ms | heap bytes | html chars' };
for (Integer size : sizes) {
    List<Object> rows = new List<Object>();
    for (Integer i = 0; i < size; i++) {
        rows.add(
            new Map<String, Object>{
                '@type' => 'OpportunityLineItem',
                'name' => 'Line ' + i,
                'productcode' => 'P-' + i,
                'description' => 'Item <' + i + '> & more',
                'quantity' => Decimal.valueOf(i + 1),
                'unitprice' => 9.99,
                'totalprice' => 9.99 * (i + 1),
                'discount' => 5.0,
                'servicedate' => Date.newInstance(2026, 1, 1).addDays(Math.mod(i, 28)),
                'sortorder' => i,
                'listprice' => 10.0
            }
        );
    }
    Map<String, Object> data = new Map<String, Object>{
        '@type' => 'Opportunity',
        'name' => 'Bench ' + size,
        'closedate' => Date.newInstance(2026, 12, 31),
        'account' => new Map<String, Object>{ '@type' => 'Account', 'name' => 'Bench Account' },
        'opportunitylineitems' => rows
    };
    Integer cpu0 = Limits.getCpuTime();
    Long wall0 = System.currentTimeMillis();
    ODTemplateCompiler.Template t = ODTemplateCompiler.compile(body);
    Integer compileCpu = Limits.getCpuTime() - cpu0;
    Integer cpu1 = Limits.getCpuTime();
    ODMergeEngine.Output o = ODMergeEngine.render(t, data, null, null);
    Integer mergeCpu = Limits.getCpuTime() - cpu1;
    Long wall = System.currentTimeMillis() - wall0;
    lines.add(
        size + ' | ' + compileCpu + ' | ' + mergeCpu + ' | ' + (compileCpu + mergeCpu) + ' | ' + wall + ' | ' +
        Limits.getHeapSize() + ' | ' + o.html.length()
    );
    rows = null;
    data = null;
    o = null;
}
for (String l : lines) {
    System.debug(LoggingLevel.ERROR, 'BENCH ' + l);
}
