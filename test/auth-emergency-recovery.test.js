const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{chromium}=require('playwright');
for (const viewport of [{width:390,height:650},{width:800,height:510},{width:1280,height:600}]) test('PIN recovery is closed, bilingual and offline-safe at '+viewport.width+'x'+viewport.height,async()=>{
 const browser=await chromium.launch({headless:true});try{const ctx=await browser.newContext({viewport,serviceWorkers:'block',timezoneId:'America/Guayaquil'});const docs=path.resolve(__dirname,'../docs'),origin='http://localhost:18499';
 await ctx.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin!==origin)return r.abort();const f=path.resolve(docs,u.pathname.slice(1));if(!f.startsWith(docs+path.sep))return r.abort();try{await r.fulfill({status:200,contentType:({'.html':'text/html','.js':'application/javascript','.json':'application/json','.css':'text/css','.woff2':'font/woff2'})[path.extname(f)]||'application/octet-stream',body:fs.readFileSync(f)});}catch{await r.fulfill({status:404,body:'fixture asset absent'});}});
 await ctx.addInitScript(()=>{window.WebSocket=class{constructor(){this.readyState=3;}send(){}close(){}addEventListener(){}removeEventListener(){}};});const page=await ctx.newPage();await page.goto(origin+'/index.html');await page.waitForFunction(()=>window.OCAuth&&window.OCBusinessReadModel);
 const dashboard=page.getByRole('link',{name:'Dashboard',exact:true});
 assert.equal(await dashboard.getAttribute('href'),'./dashboard.html');
 if(viewport.width<800){
  assert.equal(await page.locator('#oc-gate-purge + #oc-gate-dashboard').count(),1);
  await dashboard.scrollIntoViewIfNeeded();
  const recovery=await page.locator('#oc-gate-purge').boundingBox(),link=await dashboard.boundingBox();
  assert.ok(link.y>=recovery.y+recovery.height && link.height>=44);
 }else{
  const link=await dashboard.boundingBox(),keypad=await page.locator('#oc-pad').boundingBox();
  const language=await page.locator('#oc-gate .oc-lang-pill').boundingBox();
  assert.ok(link.x>=language.x+language.width && link.y>=0 && link.y+link.height<=keypad.y);
  assert.ok(link.height>=44 && link.y+link.height<=viewport.height);
 }
 assert.equal(await page.locator('#oc-gate-purge').getAttribute('open'),null);assert.equal(await page.locator('#oc-purge-btn').isVisible(),false);
 await page.locator('#oc-recovery-summary').click();assert.equal(await page.locator('#oc-purge-btn').isVisible(),true);assert.equal(await page.locator('#oc-purge-btn').evaluate(e=>getComputedStyle(e).color),'rgb(10, 10, 15)');assert.match(await page.locator('#oc-purge-help').innerText(),/automatically/);
 await page.evaluate(()=>{OCI18n.setLang('es');Object.defineProperty(navigator,'onLine',{get:()=>false,configurable:true});window.__cacheCalls=0;window.caches={keys:async()=>{window.__cacheCalls++;return [];}};});
 assert.equal(await page.locator('#oc-recovery-summary').innerText(),'Recuperación de emergencia');assert.equal(await page.locator('#oc-purge-btn').textContent(),'Reparar apertura de la app');
 await page.locator('#oc-purge-btn').click();assert.match(await page.locator('#oc-purge-log').innerText(),/Conéctate a internet/);assert.equal(await page.evaluate(()=>__cacheCalls),0);assert.equal(await page.locator('#oc-purge-btn').isEnabled(),true);
 await page.evaluate(()=>{delete navigator.onLine;});
 const tablero=page.getByRole('link',{name:'Tablero de control',exact:true});
 const destination=page.waitForURL('**/dashboard.html');
 if(viewport.width<800){
  await tablero.focus();
  await page.keyboard.press('Enter');
 }else{
  await tablero.click();
 }
 await destination;
 await page.locator('#pin').waitFor({state:'visible'});
 assert.equal(await page.locator('#pin').getAttribute('type'),'password');


 }finally{await browser.close();}
});

const vm=require('node:vm');test('emergency repair never unregisters another project or clears its caches',()=>{const s=fs.readFileSync(path.resolve(__dirname,'../docs/auth-ui.js'),'utf8'),a=s.indexOf('  function scopeFriendly('),b=s.indexOf('  // FAILSAFE "Purge & Reload"',a);const c={URL,location:{href:'https://example.invalid/friendly-123/next/index.html'}};vm.createContext(c);vm.runInContext(s.slice(a,b),c);assert.equal(c.scopeFriendly('https://example.invalid/friendly-123/'),true);assert.equal(c.scopeFriendly('https://example.invalid/friendly-123/next/'),true);assert.equal(c.scopeFriendly('https://example.invalid/amigable-123/'),false);assert.equal(c.scopeFriendly('https://example.invalid/friendly-123/another-app/'),false);assert.equal(c.scopeFriendly('https://example.invalid/'),false);assert.equal(c.scopeFriendly('https://other.invalid/friendly-123/'),false);assert.equal(c.cacheFriendly('f123-shell-v500-golden64-next'),true);assert.equal(c.cacheFriendly('amg-shell-v500'),false);assert.equal(c.cacheFriendly('customer-photos'),false);});
