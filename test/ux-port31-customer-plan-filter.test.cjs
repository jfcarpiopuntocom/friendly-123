'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium,webkit}=require('playwright');

for(const [name,engine,lang,reset,empty,error] of [
  ['Chromium',chromium,'es','Ver todos','Ningún cliente coincide con este filtro.','No se pudo aplicar el filtro.'],
  ['WebKit',webkit,'en','Show all','No customers match this filter.','Could not apply the filter.']
]){
  test('A client filter explains no matches and can always be reset ('+name+')',async()=>{
    const browser=await engine.launch({headless:true});
    try{
      const page=await browser.newPage({viewport:{width:320,height:570}});
      await page.setContent('<main id="vista-clientes"><details></details><article class="cliente-card"><strong>Synthetic customer</strong><div id="cartera-test"></div></article></main>');
      await page.evaluate(lang=>{
        window.OCI18n={locale:()=>lang};
        window.OCAuth={rolActual:()=> 'dueno'};
        window.AMG={PlanPagos:{estadoDelPlan:async()=>({hayPlan:true,estado:'al_dia'})}};
        window.fetch=async url=>{
          if(url!=='/api/clientes') throw new Error('Unexpected call');
          if(window.holdList) await new Promise(resolve=>{window.releaseList=resolve;});
          return {ok:!window.failList,json:async()=>[{id:'test'}]};
        };
      },lang);
      const docs=process.env.PAYMENT_FILTER_DOCS||path.resolve(__dirname,'../docs');
      await page.addScriptTag({path:path.join(docs,'plan-pagos-ui.min.js')});
      await page.evaluate(()=>AMG.PlanPagosUI.montar());
      const behind=page.locator('#pp-filtro [data-f="atrasados"]');
      const all=page.locator('#pp-filtro [data-f="todos"]');
      const customer=page.locator('.cliente-card');
      const notice=page.locator('#pp-filtro-vacio [role="status"]');
      const showAll=page.getByRole('button',{name:reset,exact:true});
      await behind.click();
      await notice.waitFor({state:'visible',timeout:1500});
      assert.equal(await notice.textContent(),empty);
      assert.equal(await customer.isVisible(),false);
      assert.ok((await showAll.boundingBox()).height>=44);
      await showAll.click();
      assert.equal(await customer.isVisible(),true);
      assert.equal(await notice.isVisible(),false);
      assert.equal(await all.evaluate(el=>el===document.activeElement),true);

      await page.evaluate(()=>{window.failList=true;});
      await behind.click();
      await notice.waitFor({state:'visible',timeout:1500});
      assert.equal(await notice.textContent(),error);
      assert.equal(await customer.isVisible(),true);

      await page.evaluate(()=>{window.holdList=true;window.failList=false;});
      await behind.click();
      await page.waitForFunction(()=>typeof window.releaseList==='function',undefined,{timeout:1500});
      await all.click();
      await page.evaluate(async()=>{window.releaseList();await new Promise(resolve=>setTimeout(resolve,0));});
      assert.equal(await customer.isVisible(),true);
      assert.equal(await notice.isVisible(),false);
    }finally{await browser.close();}
  });
}
