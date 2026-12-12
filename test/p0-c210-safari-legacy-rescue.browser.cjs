'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const http=require('node:http');
const {chromium,webkit}=require('playwright');
const rescue=fs.readFileSync('docs/reenganchar.html','utf8');
const legacyHtml='<!doctype html><html><head><title>old v0.8.90</title></head><body><p id="old">v0.8.90 cached</p></body></html>';
const freshHtml='<!doctype html><html><head><title>fresh v0.8.93</title><script>(function(){var u=new URL(location.href);if(u.searchParams.has("_purge")){u.searchParams.delete("_purge");history.replaceState(history.state,"",u.pathname+u.search+u.hash)}})();</script></head><body><p id="fresh">v0.8.93</p></body></html>';
const legacySW=`
const CACHE='f123-shell-v890-golden426';
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.put('./',new Response(${JSON.stringify(legacyHtml)},{headers:{'Content-Type':'text/html'}}))).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('fetch',e=>{
 const u=new URL(e.request.url);
 // Faithful to v890: a bare root navigation uses the old cached shell first.
 if(e.request.mode==='navigate'&&u.pathname==='/'&&!u.search){
   e.respondWith(caches.match('./').then(c=>c||fetch(e.request)));
 }
});
`;
const currentSW=`
self.addEventListener('install',e=>e.waitUntil(self.skipWaiting()));
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('message',e=>{if(e.data?.tipo==='que-shell')(e.ports[0]||e.source).postMessage({tipo:'shell-actual',shell:'f123-shell-v893',cacheGeneration:'-golden427'})});
`;
for(const [name,engine] of [['Chromium',chromium],['WebKit',webkit]]){
 test('C210 '+name+' old cache-first SW -> rescue -> exactly one new navigation, data retained',{timeout:120000},async()=>{
   let purgeHits=0,normalHits=0,versionOnline=false;
   const server=http.createServer((req,res)=>{
     const u=new URL(req.url,'http://localhost');
     let body='',type='text/html';
     if(u.pathname==='/old-sw.js'){body=legacySW;type='application/javascript'}
     else if(u.pathname==='/sw.js'){body=currentSW;type='application/javascript'}
     else if(u.pathname==='/reenganchar.html')body=rescue;
     else if(u.pathname==='/version.json'){res.statusCode=versionOnline?200:503;body=versionOnline?'{"shell":"f123-shell-v893","version":"v0.8.93","cacheGeneration":"golden427"}':'offline';type='application/json'}
     else if(u.pathname==='/'){
       if(u.searchParams.has('_purge')){purgeHits++;body=freshHtml}
       else{normalHits++;body=freshHtml}
     } else {res.statusCode=404;body='missing'}
     res.setHeader('Cache-Control','no-store');
     res.setHeader('Content-Type',type+'; charset=utf-8');
     res.end(body);
   });
   await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
   const base='http://127.0.0.1:'+server.address().port+'/';
   let browser;
   try {
     browser=await engine.launch({headless:true});
     const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'allow'});
     const page=await context.newPage();
     await page.goto(base,{waitUntil:'load'});
     await page.evaluate(async()=>{
       localStorage.setItem('f123_test_owner','preserved');
       await navigator.serviceWorker.register('/old-sw.js');
       await navigator.serviceWorker.ready;
     });
     await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
     await page.goto(base,{waitUntil:'load'});
     assert.equal(await page.locator('#old').count(),1,'old v890 cache-first behavior reproduced before escape');
     assert.equal(await page.locator('#fresh').count(),0);
     assert.equal(await page.evaluate(()=>localStorage.getItem('f123_test_owner')),'preserved');
     // Offline preflight: old shell and cache survive rather than being erased.
     await page.goto(base+'reenganchar.html',{waitUntil:'domcontentloaded'});
     await page.locator('#manual:not([hidden])').waitFor({timeout:12000});
     const offline=await page.evaluate(async()=>({
       oldCache:(await caches.keys()).some(k=>k.indexOf('f123-shell-v890')===0),
       oldReg:(await navigator.serviceWorker.getRegistrations()).length,
       owner:localStorage.getItem('f123_test_owner')
     }));
     assert.equal(offline.oldCache,true,'offline never deletes the old shell');
     assert.equal(offline.oldReg,1,'offline never unregisters the old SW');
     assert.equal(offline.owner,'preserved');
     assert.equal(purgeHits,0,'offline never navigates to a broken half-updated app');
     versionOnline=true;
     // /reenganchar.html is outside the old SHELL, and therefore fetched from the network.
     await page.goto(base+'reenganchar.html?retry=1',{waitUntil:'domcontentloaded'}).catch(e=>{
       if(!/interrupted|aborted/i.test(String(e.message)))throw e;
     });
     await page.locator('#fresh').waitFor({timeout:30000});
     await page.waitForFunction(()=>location.pathname==='/' && !location.search);
     const evidence=await page.evaluate(async()=>({
       owner:localStorage.getItem('f123_test_owner'),
       caches:await caches.keys(),
       regs:(await navigator.serviceWorker.getRegistrations()).length,
       title:document.title,
       url:location.href
     }));
     assert.equal(evidence.title,'fresh v0.8.93');
     assert.equal(evidence.owner,'preserved','local user storage survives repair');
     assert.equal(evidence.regs,1,'one same-scope registration retained');
     assert.ok(evidence.caches.some(n=>n.indexOf('f123-shell-v890')===0),'recovery never deletes old shell');
     assert.equal(purgeHits,1,'exactly one network navigation to the newest shell '+JSON.stringify(evidence));
     await context.close();
   } finally {
     if(browser)await browser.close();
     await new Promise(resolve=>server.close(resolve));
   }
 });
}

