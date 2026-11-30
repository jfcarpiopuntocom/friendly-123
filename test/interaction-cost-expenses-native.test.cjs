'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const {startServer}=require('./helpers/e2e-app.cjs');

for(const [name,engine] of [['Chromium',chromium],['WebKit',webkit]]){
  test('Expenses renders the newest complete cash report and local category selection ('+name+')',async()=>{
    const {srv,base}=await startServer();
    let browser;
    try{
      browser=await engine.launch({headless:true});
      const context=await browser.newContext({viewport:{width:320,height:610},serviceWorkers:'block'});
      await context.route(url=>!url.href.startsWith(base)&&!url.href.startsWith('data:')&&!url.href.startsWith('blob:'),route=>route.abort());
      await context.addInitScript(()=>{
        localStorage.setItem('f123_owned',JSON.stringify({licenseCode:'F123-SYNTHETIC-AUDIT-ONLY'}));
        window.WebSocket=class{constructor(){throw new Error('Synthetic context has no network');}};
      });
      const page=await context.newPage();
      page.setDefaultTimeout(4500);
      await page.goto(base+'/index.html',{waitUntil:'domcontentloaded',timeout:7000});
      await page.waitForFunction(()=>window.OCAuth&&window.OCI18n);
      await page.evaluate(()=>{
        OCAuth.rolActual=()=> 'dueno';
        OCI18n.setLang('en');
        document.getElementById('oc-gate').style.display='none';
        document.body.style.overflow='';
        dispatchEvent(new CustomEvent('oc-login',{detail:{rol:'dueno',demo:false}}));
      });
      await page.waitForFunction(()=>window.__ocPostPinListo&&window.OCBusinessReadModel&&window.OCSalesAudit&&window.AMG?.Hechos);
      if(await page.locator('#am-welcome.abierto').isVisible())await page.locator('#am-welcome-ok').click();
      if(await page.locator('#am-rec-continuar').isVisible()){
        await page.locator('#am-rec-check').check();await page.locator('#am-rec-continuar').click();
      }
      await page.evaluate(()=>{
        const actual=window.fetch, now=new Date(), fecha=now.toISOString(), ts=now.getTime();
        const sale={id:'synthetic-cash',fecha,cantidad:2,precioUnit:10,costoUnit:4,info:{formaPago:'efectivo'}};
        const receipt={id:'a',tipo:'cartera_abono',ts,datos:{clienteId:'synthetic-customer',monto:10,opId:'synthetic-payment'}};
        window.expenseCalls=[];
        window.pendingExpenses=[];
        const facts=AMG.Hechos.todos;
        AMG.Hechos.todos=function(type){
          if(type!=='cartera_abono')return facts.call(this,type);
          expenseCalls.push(type);
          return Promise.resolve([receipt,{...receipt,id:'b'}]);
        };
        window.fetch=function(url,opts){
          if(url!=='/api/reporting/corte')return actual.call(this,url,opts);
          expenseCalls.push(url);
          return new Promise(resolve=>pendingExpenses.push(label=>{
            const gastos=[
              {id:'syn-rent',fecha,concepto:label+' rent',categoria:'rent',monto:4},
              {id:'syn-other',fecha,concepto:label+' other',categoria:'other',monto:3}
            ];
            resolve(new Response(JSON.stringify({schema:1,ventas:[sale],gastos,ajustesComision:[]})));
          }));
        };
      });
      const nav=page.locator('nav button[data-vista="gastos"]');
      await nav.click();
      await page.waitForFunction(()=>pendingExpenses.length===1);
      await page.evaluate(()=>{window.expenseLatest=cargarGastos();});
      await page.waitForFunction(()=>pendingExpenses.length===2);
      await page.evaluate(()=>{pendingExpenses[1]('Newest');return expenseLatest;});
      const rows=page.locator('#listaGastos');
      await rows.getByText('Newest rent',{exact:true}).waitFor();
      const income=page.getByText('Money received this month (paid sales + payments on account)',{exact:true}).locator('..');
      assert.match(await income.textContent(),/\$30\.00/);
      await page.evaluate(async()=>{pendingExpenses[0]('Stale');await new Promise(resolve=>setTimeout(resolve,0));});
      assert.doesNotMatch(await rows.textContent(),/Stale/);
      const before=await page.evaluate(()=>expenseCalls.slice());
      await page.locator('#gastosPorCategoria [data-cat="rent"]').click();
      assert.match(await rows.textContent(),/Newest rent/);
      assert.doesNotMatch(await rows.textContent(),/Newest other/);
      await page.locator('#gastosPorCategoria [data-cat=""]').click();
      assert.match(await rows.textContent(),/Newest other/);
      assert.deepEqual(await page.evaluate(()=>expenseCalls),before);
    }finally{if(browser)await browser.close();await new Promise(resolve=>srv.close(resolve));}
  });
}
