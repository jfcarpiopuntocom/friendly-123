'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{execFileSync}=require('node:child_process');
const {chromium,webkit}=require('playwright');
const {patches:csvPatches}=require('./helpers/ux-port31-csv-encoding.cjs');
function withoutCsv(s,i){for(const [a,b] of [...csvPatches[i]].reverse()){assert.equal(s.split(b).length,2,'one approved CSV hunk');s=s.replace(b,a)}return s}
const scanHunks=[
  [
    [
      "u propio panel\n  const codigo = document.getElementById(\"inputEscaner\").value.trim();\n  ",
      "u propio panel\n  const campo = document.getElementById(\"inputEscaner\");\n  const codigo = campo.value.trim();\n  const focoAlEscanear = document.activeElement;\n  "
    ],
    [
      "sonarBeepExito();\n}\n\n",
      "sonarBeepExito();\n  if (document.activeElement === focoAlEscanear && campo.value.trim() === codigo && !modalEscaneoAbierto()) {\n    campo.select();\n  }\n}\n\n"
    ],
    [
      "ara no robarle el foco.\n",
      "ara no robarle el foco.\nfunction modalEscaneoAbierto() {\n  if (document.querySelector(\"dialog[open], #modalFicha.activo\")) return true;\n  return [\"oc-ventainfo-overlay\", \"oc-nuevo-cli-modal\", \"oc-showcli-modal\", \"oc-cantidad-modal\", \"oc-motivo-modal\"].some(id => {\n    const modal = document.getElementById(id);\n    return modal && modal.style.display && modal.style.display !== \"none\";\n  });\n}\n"
    ],
    [
      "\") && !otroInputEnfocado) {\n      document.getEl",
      "\") && !otroInputEnfocado && !modalEscaneoAbierto()) {\n      document.getEl"
    ]
  ],
  [
    [
      "\"fichaResultado\";const codigo=document.getElementById(\"inputEscaner\").value.trim(),",
      "\"fichaResultado\";const campo=document.getElementById(\"inputEscaner\"),codigo=campo.value.trim(),focoAlEscanear=document.activeElement,"
    ],
    [
      "sonarBeepExito()}",
      "sonarBeepExito(),document.activeElement===focoAlEscanear&&campo.value.trim()===codigo&&!modalEscaneoAbierto()&&campo.select()}"
    ],
    [
      "urrentTime+.12)}catch{}}",
      "urrentTime+.12)}catch{}}function modalEscaneoAbierto(){return document.querySelector(\"dialog[open], #modalFicha.activo\")?!0:[\"oc-ventainfo-overlay\",\"oc-nuevo-cli-modal\",\"oc-showcli-modal\",\"oc-cantidad-modal\",\"oc-motivo-modal\"].some(id=>{const modal=document.getElementById(id);return modal&&modal.style.display&&modal.style.display!==\"none\"})}"
    ],
    [
      "\")&&!otroInputEnfocado&&document.getElementById(",
      "\")&&!otroInputEnfocado&&!modalEscaneoAbierto()&&document.getElementById("
    ]
  ]
];
function withoutScan(source,i){for(const [oldHunk,newHunk] of scanHunks[i]){assert.equal(source.split(newHunk).length,2,'one approved scanner hunk');source=source.replace(newHunk,oldHunk)}return source}
const {createHash}=require('node:crypto');
const starSections=[
  [
    "ntById(\"estrellaHoy\");\n    if (cont) {\n      con",
    "\n    }\n  } catch (_) { /* sin estrellas: el bloq",
    "8703d00be82818c9a589056a682ee77ca0260d740ad662e44b8d7bbbfb8ae766",
    "ntById(\"estrellaHoy\");\n    if (cont) {\n      cont.innerHTML = estrellas.length ? `\n        <h3 class=\"seccion\">${t(\"hoy.boostHeading\")}</h3>\n        <ul class=\"lista-alertas\">${estrellas.map(p =>\n          `<li class=\"amarillo\" style=\"background:#FFFFFF;color:#0F1923;border:2px solid var(--sim-amarillo);\"><span style=\"margin-right:8px;\">⭐</span>${escHtml(p.nombre)} · ${p.stockActual} ${t(\"hoy.inStock\")} · ${fmtMoney(p.precio)}</li>`\n        ).join(\"\")}</ul>` : \"\";"
  ],
  [
    "0)),cont=document.getElementById(\"estrellaHoy\");",
    "}catch{}const mood=document.getElementById(\"mood",
    "56d4c7b91a820eb2b31d964284035a223ad5b54cd6908ccc4eb670f188bbc188",
    "0)),cont=document.getElementById(\"estrellaHoy\");cont&&(cont.innerHTML=estrellas.length?`\n        <h3 class=\"seccion\">${t(\"hoy.boostHeading\")}</h3>\n        <ul class=\"lista-alertas\">${estrellas.map(p=>`<li class=\"amarillo\" style=\"background:#FFFFFF;color:#0F1923;border:2px solid var(--sim-amarillo);\"><span style=\"margin-right:8px;\">\\u2B50</span>${escHtml(p.nombre)} \\xB7 ${p.stockActual} ${t(\"hoy.inStock\")} \\xB7 ${fmtMoney(p.precio)}</li>`).join(\"\")}</ul>`:\"\")"
  ]
];
function withoutStar(source,i){
 const [start,end,digest,original]=starSections[i];
 assert.equal(source.split(start).length,2,'one approved Star block');
 const left=source.indexOf(start),right=source.indexOf(end,left);
 assert.ok(right>left);
 assert.equal(createHash('sha256').update(source.slice(left,right)).digest('hex'),digest);
 return source.slice(0,left)+original+source.slice(right);
}
const buyerHunks=[
  [
    [
      "Producto === \"ticket\"));\n    });\n  }\n  monta",
      "Producto === \"ticket\"), document.getElementById(\"ventaCliente\")?.value);\n    });\n  }\n  monta"
    ],
    [
      "VentaInfo(id, esTicket){\n  let p, clientes =",
      "VentaInfo(id, esTicket, clienteElegido = \"\"){\n  let p, clientes ="
    ],
    [
      "e\", avisarCredito);\n  avisarCredito();\n  /* v361: impuesto d",
      "e\", avisarCredito);\n  if (clienteElegido && Array.from(selCli.options).some(o => o.value === clienteElegido)) {\n    selCli.value = clienteElegido;\n    selCli.dispatchEvent(new Event(\"change\", { bubbles: true }));\n  } else {\n    avisarCredito();\n  }\n  /* v361: impuesto d"
    ]
  ],
  [
    [
      "poProducto===\"ticket\"))})),montarBuscadorVen",
      "poProducto===\"ticket\"),document.getElementById(\"ventaCliente\")?.value)})),montarBuscadorVen"
    ],
    [
      "lVentaInfo(id,esTicket){let p,clientes=[];tr",
      "lVentaInfo(id,esTicket,clienteElegido=\"\"){let p,clientes=[];tr"
    ],
    [
      "hange\",avisarCredito),avisarCredito();let _v",
      "hange\",avisarCredito),clienteElegido&&Array.from(selCli.options).some(o=>o.value===clienteElegido)?(selCli.value=clienteElegido,selCli.dispatchEvent(new Event(\"change\",{bubbles:!0}))):avisarCredito();let _v"
    ]
  ]
];
function withoutBuyer(source,i){for(const [oldHunk,newHunk] of buyerHunks[i]){assert.equal(source.split(newHunk).length,2,'one approved Sold buyer hunk');source=source.replace(newHunk,oldHunk)}return source}
const base='9d1f33e3e202e18255cf06b368476cbbfc43da54';
test('UX: JFC vetoes preserve undo and accounting',()=>{
 const read=p=>fs.readFileSync(p,'utf8'),old=p=>execFileSync('git',['show',base+':'+p],{encoding:'utf8'});
 // Keep the exact historical review and pin the current accounting unlock handler.
 for(const [p,from,to] of [["docs/avanzado-extra.js","          <span style=\"color:var(--ink-soft);\">${fmtVentas(f.ventasBrutas)} sold · ${f.cumplimientoMeta ?? 0}% of target</span>","          <span style=\"color:var(--ink-soft);\">${fmtVentas(f.ventasBrutas)} sold · ${f.cumplimientoMeta == null ? ((window.OCI18n && window.OCI18n.getLang && window.OCI18n.getLang() === \"es\") ? \"Sin meta\" : \"No target set\") : f.cumplimientoMeta + \"% of target\"}</span>"],["docs/avanzado-extra.min.js","          <span style=\"color:var(--ink-soft);\">${fmtVentas(f.ventasBrutas)} sold \\xB7 ${f.cumplimientoMeta??0}% of target</span>","          <span style=\"color:var(--ink-soft);\">${fmtVentas(f.ventasBrutas)} sold \\xB7 ${f.cumplimientoMeta==null?window.OCI18n&&window.OCI18n.getLang&&window.OCI18n.getLang()===\"es\"?\"Sin meta\":\"No target set\":f.cumplimientoMeta+\"% of target\"}</span>"]]){
  const current=execFileSync('git',['show','69969b9b3d7e79c1e5b7525c8915612abc1f8e81:'+p],{encoding:'utf8'});
  const unlock=s=>{const a=s.indexOf('$("oc-acct-open").addEventListener'),b=s.indexOf('});',a);assert.ok(a>=0&&b>a);return s.slice(a,b+3);};
  assert.equal(unlock(read(p)),unlock(current),'Accounting unlock remains byte-exact');
  assert.equal(read(p).split('id="oc-acct-open"').length,2,'Only the existing accounting control is rendered');
  assert.doesNotMatch(read(p),/Lock accounting|oc-acct-relock/i);
  assert.equal(current.split(to).length,2,'one approved target-label hunk');const i=p.endsWith('.min.js')?1:0,[fromInit,toInit]=[["else initSeguro();","else Promise.resolve().then(initSeguro);"],["document.addEventListener(\"DOMContentLoaded\",initSeguro):initSeguro();","document.addEventListener(\"DOMContentLoaded\",initSeguro):Promise.resolve().then(initSeguro);"]][i];assert.equal(current.split(toInit).length,2,'one post-PIN initialization hunk');assert.equal(withoutCsv(current,i).replace(to,from).replace(toInit,fromInit),old(p),p);
 }
 // Allow only the approved search, navigation, adjustment modal and basket count hunks.
 const stripSearch=(s,end)=>{const i=s.indexOf('function montarBuscadorVender(productos)'),j=s.indexOf(end,i+1);assert.ok(i>=0&&j>i);return s.slice(0,i)+s.slice(j)};
 for(const [p,end] of [['src/app/app-inline-01.js','// Gestor de categorías (JFC 2026-09-01)'],['docs/app-inline-01.min.js','async function ocMontarTraslado(']]){
  const approvedNav=p.startsWith('src/')?["document.querySelectorAll(\"nav button\").forEach(b => b.classList.remove(\"activo\"));\n    btn.classList.add(\"activo\");","document.querySelectorAll(\"nav button\").forEach(b => { b.classList.remove(\"activo\"); b.removeAttribute(\"aria-current\"); });\n    btn.classList.add(\"activo\");\n    btn.setAttribute(\"aria-current\", \"page\");"]:["document.querySelectorAll(\"nav button\").forEach(b=>b.classList.remove(\"activo\")),btn.classList.add(\"activo\"),","document.querySelectorAll(\"nav button\").forEach(b=>{b.classList.remove(\"activo\"),b.removeAttribute(\"aria-current\")}),btn.classList.add(\"activo\"),btn.setAttribute(\"aria-current\",\"page\"),"];
  const count=p.startsWith('src/')?"count = document.getElementById(\"basketUnitCount\");\n  if (count) {\n    const units = _carritoVenta.reduce((total, line) => total + line.cantidad, 0);\n    count.textContent = units ? ` (${units})` : \"\";\n  }\n  const ":"count=document.getElementById(\"basketUnitCount\");if(count){const units=_carritoVenta.reduce((total,line)=>total+line.cantidad,0);count.textContent=units?` (${units})`:\"\"}const ";
  const prior=execFileSync('git',['show','69969b9b3d7e79c1e5b7525c8915612abc1f8e81:'+p],{encoding:'utf8'});
  // Keep the historical whole-file review and check the protected Undo code against the current candidate.
  const undo=s=>{const a=s.indexOf('function mostrarToastAnular('),b=s.indexOf('async function ajustar(',a);assert.ok(a>=0&&b>a);return s.slice(a,b);};
  assert.equal(undo(read(p)),undo(prior),'Undo behavior remains byte-exact');
  const source=prior;assert.equal(source.split(count).length,2,'one approved basket count hunk');
  const current=stripSearch(withoutStar(withoutScan(withoutBuyer(source.replace(count,''),p.startsWith('src/')?0:1),p.startsWith('src/')?0:1),p.startsWith('src/')?0:1),end);
  assert.equal(current.split(approvedNav[1]).length,2,'one approved nav hunk');
  const stripReason=s=>{const i=s.indexOf("function pedirMotivoAjuste(delta)"),j=s.indexOf(p.startsWith('src/')?"// Log de movimientos recientes":"async function cargarLogAjustes()",i);assert.ok(i>=0&&j>i);return s.slice(0,i)+s.slice(j)};
  assert.equal(stripReason(current.replace(approvedNav[1],approvedNav[0])),stripReason(stripSearch(old(p),end)),p);
 }
 for(const k of ['sold.step3']){
  const lines=s=>s.split('\n').filter(l=>l.includes('"'+k+'"'));
  assert.deepEqual(lines(read('docs/i18n.js')),lines(old('docs/i18n.js')));
 }
});
for(const [name,engine] of [['Chromium',chromium],['WebKit',webkit]])test('UX: native dashboard touch CSS '+name,async()=>{
 const browser=await engine.launch();
 try{
  for(const width of [320,390,1280]){
   const page=await browser.newPage({viewport:{width,height:640}});
   try{
    await page.setContent('<style>'+fs.readFileSync('docs/dashboard-main.min.css','utf8')+'</style><div class="top"><div class="tools"><button>Refresh</button></div></div><div class="cm-bar"><select><option>All dates</option></select><button class="cm-key">Period</button></div><div class="cm-actions"><button>Copy</button></div><div id="pol"><div class="card">Details</div></div>');
    const m=await page.evaluate(()=>{const s=q=>getComputedStyle(document.querySelector(q));return {font:s('.cm-bar select').fontSize,heights:['.top .tools button','.cm-bar select','.cm-key','.cm-actions button'].map(q=>s(q).minHeight),touch:s('.top .tools button').touchAction,overscroll:s('#pol .card').overscrollBehaviorY,support:CSS.supports('overscroll-behavior','contain')}});
    assert.equal(m.font,'16px');assert.deepEqual(m.heights,['44px','44px','44px','44px']);assert.equal(m.touch,'manipulation');if(m.support)assert.equal(m.overscroll,'contain');
   }finally{await page.close()}
  }
 }finally{await browser.close()}
});
