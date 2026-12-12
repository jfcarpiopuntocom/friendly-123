'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const fixtures=()=>[
 {id:'plan',tipo:'plan_pago_creado',ts:1,datos:{clienteId:'synthetic',montoTotal:100,montoCuota:33.33,numCuotas:3,primerVencimiento:new Date(2027,0,31).toISOString(),frecuencia:'mensual',diaAncla:31}},
 {id:'pay',tipo:'cartera_abono',ts:2,datos:{clienteId:'synthetic',monto:40,opId:'p'}},
 {id:'rev',tipo:'cartera_reverso_abono',ts:3,datos:{clienteId:'synthetic',abonoId:'pay',monto:40,opId:'r'}}
];
for(const file of ['docs/plan-pagos.js','docs/plan-pagos.min.js'])test(file+' exact residual, overdue/due today and reversal without canonical Cartera',async()=>{
 const window={};vm.runInNewContext(fs.readFileSync(file,'utf8'),{window});
 const data=fixtures(),before=JSON.stringify(data),status=(month,day,todos)=>window.AMG.PlanPagos.estadoDelPlan('synthetic',new Date(2027,month,day),{todos});
 const feb=await status(1,28,data.slice(0,2)),mar=await status(2,31,data.slice(0,2));
 assert.equal(feb.pendienteVencido,0);assert.equal(feb.pendienteHoy,26.66);assert.equal(feb.montoProximoVencimiento,33.34);
 assert.equal(mar.pendienteVencido,26.66);assert.equal(mar.pendienteHoy,33.34);assert.equal(mar.diferencia,-60);assert.equal(mar.montoProximoVencimiento,null);
 const unknown=await status(1,28,data);assert.equal(unknown.estado,'en_revision');assert.equal(unknown.abonadoDesdeElPlan,null);assert.equal(unknown.diferencia,null);assert.equal(unknown.pendienteHoy,undefined);
 window.AMG.Cartera={saldoDeCliente:async()=>({saldo:-100,movimientos:[{tipo:'abono',monto:40,fecha:2,revertido:true}]})};
 const verified=await status(1,28,data);assert.equal(verified.abonadoDesdeElPlan,0);assert.equal(verified.diferencia,-66.66);
 assert.equal(JSON.stringify(data),before);
});
for(const file of ['docs/plan-pagos.js','docs/plan-pagos.min.js'])test(file+' rejects a failed durable plan registration',async()=>{
 const window={};vm.runInNewContext(fs.readFileSync(file,'utf8'),{window});
 window.AMG.Hechos={registrar:async()=>({})};
 await assert.rejects(window.AMG.PlanPagos.crearPlan('synthetic',{montoTotal:1,numCuotas:1}),/plan.*guard/i);
 await assert.rejects(window.AMG.PlanPagos.anularPlan('synthetic','synthetic'),/plan.*guard/i);
 window.AMG.Hechos.registrar=async()=>null;
 await assert.rejects(window.AMG.PlanPagos.crearPlan('synthetic',{montoTotal:100,numCuotas:3,frecuencia:'mensual',primerVencimiento:new Date(2027,0,31)}),/plan.*guard/i);
 await assert.rejects(window.AMG.PlanPagos.anularPlan('synthetic','synthetic'),/plan.*guard/i);
});
for(const file of ['docs/plan-pagos.js','docs/plan-pagos.min.js'])test(file+' retries by credit reference and rejects a conflicting or existing plan',async()=>{
 const window={};vm.runInNewContext(fs.readFileSync(file,'utf8'),{window});const facts=['synthetic-credit','other'].map(opId=>({tipo:'cartera_cargo',id:opId,ts:1,datos:{clienteId:'client',monto:100,opId,motivo:''}}));let queue=Promise.resolve();
 window.AMG.Hechos={registrar(tipo,datos,opciones){const next=queue.then(()=>{const old=opciones?.repetido(facts);if(old)return old;const h={id:'plan',tipo,datos,ts:Date.now()};facts.push(h);return h;});queue=next.catch(()=>null);return opciones.propagarConflicto?next:queue;}};
 const data={montoTotal:100,numCuotas:4,frecuencia:'semanal',primerVencimiento:new Date('2027-01-01T00:00:00Z'),referenciaFiado:'synthetic-credit',soloSiSinPlan:true};
 const conflict={status:409};
 await assert.rejects(window.AMG.PlanPagos.crearPlan('client',{...data,referenciaFiado:'missing'}),conflict);
 await assert.rejects(window.AMG.PlanPagos.crearPlan('foreign',data),conflict);
 await assert.rejects(window.AMG.PlanPagos.crearPlan('client',{...data,montoTotal:99}),conflict);
 await Promise.all([window.AMG.PlanPagos.crearPlan('client',data),window.AMG.PlanPagos.crearPlan('client',data)]);assert.equal(facts.length,3);
 await assert.rejects(window.AMG.PlanPagos.crearPlan('client',{...data,numCuotas:5}),conflict);
 await assert.rejects(window.AMG.PlanPagos.crearPlan('client',{...data,referenciaFiado:'other'}),conflict);assert.equal(facts.length,3);
});
