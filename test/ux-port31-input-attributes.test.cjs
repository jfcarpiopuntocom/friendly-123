'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{execFileSync}=require('node:child_process');
const {chromium,webkit}=require('playwright');
const base='9d1f33e3e202e18255cf06b368476cbbfc43da54',before=execFileSync('git',['show',base+':docs/index.html'],{encoding:'utf8'}),after=fs.readFileSync('docs/index.html','utf8');
const ids=["inputBuscarInventario","perchaComision","perchaCasa","perchaMeta","perchaMinimo","perchaContrib","inputEscaner","cliTelefono","gastoConcepto","gastoMonto","inputGastosMensuales"];
test('UX input attributes only, post-PIN scripts unchanged',()=>{
 const countMarkup="<span id=\"basketUnitCount\"></span>";
 assert.equal(after.split(countMarkup).length,2);
 assert.ok(after.includes('Fill a basket'+countMarkup+'</button>'));
 const a=before.split('\n'),b=after.replace(countMarkup,'').split('\n');
 assert.equal(a.length,b.length);
 const changed=a.flatMap((l,i)=>l!==b[i]?[l]:[]);
 const extra=["data-vista=\"hoy\"","data-vista=\"inventario\"","data-vista=\"escanear\"","data-vista=\"perchas\"","data-vista=\"clientes\"","data-vista=\"comisiones\"","data-vista=\"gastos\"","data-vista=\"etiquetas\"","data-vista=\"avanzado\"","id=\"btnAltaProducto\"","id=\"btnVaciarCarrito\"","id=\"btnSellarVenta\"","id=\"cerrarModal\"","id=\"cerrarModalFicha\""];
 assert.equal(changed.length,ids.length+4+extra.length);
 assert.equal(changed.filter(l=>l.includes('id="venderBuscarInput"')).length,1);
 assert.equal(changed.filter(l=>l.includes('width:100%;box-sizing:border-box;padding:10px 12px;border:2px solid var(--azul-medio,#2c4a68);border-radius:6px;font-size:15px;margin-bottom:8px;')).length,1);
 for(const marker of extra)assert.equal(changed.filter(l=>l.includes(marker)&&/<button\b/.test(l)).length,1,marker);
 assert.equal(changed.filter(l=>l.includes('data-i18n="sold.intro"')||l.includes('data-i18n="sold.step1"')).length,2);
 for(const id of ids)assert.equal(changed.filter(l=>l.includes('id="'+id+'"')).length,1,id);
});
for(const [name,engine] of [['Chromium',chromium],['WebKit',webkit]])test('UX input attributes preserve native validation '+name,async()=>{
 const browser=await engine.launch();
 try{
  const page=await browser.newPage({viewport:{width:390,height:844}});
  const snapshot=async html=>{
   const fields=ids.map(id=>html.split('\n').find(l=>l.includes('id="'+id+'"')).match(/<input\b[^>]+>/)[0]).join('');
   await page.setContent(fields);
   return page.evaluate(ids=>Object.fromEntries(ids.map(id=>{const e=document.getElementById(id);return [id,{type:e.type,min:e.min,max:e.max,step:e.step,required:e.required,disabled:e.disabled,inputMode:e.inputMode,font:getComputedStyle(e).fontSize,autocorrect:e.getAttribute('autocorrect')}]})),ids)
  };
  const old=await snapshot(before),next=await snapshot(after);
  for(const id of ids)for(const k of ['type','min','max','step','required','disabled'])assert.equal(next[id][k],old[id][k],id+' '+k);
  for(const id of ['perchaComision','perchaCasa','perchaMeta','perchaMinimo','perchaContrib','gastoMonto','inputGastosMensuales'])assert.equal(next[id].inputMode,'decimal');
  assert.equal(next.cliTelefono.inputMode,'tel');assert.equal(next.inputEscaner.autocorrect,'off');
  for(const id of ['inputBuscarInventario','gastoConcepto','gastoMonto'])assert.equal(next[id].font,'16px');
 }finally{await browser.close()}
});
