'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium,webkit}=require('playwright');

for(const [name,engine] of [['Chromium',chromium],['WebKit',webkit]]){
  test('A late plan reminder cannot appear after logout, role change, or store change ('+name+')',async()=>{
    const browser=await engine.launch({headless:true});
    try{
      const page=await browser.newPage({viewport:{width:320,height:600}});
      await page.setContent('<main><div id="pp-hoy"></div></main>');
      await page.evaluate(()=>{
        window.sessionRole='dueno';
        window.sessionStore='synthetic-first';
        window.OCAuth={rolActual:()=>sessionRole};
        window.OCTienda={licenciaActual:()=>sessionStore};
        window.fetch=async url=>{
          if(url!=='/api/clientes') throw new Error('Unexpected call');
          return new Response('[{"id":"test","nombre":"Synthetic"}]');
        };
        window.held=[];
        window.AMG={PlanPagos:{estadoDelPlan:()=>new Promise(resolve=>held.push(resolve))}};
      });
      const asset=process.env.PLAN_SESSION_ARTIFACT||path.resolve(__dirname,'../docs/plan-pagos-ui.min.js');
      await page.addScriptTag({path:asset});
      const reminder=page.locator('#pp-hoy');
      const run=async (mutation)=>{
        await page.evaluate(()=>{window.latestReminder=AMG.PlanPagosUI.refrescarHoy();});
        await page.waitForFunction(()=>held.length>0,undefined,{timeout:1700});
        await page.evaluate(async mutation=>{
          if(mutation==='logout') dispatchEvent(new Event('oc-logout'));
          if(mutation==='role') window.sessionRole='empleado';
          if(mutation==='store') window.sessionStore='synthetic-second';
          held.shift()({hayPlan:true,estado:'atrasado',diferencia:-7});
          await latestReminder;
          await new Promise(resolve=>setTimeout(resolve,0));
        },mutation);
      };
      for(const mutation of ['logout','role','store']){
        await run(mutation);
        assert.equal(await reminder.innerHTML(),'');
        await page.evaluate(()=>{window.sessionRole='dueno';});
      }
      await run('active');
      assert.match(await reminder.textContent(),/payment has not arrived/);
      await page.evaluate(()=>dispatchEvent(new Event('oc-logout')));
      assert.equal(await reminder.innerHTML(),'');
    }finally{await browser.close();}
  });
}
