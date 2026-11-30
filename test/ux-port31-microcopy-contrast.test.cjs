const assert = require("node:assert/strict"), test = require("node:test"), fs = require("node:fs"), crypto = require("node:crypto");
const read = p => fs.readFileSync(p, "utf8");
test("UX A02: localized source and served microcopy, no retired theme instruction", () => {
 const i18n=read("docs/i18n.js"), min=read("docs/i18n.min.js");
 for(const expected of ['"brand.bilingual": "Truly bilingual"','"brand.bilingual": "Realmente bilingüe"','"sale.btnSaveCustomer": "Save customer"','"sale.btnSaveCustomer": "Guardar cliente"','"sync.mini.offline": "Sin conexión"']) assert.ok(i18n.includes(expected),expected);
 assert.ok(min.includes('"brand.bilingual":"Truly bilingual"'));
 assert.ok(min.includes('"sale.btnSaveCustomer":"Save customer"'));
 assert.ok(min.includes('"sale.btnSaveCustomer":"Guardar cliente"'));
 for(const p of ["docs/help-ui.js","docs/help-ui.min.js"]) assert.doesNotMatch(read(p),/sun\/moon|sol\/luna/i);
 assert.match(read("src/app/app-style-03.css"),/#eod-msg\{[^}]*color:#1E293B;font-weight:600/);
 assert.match(read("docs/app-style-03.min.css"),/#eod-msg\{[^}]*color:#1e293b;font-weight:600/);
 const mf=JSON.parse(read("docs/version-manifest.json"));
 for(const p of ["i18n.min.js","help-ui.min.js","app-style-03.min.css"])assert.equal(mf.files["./"+p],"sha256-"+crypto.createHash("sha256").update(read("docs/"+p).replace(/\r\n/g,"\n")).digest("hex"));
});
