'use strict';
const historic=require('./helpers/risk75-historical.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {browser}=require('./helpers/browser.cjs');
const old=historic.source("docs/mock-backend.js"),current=fs.readFileSync('docs/mock-backend.js','utf8');
const plain=x=>JSON.parse(JSON.stringify(x));
const tiers=[{hasta:50,comision:10},{hasta:100,comision:20},{hasta:200,comision:30}];
const people=[{id:'person',comisionBase:5,metaMensual:1000,escalasComision:tiers}];
function splitOf(source){
 const a=source.indexOf('  function _baseComisionValida('),z=source.indexOf('  /* B3 (corrida Hugo/Paco/Luis',a);
 assert.ok(a>=0&&z>a);
 return new Function('promotoras',source.slice(a,z)+';return calcularSplitVenta;')(people);
}
function appFor(source){
 const begin=source.indexOf('        const acumuladoPrevio =',source.indexOf('const _mesVenta = fechaLocalDe(_fechaVentaIso'));
 const end=source.indexOf(';',begin)+1;assert.ok(begin>0&&end>begin);
 const original=source.slice(begin,end);
 const instrumented=original.replace('ventasActivas()','(window.__historyReads++, ventasActivas())');
 assert.notEqual(instrumented,original);
 source=source.slice(0,begin)+instrumented+source.slice(end);
 const i=source.lastIndexOf('})();');assert.ok(i>0);
 source=source.slice(0,i)+'\n window.__historyReads=0;\n'+source.slice(i);
 const read=fs.readFileSync;
 fs.readFileSync=function(p,...args){return typeof p==='string'&&p.endsWith('mock-backend.js')?source:read.call(fs,p,...args)};
 try{const app=browser();assert.equal(app.__historyReads,0,'instrumented source loaded');return app}finally{fs.readFileSync=read}
}
async function sale(app,tiered){
 const shelf=await app.request('/api/ubicaciones','POST',{nombre:'Synthetic shelf',tipo:'socio',comisionSocio:40});
 const product=await app.request('/api/productos','POST',{nombre:'Synthetic sale',sku:'SYN-R12',barcode:'SYN-R12',precio:10,costo:2,stockInicial:5,ubicacionId:shelf.id});
 if(tiered)await app.request('/api/ubicaciones/'+shelf.id,'PUT',{metaMensual:1000,escalasComision:tiers,usarComisionPropia:true});
 app.__historyReads=0;
 const r=await app.request('/api/productos/'+product.id+'/venta','POST',{cantidad:1});
 const data=await app.request('/api/respaldo/exportar');
 const saved=data.ventas.find(v=>v.id===r.ventaId);
 assert.ok(saved);return {reads:app.__historyReads,split:plain(saved.split)};
}
test('H04/R12 RED old flat sale traverses monthly history; GREEN removes it but active tiers read once',async()=>{
 const prior=await sale(appFor(old),false);
 assert.equal(prior.reads,1);
 const flat=await sale(appFor(current),false);
 assert.equal(flat.reads,0);assert.deepEqual(flat.split,prior.split);
 const tier=await sale(appFor(current),true);
 assert.equal(tier.reads,1);assert.equal(tier.split.comisionPct,10);
});
test('H04/R12 5000 effective deals preserve entire split and only active tiers consume history',()=>{
 const a=splitOf(old),b=splitOf(current);let seed=939;const rnd=n=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return(seed>>>0)%n};
 for(let i=0;i<5000;i++){
 const u={id:'rack',tipo:rnd(4)?'socio':'propio',comisionSocio:rnd(101),metaMensual:rnd(2)?1000:0,escalasComision:rnd(2)?tiers:[],contribFija:rnd(100)/100,minimoGarantizado:rnd(100)/100,baseComision:rnd(2)?'margen':'bruto',promotoraId:rnd(2)?'person':null,usarComisionPropia:!!rnd(2)};
 const pp=rnd(3)?null:rnd(101),gross=rnd(100000)/100,prev=rnd(300000)/100,cost=rnd(10000)/100;let calls=0;
 assert.deepEqual(b(u,gross,()=>{calls++;return prev},cost,pp),a(u,gross,prev,cost,pp),'seed '+i);
 const active=u.tipo==='socio'&&pp===null&&((u.promotoraId&&!u.usarComisionPropia)||u.metaMensual&&u.escalasComision.length);
 assert.equal(calls,Number(!!active),'calls '+i);
 }
});
