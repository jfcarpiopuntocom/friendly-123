'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{test}=require('node:test'),{createRequire}=require('node:module');
const root=path.resolve(__dirname,'..');
const candidate=fs.readFileSync(path.join(root,'docs/mock-backend.js'),'utf8');
const {chromium,webkit}=createRequire(path.join(root,'package.json'))('playwright');
const {pathToFileURL}=require('node:url');
for(const [engineName,engine] of Object.entries({chromium,webkit}))test(engineName+' real app: fresh demo, same mobile/desktop projection',{timeout:120000},async()=>{
 const browser=await engine.launch();
 try{
  const states=[];
  for(const viewport of [{width:1280,height:900},{width:390,height:844}]){
   const page=await browser.newPage({viewport});
   await page.route(/^https?:/,r=>r.abort());
   await page.goto(pathToFileURL(path.join(root,'docs/index.html')).href,{waitUntil:'domcontentloaded'});
   await page.waitForFunction(()=>window.OCCommissionHistory&&window.OCAuth&&typeof resumenComisionesGlobalHtml==='function');
   const data=await page.evaluate(async()=>{
    OCAuth.rolActual=()=> 'dueno';
    const rows=await (await fetch('/api/ventas/todas')).json();
    const espressos=rows.filter(x=>x.sku==='BAR-ESP-022');
    const H=OCCommissionHistory;
    const ui=[];
    window._ocComOmitirFiltros=true;
    window._ocComFiltros={};window._ocComDesde="";window._ocComHasta="";
    for(const lang of ['en','es']){
     document.documentElement.lang=lang;window._ocComHistoryGroup='total';
     const mount=document.createElement('div');mount.innerHTML=resumenComisionesGlobalHtml(rows);
     const summary=mount.querySelector('details[data-comm-history-group] > summary');
     ui.push({lang,summary:summary?.textContent||'',espressoRaw:[...mount.querySelectorAll('[data-comm-raw-row]')].filter(n=>n.textContent.includes('BAR-ESP-022')).length,review:!!mount.querySelector('[data-comm-history-review]')});
    }
    return {espresso:espressos.map(x=>({id:x.id,zero:x.noCommission,commission:x.comisionAsociado})),totals:H.project({sales:rows,group:'total'}).totals,espressoReviews:H.project({sales:rows}).reviews.filter(x=>x.product==='Espresso'),ui};
   });
   assert.ok(data.espresso.length>0);
   {assert.equal(data.espressoReviews.length,0);assert.ok(data.espresso.every(x=>x.zero&&x.commission===0));}
   for(const result of data.ui){
    assert.ok(result.summary.length>0);
    {assert.doesNotMatch(result.summary,/Needs review|Por verificar/);assert.equal(result.espressoRaw,0);assert.equal(result.review,false);}
   }
   assert.equal(data.totals.unknownCommission,0);
   console.log(engineName,viewport.width,JSON.stringify({totals:data.totals,espresso:data.espresso.length,ui:data.ui}));
   states.push(data);await page.close();
  }
  assert.deepEqual(states[0],states[1]);
 }finally{await browser.close();}
});
test('exact seed helper: existing demo only, immutable and strict fingerprint',()=>{
 const i=candidate.indexOf('  const _demoZeroSeed ='),j=candidate.indexOf('  const gastosMensuales =',i);
 const seed={id:'vs-p22-0-0',productoId:'p22',ubicacionId:'bar',cantidad:1,precioUnit:2.5,clienteId:null,noCommission:true,split:null};
 let demo=true;const f=new Function('ventas','_esAparatoDemo',candidate.slice(i,j)+'\nreturn _demoZeroForReport;')([seed],()=>demo);
 const legacy={...seed,noCommission:false};const before=JSON.stringify(legacy);
 assert.equal(f(legacy),true);assert.equal(JSON.stringify(legacy),before);
 for(const ch of [{precioUnit:3},{cantidad:2},{productoId:'p23'},{ubicacionId:'other'},{id:'vs-not-seed'},{promotoraId:'a'},{split:{montoComisionSocio:1}},{devuelta:true},{direccionComision:'asociadoPaga'}])assert.equal(f({...legacy,...ch}),false);
 demo=false;assert.equal(f(legacy),false);
});

for(const [engineName,engine] of Object.entries({chromium,webkit}))test(engineName+' persisted synthetic demo: old seed rows remain unchanged, report recognizes zero',{timeout:120000},async()=>{
 const browser=await engine.launch();
 try{
  const url=pathToFileURL(path.join(root,'docs/index.html')).href;
  const first=await browser.newPage();await first.route(/^https?:/,r=>r.abort());await first.goto(url,{waitUntil:'domcontentloaded'});
  await first.waitForFunction(()=>window.__ocMockBackendReady&&window.OCAuth);
  const snapshot=await first.evaluate(async()=>{
   OCAuth.rolActual=()=> 'dueno';
   const state=await(await fetch('/api/respaldo/exportar')).json();
   const es=state.ventas.filter(v=>v.productoId==='p22');
   if(!es.length)throw Error('fixture missing espresso');
   for(const v of es){delete v.noCommission;v.fecha='2026-11-18T12:00:00.000Z';}
   state._rev=1000;delete state._abCommit;
   return state;
  });
  await first.close();
  const old=await browser.newPage();await old.route(/^https?:/,r=>r.abort());
  await old.addInitScript(state=>{
   localStorage.setItem('f123_estado_v4_A',JSON.stringify(state));
   localStorage.setItem('f123_estado_v4_ptr','A');
   localStorage.setItem('f123_demo_seed_v','375');
  },snapshot);
  await old.goto(url,{waitUntil:'domcontentloaded'});await old.waitForFunction(()=>window.__ocMockBackendReady&&window.OCAuth&&window.OCCommissionHistory);
  const result=await old.evaluate(async()=>{
   OCAuth.rolActual=()=> 'dueno';
   const before=await(await fetch('/api/respaldo/exportar')).json();
   const rows=await(await fetch('/api/ventas/todas')).json();
   const after=await(await fetch('/api/respaldo/exportar')).json();
   return {before:before.ventas.filter(v=>v.productoId==='p22'),after:after.ventas.filter(v=>v.productoId==='p22'),rows:rows.filter(v=>v.sku==='BAR-ESP-022'),reviews:OCCommissionHistory.project({sales:rows}).reviews.filter(v=>v.product==='Espresso')};
  });
  assert.deepEqual(result.before,snapshot.ventas.filter(v=>v.productoId==='p22'),'old persisted seed must really be loaded, not a fresh demo');
  assert.deepEqual(result.after,result.before,'report must not rewrite underlying sales');
  assert.equal(result.rows.length,result.before.length);
  assert.ok(result.rows.every(v=>v.noCommission===true&&v.comisionAsociado===0));
  assert.equal(result.reviews.length,0);
 }finally{await browser.close();}
});
