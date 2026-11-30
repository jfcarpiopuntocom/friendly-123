'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium,webkit}=require('playwright');

for(const [name,engine] of [['Chromium',chromium],['WebKit',webkit]]){
  test('Record credit validates before locking and holds one in-flight request ('+name+')',async()=>{
    const browser=await engine.launch({headless:true});
    try{
      const page=await browser.newPage({viewport:{width:320,height:590}});
      await page.setContent('<main></main>');
      await page.evaluate(()=>{
        window.OCAuth={rolActual:()=> 'dueno'};
        window.AMG={PlanPagos:{crearPlan:async()=>{throw new Error('Synthetic schedule refusal');}}};
        window.writes=[];
        window.fetch=async(url,opts)=>{
          if(url!=='/api/clientes/synthetic/fiar') throw new Error('Unexpected call');
          window.writes.push(JSON.parse(opts.body));
          if(window.hold) await new Promise(resolve=>{window.releaseCredit=resolve;});
          return new Response(JSON.stringify(window.deny?{error:'Synthetic failure'}:{ok:true}),
            {status:window.deny?503:200,headers:{'Content-Type':'application/json'}});
        };
      });
      const docs=process.env.CREDIT_VALIDATE_DOCS||path.resolve(__dirname,'../docs');
      await page.addScriptTag({path:path.join(docs,'plan-pagos-ui.min.js')});
      const show=()=>page.evaluate(()=>fiarCliente('synthetic','Synthetic customer'));
      await show();
      const amount=page.locator('#pp-monto');
      const reason=page.locator('#pp-motivo');
      const submit=page.locator('#pp-ok');
      const status=page.locator('#pp-msg');
      await submit.click();
      assert.match(await status.textContent(),/greater than zero/);
      assert.equal(await submit.isDisabled(),false);
      assert.equal(await amount.evaluate(el=>el===document.activeElement),true);
      assert.equal(await page.evaluate(()=>writes.length),0);
      await amount.fill('3.5');
      await reason.fill('Synthetic reason');
      await page.evaluate(()=>{window.hold=true;});
      await reason.press('Enter');
      await page.waitForFunction(()=>typeof window.releaseCredit==='function',undefined,{timeout:1500});
      await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,1050)));
      assert.equal(await submit.isDisabled(),true);
      await amount.press('Enter');
      assert.deepEqual(await page.evaluate(()=>writes),[{monto:3.5,motivo:'Synthetic reason'}]);
      await page.evaluate(()=>{window.hold=false;window.releaseCredit();});
      await submit.waitFor({state:'detached',timeout:1500});

      await page.evaluate(()=>{window.deny=true;});
      await show();
      await amount.fill('4');
      await amount.press('Enter');
      await page.getByText('Credit could not be confirmed.',{exact:false}).waitFor({timeout:1500});
      assert.equal(await submit.isDisabled(),true);
      await page.locator('#pp-cancel').click();

      await page.evaluate(()=>{window.deny=false;});
      await show();
      await amount.fill('10');
      await page.locator('#pp-conplan').check();
      await page.locator('#pp-cuotas').fill('2');
      await amount.press('Enter');
      await page.getByText('The credit was recorded, but the payment plan could not be saved.',{exact:false}).waitFor({timeout:1500});
      assert.equal(await submit.isDisabled(),true);
    }finally{await browser.close();}
  });
}
