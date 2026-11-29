'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{execFileSync}=require('node:child_process');
const {chromium,webkit}=require('playwright');
const paths=['src/dashboard/dashboard-main.js','docs/dashboard-main.min.js'];
const source=paths.map(p=>fs.readFileSync(p,'utf8'));
const cut=(s,a,b)=>{const i=s.indexOf(a),j=s.indexOf(b,i+1);assert.ok(i>=0&&j>i);return s.slice(i,j)};
test('UX period keeps original business date calculation and adds bilingual labels',()=>{
 for(const [i,p] of paths.entries()){
  const before=execFileSync('git',['show','9d1f33e3e202e18255cf06b368476cbbfc43da54:'+p],{encoding:'utf8'});
  assert.equal(cut(source[i],'function periodoRapido','function montarPeriodoRapido'),cut(before,'function periodoRapido','function montarPeriodoRapido'));
  for(const label of ['["All dates","Todas las fechas"]','["From date","Desde"]','["To date","Hasta"]'])assert.ok(source[i].includes(label));
 }
});
for(const [name,engine] of [['Chromium',chromium],['WebKit',webkit]])test('UX date controls hide only on inapplicable views, retain selection '+name,async()=>{
 const browser=await engine.launch();
 try{
  for(const [i,s] of source.entries()){
   const mount=cut(s,'function montarPeriodoRapido','function columnasParaTabulator');
   const prefix=cut(s,'function pintarTabla',i?'var filas=v.filas()':'    var filas = v.filas();')+'}';
   const page=await browser.newPage();
   try{
    await page.setContent('<style>'+fs.readFileSync('docs/dashboard-main.min.css','utf8')+'</style><div class="barra"><input id="buscar"></div>');
    const states=await page.evaluate(({mount,prefix})=>{
     const run=new Function('document', 'var $=id=>document.getElementById(id),vista="productos",VISTAS={};'+mount+prefix+'montarPeriodoRapido();return function(v,change){vista=v;if(change!==undefined)$("periodo-rapido").value=change;pintarTabla();return ["periodo-rapido","periodo-desde","periodo-hasta"].map(id=>({hidden:$(id).hidden,display:getComputedStyle($(id)).display,value:$(id).value}));}');
     const step=run(document);
     return [step("productos"),step("ventas","custom"),step("clientes"),step("ganancia"),step("ventas","today")];
    },{mount,prefix});
    assert.deepEqual(states.map(row=>row.map(x=>x.hidden)),[[true,true,true],[false,false,false],[true,true,true],[false,false,false],[false,true,true]]);
    for(const row of states)for(const el of row)if(el.hidden)assert.equal(el.display,'none');
    assert.equal(states[3][0].value,'custom');assert.equal(states[4][0].value,'today');
   }finally{await page.close()}
  }
 }finally{await browser.close()}
});
