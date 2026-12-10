'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{chromium,webkit}=require('playwright');
const src=fs.readFileSync('docs/plan-pagos-ui.js','utf8'),start=src.indexOf('  function adornar('),end=src.indexOf('  var original = global.pintarSaldoCartera;',start);
assert.ok(start>=0&&end>start);
const render='(function(global){\n'+src.slice(start,end)+'\nwindow.adornar=adornar;\n})(window);';
for(const [name,engine,locale] of [['Chromium',chromium,'es-EC'],['WebKit',webkit,'en-US']])test(name+' customer card: exact last installment, overdue/today, alerts off',async()=>{
 const browser=await engine.launch({headless:true});try{
  const page=await browser.newPage();await page.route('**/*',r=>r.abort());await page.setContent('<div id="cartera-synthetic"></div>');
  await page.addScriptTag({path:'docs/plan-pagos.min.js'});await page.addScriptTag({content:render});
  await page.evaluate(locale=>{
   let alerts=true;window.OCI18n={locale:()=>locale};window.AMG.Cartera={alertaActiva:()=>alerts};
   window.COLORES={atrasado:{bg:'#000',txt:'behind',txtEs:'atrasado'},al_dia:{bg:'#000',txt:'current',txtEs:'al día'},en_revision:{bg:'#000',txt:'verify',txtEs:'verificar'}};
   window.esDueno=()=>false;window.fmt=n=>'$'+n.toFixed(2);
   const todos=[{id:'plan',tipo:'plan_pago_creado',ts:1,datos:{clienteId:'synthetic',montoTotal:100,montoCuota:33.33,numCuotas:3,primerVencimiento:new Date(2027,0,31).toISOString(),frecuencia:'mensual',diaAncla:31}},{id:'pay',tipo:'cartera_abono',ts:2,datos:{clienteId:'synthetic',monto:40}}];
   window.paintPlan=async(month,day,enabled)=>{alerts=enabled;document.getElementById('cartera-synthetic').replaceChildren();const state=await AMG.PlanPagos.estadoDelPlan('synthetic',new Date(2027,month,day),{todos});adornar('synthetic',state);await Promise.resolve();};
  },locale);
  await page.evaluate(()=>paintPlan(2,31,true));const detail=page.locator('#cartera-synthetic .pp-prox');await detail.waitFor();assert.equal(await detail.innerText(),locale.startsWith('es')?'Vencido: $26.66 · Vence hoy: $33.34':'Overdue: $26.66 · Due today: $33.34');
  await page.evaluate(()=>paintPlan(2,31,false));assert.equal(await detail.count(),0);
  await page.evaluate(()=>paintPlan(1,28,true));await page.getByText(locale.startsWith('es')?'Próximo pago: $33.34':'Next payment: $33.34',{exact:false}).waitFor();
 }finally{await browser.close();}
});
