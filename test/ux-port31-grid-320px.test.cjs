// Port UX #6 (workshop #29): isolated native layout regression, not a full app smoke.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { chromium, webkit } = require("playwright");
const docs = path.join(__dirname, "..", "docs");
const css = fs.readFileSync(path.join(docs, "ui2.css"), "utf8");
test("UX port #6: exact CSS contract and manifest digest", () => {
  assert.equal((css.match(/minmax\(min\(300px,100%\),1fr\)/g) || []).length, 2);
  assert.match(css, /#gridInventario \.caja\{display:flow-root;/);
  const manifest = JSON.parse(fs.readFileSync(path.join(docs, "version-manifest.json"), "utf8"));
  assert.equal(manifest.files["./ui2.css"], "sha256-" + crypto.createHash("sha256").update(css).digest("hex"));
});
for (const [name, engine] of [["Chromium", chromium], ["WebKit", webkit]]) {
  test("UX port #6: narrow native grid containment " + name, async () => {
    const browser = await engine.launch();
    try {
      for (const width of [320, 390]) {
        const page = await browser.newPage({ viewport: { width, height: 640 } });
        try {
          await page.setContent('<html class="ui2"><head><style>body{margin:0;padding:16px} .grid-cajas,#gridVender{display:grid} .caja,button{box-sizing:border-box;min-width:0}</style><style>' + css + '</style></head><body><div id="gridInventario" class="grid-cajas"><div class="caja">Inventory</div></div><div id="gridVender"><button>Sold</button></div></body></html>');
          const metrics = await page.evaluate(() => {
            const inv = document.querySelector("#gridInventario"), sold = document.querySelector("#gridVender");
            return {inv:inv.firstElementChild.getBoundingClientRect().width-inv.clientWidth,sold:sold.firstElementChild.getBoundingClientRect().width-sold.clientWidth,display:getComputedStyle(inv.firstElementChild).display,overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth};
          });
          assert.ok(metrics.inv <= 1 && metrics.sold <= 1 && metrics.overflow <= 1, JSON.stringify({width,...metrics}));
          assert.equal(metrics.display, "flow-root");
        } finally { await page.close(); }
      }
    } finally { await browser.close(); }
  });
}
