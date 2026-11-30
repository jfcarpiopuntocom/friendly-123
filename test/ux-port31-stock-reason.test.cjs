'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium,webkit}=require('playwright');
const sources=['src/app/app-inline-01.js','docs/app-inline-01.min.js'].map((p,i)=>{const s=fs.readFileSync(p,'utf8'),a=s.indexOf("function pedirMotivoAjuste(delta)"),b=s.indexOf(["// Log de movimientos recientes","async function cargarLogAjustes()"][i],a);assert.ok(a>=0&&b>a);return s.slice(a,b)});
for(const [name,engine] of [['Chromium',chromium],['WebKit',webkit]])test('UX stock adjustment reason: cancel, Enter, IME and overlapping opens '+name,async()=>{
 const browser=await engine.launch();
 try{
  for(const src of sources){
   const page=await browser.newPage();
   try{
    await page.setContent('<button id="outside">Outside</button>');
    await page.evaluate(src=>{window.ask=new Function('MOTIVOS_AJUSTE','t','escHtml',src+';return pedirMotivoAjuste')({mas:['Received'],menos:['Damaged']},x=>x,x=>x);window.results=[];window.fetch=()=>{throw Error('reason UI must never post')};window.openReason=n=>{const i=results.length;results.push('pending');ask(n).then(v=>results[i]=v)}},src);
    const modal=page.locator('#oc-motivo-modal'),other=modal.locator('[data-mot-otro]'),input=modal.locator('[data-mot-otrotxt]');
    const open=n=>page.evaluate(n=>window.openReason(n),n);
    const result=(i,v)=>page.waitForFunction(([i,v])=>window.results[i]===v,[i,v]);
    await open(1);await modal.waitFor({state:'visible'});await open(-1);await result(1,null);
    assert.equal(await modal.locator('[data-mot]').innerText(),'Received');
    await modal.locator('[data-mot]').click();await result(0,'Received');
    await open(-1);await page.keyboard.press('Escape');await result(2,null);await modal.waitFor({state:'hidden'});
    await open(-1);await other.click();await input.fill('   ');await input.press('Enter');assert.equal(await modal.isVisible(),true);
    await input.fill('Damaged box');await input.evaluate(e=>e.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true})));assert.equal(await modal.isVisible(),true);
    await input.press('Enter');await result(3,'Damaged box');await modal.waitFor({state:'hidden'});
    for(let i=4;i<9;i++){await open(1);await modal.locator('[data-mot-cancel]').click();await result(i,null)}
    assert.equal(await page.evaluate(()=>document.getElementById('oc-motivo-modal').onclick),null);
    await open(-1);await modal.locator('[data-mot]').click();await result(9,'Damaged');
    assert.deepEqual(await page.evaluate(()=>results),['Received',null,null,'Damaged box',null,null,null,null,null,'Damaged']);
   }finally{await page.close()}
  }
 }finally{await browser.close()}
});
