'use strict';
const historic=require('./helpers/risk75-historical.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const b=fs.readFileSync('docs/mock-backend.js','utf8'),a=fs.readFileSync('src/app/app-inline-01.js','utf8'),c=fs.readFileSync('docs/cartera.js','utf8');
const old=historic.source("docs/cartera.js");
const from=b.indexOf('if (path === "/api/clientes/carteras"'),to=b.indexOf('const mCliCartera',from);
assert.ok(from>=0&&to>from);
const v0=b.indexOf('async function _vistaCarteraConVinculos'),v1=b.indexOf('function _rolLocal()',v0);
const makeRoute=new Function('window','_rolLocal','ventas','clientes','clonar','J','getRev',b.slice(v0,v1)+';return async function(path,opts,q){let _localRev=0,selloUltimo=0;'+b.slice(from,to)+'}');
test('H10 owner batch exact balances, one ledger read, one verification, staff forbidden',async()=>{
 let reads=0,verifies=0,role='dueno';const facts=Array.from({length:32},(_,i)=>({id:'h'+i,tipo:'cartera_cargo',ts:1,datos:{clienteId:'c'+i,monto:i+1}}));const clients=facts.map(f=>({id:f.datos.clienteId}));const sales=clients.map((x,i)=>({id:'v'+i,clienteId:x.id,precioUnit:10,cantidad:1,info:{formaPago:'fiado'}}));
 const w={AMG:{Hechos:{todos:async()=>{reads++;return facts},verificarCadenas:async()=>{verifies++;return {ok:true}}}},OCAuth:{rolActual:()=>role}};new Function('window',c)(w);
 const route=makeRoute(w,()=>role,sales,clients,x=>JSON.parse(JSON.stringify(x)),(data,status=200)=>({data,status}));
 const q=new URLSearchParams(clients.map(x=>['id',x.id]));
 const result=await route('/api/clientes/carteras',{},q);assert.equal(result.status,200);assert.equal(reads,1);assert.equal(verifies,1);
 assert.equal(result.data.resultados.length,32);
 const oldw={AMG:{Hechos:{todos:async()=>facts,verificarCadenas:async()=>({ok:true})}}};new Function('window',old)(oldw);
 for(const row of result.data.resultados){
  const info=await oldw.AMG.Cartera.saldoDeCliente(row.id,sales);
  assert.equal(row.info.saldo,info.saldo);
  assert.equal(row.info.historial[0].vinculables,1);
 }
 role='empleado';assert.equal((await route('/api/clientes/carteras',{},q)).status,403);assert.equal(reads,1);
 role='dueno';w.AMG.Hechos.todos=async()=>{role='empleado';return facts};
 assert.equal((await route('/api/clientes/carteras',{},q)).status,409);
});
test('H10 visible card batching is bounded, complete, and preserves employee route',async()=>{
 const i=a.indexOf('function pintarCarterasVisibles('),j=a.indexOf('async function pintarSaldoCartera(',i);assert.ok(i>=0&&j>i);
 let role='dueno',requests=0,plans=0;const paints=[];const window={OC_DEMO:true,OCAuth:{rolActual:()=>role},AMG:{PlanPagos:{estadosDePlanes:async ids=>{plans++;return ids.map(id=>({id}))}}}};
 const run=new Function('window','API','fetch','pintarSaldoCartera',a.slice(i,j)+';return pintarCarterasVisibles')(window,'/api',async url=>{requests++;const ids=new URL('https://test.invalid'+url).searchParams.getAll('id');assert.ok(ids.length<=32);return {ok:true,json:async()=>({resultados:ids.map(id=>({id,info:{saldo:1}}))})}},(...args)=>paints.push(args));
 const ids=Array.from({length:65},(_,i)=>({id:String(i)}));run(ids);assert.equal(requests,3);assert.equal(paints.length,65);
 for(const [id,balance,plan] of paints){assert.deepEqual(await balance,{saldo:1});assert.deepEqual(await plan,{id})}assert.equal(plans,3);
 role='empleado';paints.length=0;run(ids);assert.equal(requests,3);assert.equal(paints.length,65);assert.ok(paints.every(x=>x.length===1));
});
