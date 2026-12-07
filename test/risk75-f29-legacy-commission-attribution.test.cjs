'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const R=require('../docs/core/commission-history.js');
const a={id:'s',fecha:'2026-11-01',cantidad:1,precioUnit:35,comisionAsociado:10,asociadoNombre:'A',asistenteNombre:'B',reparto:[{monto:7},{monto:3}]};
const b={...a,reparto:a.reparto.slice().reverse()};
test('control: explicit legacy roles preserve share identity under replay',()=>{
 const v={...a,reparto:[{rol:'vendedor',monto:7},{rol:'asistente',monto:3}]};
 const w={...v,reparto:v.reparto.slice().reverse()};
 for(const sales of [[v,w],[w,v]]){
 const r=R.project({sales,group:'comisionista',associateDetails:true});
 assert.equal(r.totals.associateConflicts,0);
 assert.equal(r.groups.find(g=>g.id==='A').commission,7);
 assert.equal(r.groups.find(g=>g.id==='B').commission,3);
 }
});
test('legacy position-only shares cannot certify who receives 7 vs 3 after reordered replay',()=>{
 for(const sales of [[a,b],[b,a]]){
 const r=R.project({sales,group:'comisionista',associateDetails:true});
 assert.equal(r.totals.associateConflicts,1,'position-only attribution is ambiguous');
 assert.equal(r.totals.commission,10);assert.equal(r.totals.unknownCommission,0);
 assert.equal(r.groups.length,1);assert.equal(r.groups[0].id,'__f123_comisionista_por_verificar__');
 }
});
test('filtered legacy conflict must not certify full or arbitrary associate commission',()=>{
 for(const sales of [[a,b],[b,a]]){
 const r=R.project({sales,group:'comisionista',filtros:{comisionista:['A']},associateDetails:true});
 assert.equal(r.totals.unknownCommission,1,'filtered attribution must be unknown');
 }
});

test('1000 generated legacy splits: ambiguous unequal shares quarantined, explicit identities preserved',()=>{
 for(let i=0;i<1000;i++){
 const x=1+(i%99),y=101-x;
 for(const mode of ['position','role','id']){
 const reparto=[{monto:x},{monto:y}];
 if(mode==='role'){reparto[0].rol='vendedor';reparto[1].rol='asistente';}
 if(mode==='id'){reparto[0].promotoraId='A';reparto[1].promotoraId='B';}
 const v={...a,comisionAsociado:x+y,reparto},w={...v,reparto:reparto.slice().reverse()};
 for(const sales of [[v,w],[w,v]]){
 const r=R.project({sales,group:'comisionista',associateDetails:true});
 assert.equal(r.totals.commission,x+y);
 assert.equal(r.totals.associateConflicts,mode==='position'?1:0);
 if(mode!=='position'){
 assert.equal(r.groups.find(g=>g.id==='A').commission,x);
 assert.equal(r.groups.find(g=>g.id==='B').commission,y);
 }
 const q=R.project({sales,group:'total',filtros:{comisionista:['A']}});
 assert.equal(q.totals.unknownCommission,mode==='position'?1:0);
 if(mode!=='position')assert.equal(q.totals.commission,x);
 }
 }
 }
});
test('equal position-only amounts do not create a monetary attribution conflict',()=>{
 const v={...a,reparto:[{monto:5},{monto:5}]};
 const w={...v,reparto:v.reparto.slice().reverse()};
 assert.equal(R.project({sales:[v,w],group:'comisionista'}).totals.associateConflicts,0);
});

test('whitespace-only legacy names use actual fallback identity and cannot conceal conflicting attribution',()=>{
 const v={...a,reparto:[{nombre:' ',monto:7},{nombre:' ',monto:3}]},w={...v,reparto:v.reparto.slice().reverse()};
 for(const sales of [[v,w],[w,v]])for(const lang of ['en','es']){
 const r=R.project({sales,lang,group:'comisionista',associateDetails:true});
 assert.equal(r.totals.associateConflicts,1);
 assert.equal(r.totals.commission,10);
 assert.equal(r.groups[0].id,'__f123_comisionista_por_verificar__');
 }
});