/* Real historical and candidate SW bytes; only the served notebook assets are synthetic.
 * Never exercise a real customer's origin or data. */
const {execFileSync}=require('node:child_process');
const crypto=require('node:crypto');
const oldSource=execFileSync('git',['show','198e396049ad8c662deab473113963d51ff041fc:docs/sw.js'],{encoding:'utf8'});
const newSource=fs.readFileSync('docs/sw.js','utf8');
function makeFixture(sw,version,generation){
 const shell='f123-shell-v'+version;
 const html='<!doctype html><html lang="en"><title>'+version+'</title><p id="version">'+version+'</p></html>';
 const files={};
 for(const rel of sw.match(/const\s+SHELL\s*=\s*\[([\s\S]*?)\];/)[1].matchAll(/"([^"]+)"/g)){
   const k=rel[1];if(k==='./'||k==='./version-manifest.json')continue;
   files[k]=k==='./index.html'?html:'synthetic '+version+' '+k;
 }
 const manifest={shell,files:Object.fromEntries(Object.entries(files).map(([k,v])=>[k,'sha256-'+crypto.createHash('sha256').update(v).digest('hex')]))};
 return {sw,html,files,manifest,version:JSON.stringify({shell,version:'v0.9.'+version.slice(1),cacheGeneration:generation})};
}
const candidateVersion=JSON.parse(fs.readFileSync('docs/version.json','utf8'));
const candidateShell=candidateVersion.shell.match(/^f123-shell-v(\d+)$/)[1];
const oldFixture=makeFixture(oldSource,'963','golden501'),newFixture=makeFixture(newSource,candidateShell,candidateVersion.cacheGeneration);
for(const [name,engine] of [['Chromium',chromium],['WebKit',webkit]]){
 test('P0 exact v963 to candidate '+candidateShell+' '+name+' two tabs, sealed shell and durable data',{timeout:120000},async()=>{
  let publish=false,enableNewWorker=false;
  const server=http.createServer((req,res)=>{
   const u=new URL(req.url,'http://localhost'),f=publish?newFixture:oldFixture;
   let body,type='text/plain';
   if(u.pathname==='/sw.js'){body=(enableNewWorker?newFixture:oldFixture).sw;type='application/javascript'}
   else if(u.pathname==='/version.json'){body=f.version;type='application/json'}
   else if(u.pathname==='/version-manifest.json'){body=JSON.stringify(f.manifest);type='application/json'}
   else if(u.pathname==='/reenganchar.html'){body=rescue;type='text/html'}
   else if(u.pathname==='/'||u.pathname==='/index.html'){body=f.html;type='text/html'}
   else {body=f.files['.'+u.pathname];if(/\.js$/.test(u.pathname))type='application/javascript';}
   if(body===undefined){res.statusCode=404;body='missing';}
   res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type',type+'; charset=utf-8');res.end(body);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port+'/';
  let browser;
  try{
   browser=await engine.launch({headless:true});
   const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'allow'});
   const page=await context.newPage();
   await page.goto(base);
   await page.evaluate(async()=>{
    localStorage.setItem('f123_test_owner','preserved');
    await new Promise((resolve,reject)=>{const r=indexedDB.open('synthetic-notebook',1);r.onupgradeneeded=()=>r.result.createObjectStore('data');r.onerror=()=>reject(r.error);r.onsuccess=()=>{const db=r.result,tx=db.transaction('data','readwrite');tx.objectStore('data').put('durable','sentinel');tx.oncomplete=()=>{db.close();resolve()};tx.onabort=()=>reject(tx.error)};});
    await navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'});
    await navigator.serviceWorker.ready;
   });
   await page.waitForFunction(()=>navigator.serviceWorker.controller?.state==='activated',{},{timeout:60000});
   await page.goto(base);
   const peer=await context.newPage();await peer.goto(base);
   assert.equal(await peer.locator('#version').textContent(),'963');
   publish=true;
   await page.goto(base+'?_purge=old');
   assert.equal(await page.locator('#version').textContent(),'963','exact old SW rejects newer network HTML');
   enableNewWorker=true;
   await page.goto(base+'reenganchar.html?retry=1',{waitUntil:'domcontentloaded'}).catch(e=>{if(!/interrupted|aborted/i.test(String(e.message)))throw e;});
   await page.waitForFunction(version=>document.querySelector('#version')?.textContent===version,candidateShell,{timeout:65000});
   const evidence=await page.evaluate(async()=>{
     const durable=await new Promise((resolve,reject)=>{const r=indexedDB.open('synthetic-notebook',1);r.onerror=()=>reject(r.error);r.onsuccess=()=>{const db=r.result,tx=db.transaction('data','readonly'),q=tx.objectStore('data').get('sentinel');q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);tx.oncomplete=()=>db.close();};});
     return {owner:localStorage.getItem('f123_test_owner'),durable,keys:await caches.keys(),regs:(await navigator.serviceWorker.getRegistrations()).length};
   });
   assert.equal(evidence.owner,'preserved');assert.equal(evidence.durable,'durable');assert.equal(evidence.regs,1);
   assert.ok(evidence.keys.includes('f123-shell-v963-golden501'),'open peer retains old shell');
   assert.ok(evidence.keys.includes(candidateVersion.shell+'-'+candidateVersion.cacheGeneration));
   const asset=await peer.evaluate(()=>fetch('./app-inline-03.min.js').then(r=>r.text()));
   assert.equal(asset,'synthetic 963 ./app-inline-03.min.js','peer never mixes executable generations');
   await context.close();
  }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
 });
}
