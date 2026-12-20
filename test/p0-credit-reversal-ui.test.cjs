'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {createRequire}=require('node:module');
const root=path.resolve(__dirname,'..');
const docs=path.join(root,'docs');
const {chromium,webkit}=createRequire(path.join(root,'package.json'))('playwright');
const origin='https://demo-credit.synthetic.test';
const types={'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.json':'application/json','.webp':'image/webp','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2'};
for(const engine of [chromium,webkit]) test(engine.name()+' owner reversal: keyboard, stale session, double submit and lost ACK',async()=>{
  const browser=await engine.launch();
  try{
   const ctx=await browser.newContext({serviceWorkers:'block',viewport:{width:390,height:844}});
   await ctx.route('**/*',async route=>{
    const u=new URL(route.request().url());
    if(u.origin!==origin)return route.abort();
    const f=path.resolve(docs,'.'+decodeURIComponent(u.pathname==='/'?'/index.html':u.pathname));
    if(!f.startsWith(docs+path.sep)||!fs.existsSync(f)||!fs.statSync(f).isFile())return route.fulfill({status:404,body:'synthetic missing static asset'});
    return route.fulfill({status:200,contentType:types[path.extname(f)]||'application/octet-stream',path:f});
   });
  await ctx.addInitScript(() => {
    window.WebSocket = class {
      constructor() { this.readyState = 3; }
      send() {}
      close() {}
      addEventListener() {}
      removeEventListener() {}
    };
  });
   const page=await ctx.newPage();
   page.setDefaultTimeout(6000);
   page.on('pageerror',e=>console.log('DEMO pageerror:',String(e.message)));
   await page.goto(origin+'/index.html',{waitUntil:'load'});
   await page.waitForFunction(()=>window.OCAuth&&window.OCSecure&&window.OCBusinessReadModel);
   await page.evaluate(async()=>{
    window.OCAuth=Object.assign({},window.OCAuth,{rolActual:()=> 'dueno'});
    localStorage.setItem('f123_lang','es');
    localStorage.setItem('f123_owned',JSON.stringify({licenseCode:'F123-TEST-0000-0000-00000',instanceId:'synthetic-ux-01',nombreNegocio:'Prueba de caja'}));
    await window.OCSecure.guardarSecreto('789',['260'],'357','');
    document.getElementById('oc-gate').style.display='none';
    window.dispatchEvent(new CustomEvent('oc-login',{detail:{rol:'dueno',demo:false}}));
   });
   await page.waitForFunction(()=>window.__ocPostPinListo===true);
   await page.evaluate(()=>OCI18n.setLang('es'));

 await page.evaluate(async()=>{
  window.req=async(u,b)=>{const res=await fetch('/api/'+u,b?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)}:{});const data=await res.json();if(!res.ok)throw Error(u+' '+res.status);return data};
  window.cli=(await req('clientes',{nombre:'Ana Prueba'})).id;window.url='clientes/'+cli+'/';

  const el=document.createElement('div');el.id='cartera-'+cli;el.dataset.clienteNombre='Ana Prueba';document.body.prepend(el);
    await req(url+'fiar',{monto:100,opId:'customer-credit:synthetic-1000'});
    await req(url+'abonar',{monto:20,metodoPago:'tarjeta',opId:'customer-payment:synthetic-0001'});
    await pintarSaldoCartera(cli);
   });
   await page.addStyleTag({content:"#am-welcome,#oc-gate,#oc-splash{display:none!important} [id^=cartera-][data-cliente-nombre]{position:relative;z-index:1000;background:white}"});
   const history=page.locator('[id^="cartera-"][data-cliente-nombre="Ana Prueba"]').first();
   await history.locator('summary').first().click();
   const button=history.locator('[data-revertir-abono]');
   assert.equal(await button.count(),1);
   await page.evaluate(async()=>{OCAuth.rolActual=()=> 'empleado';await pintarSaldoCartera(cli);});
   assert.equal(await button.count(),0);
   await page.evaluate(async()=>{OCAuth.rolActual=()=> 'dueno';await pintarSaldoCartera(cli);});
   await history.locator('summary').first().click();
   await button.focus();await page.keyboard.press('Enter');
   const reason=page.locator('#pp-rev-motivo');
   const focused=()=>page.evaluate(()=>document.activeElement.id);
   assert.equal(await focused(),'pp-rev-motivo');
   await page.keyboard.press('Shift+Tab');assert.equal(await focused(),'pp-rev-cancel');
   await page.keyboard.press('Escape');
   assert.equal(await button.evaluate(b=>b===document.activeElement),true);
   await button.click();
   await page.click('#pp-rev-ok');
   assert.equal(await focused(),'pp-rev-motivo');
   assert.match(await page.innerText('#pp-rev-msg'),/motivo/i);
   await reason.fill('Error de caja');
   await page.evaluate(()=>window.OC_AUTH_SESSION_EPOCH=(window.OC_AUTH_SESSION_EPOCH||0)+1);
   await page.click('#pp-rev-ok');
   assert.equal(await page.evaluate(async()=>(await req(url+'cartera')).saldo),-80);
   await page.keyboard.press('Escape');
   await page.evaluate(()=>pintarSaldoCartera(cli));
   await history.locator('summary').first().click();
   await button.click();await reason.fill('Error de caja');
   await page.evaluate(()=>{
    const fetch0=window.fetch;window.posts=0;
    window.fetch=async(u,o)=>{
     if(!String(u).endsWith('/revertir-abono'))return fetch0(u,o);
     window.posts++;await fetch0(u,o);throw Error('lost ACK');
    };
    const b=document.querySelector('#pp-rev-ok');b.click();b.click();
   });
   await page.waitForFunction(()=>document.querySelector('#pp-aviso-recibo')?.textContent.includes('revertido'));
   assert.equal(await page.evaluate(()=>posts),1);
   assert.equal(await button.count(),0);
   assert.equal(await page.evaluate(async()=>(await req(url+'cartera')).saldo),-100);
   assert.equal(await page.evaluate(()=>document.activeElement.tagName),'SUMMARY');
   assert.match(await history.innerText(),/Error de caja/);
   assert.match(await history.innerText(),/Abono revertido · /);
   await page.evaluate(async()=>{OCAuth.rolActual=()=> 'empleado';await pintarSaldoCartera(cli);});
   assert.equal(await button.count(),0);
  }finally{await browser.close();}
});
