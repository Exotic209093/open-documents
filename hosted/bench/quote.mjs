// A quote with running headers and footers and the given number of line items.
export function quote(rows) {
  const lines = Array.from(
    { length: rows },
    (_, index) =>
      `<tr><td>${index + 1}</td><td><strong>Product ${index + 1}</strong><br><small>SKU-${1000 + index}</small></td><td>2</td><td>£45.00</td><td>£90.00</td></tr>`
  ).join("");
  return {
    html: `<!doctype html><html><head><style>
      body { font-family: Outfit, sans-serif; font-size: 10pt; color: #181818 }
      .od-header, .od-footer { font-size: 8pt; color: #5c5c5c }
      .running { width: 100%; border-collapse: collapse }
      .right { text-align: right }
      .items { width: 100%; border-collapse: collapse }
      .items th { text-align: left; border-bottom: 2px solid #216880 }
      .items td, .items th { padding: 4px 6px }
      .items td { border-bottom: 1px solid #ddd }
      .items tr { page-break-inside: avoid }
      .total { text-align: right; font-weight: bold }
    </style></head><body>
      <div class="od-header"><table class="running"><tr><td>Open Documents</td><td class="right">Quote Q-001</td></tr></table></div>
      <div class="od-footer"><table class="running"><tr><td>Open Documents</td><td class="right">Page <span class="od-page"></span> of <span class="od-pages"></span></td></tr></table></div>
      <h1>Quote Q-001</h1><p>Prepared for Example Account</p>
      <table class="items"><thead><tr><th>#</th><th>Item</th><th>Quantity</th><th>Unit price</th><th>Amount</th></tr></thead>
      <tbody>${lines}</tbody></table><p class="total">Total £${(rows * 90).toFixed(2)}</p>
    </body></html>`,
    format: "pdf",
    pageSize: "A4",
    orientation: "Portrait",
    marginMm: 20,
    fileName: "Quote Q-001.pdf"
  };
}
