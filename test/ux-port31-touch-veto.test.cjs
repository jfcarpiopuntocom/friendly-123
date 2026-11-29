'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{execFileSync}=require('node:child_process');
const {chromium,webkit}=require('playwright');
const base='9d1f33e3e202e18255cf06b368476cbbfc43da54';
test('UX: JFC vetoes preserve undo and accounting',()=>{
 const read=p=>fs.readFileSync(p,'utf8'),old=p=>execFileSync('git',['show',base+':'+p],{encoding:'utf8'});
 for(const p of ['src/app/app-inline-01.js','docs/avanzado-extra.js'])assert.equal(read(p),old(p),p);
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
