const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium,webkit}=require('playwright');
const ORIGIN='http://localhost:18489',DOCS=path.resolve(__dirname,'../docs');
for(const [name,engine] of [['Chromium',chromium],['WebKit',webkit]])for(const lang of ['en','es']){
 test('sale correction, discounted credit and payment survive reload ('+name+', '+lang+')',async()=>{
 const web=await engine.launch({headless:true});try{
 const ctx=await web.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
 await ctx.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin!==ORIGIN)return r.abort();const f=path.resolve(DOCS,u.pathname.slice(1));if(!f.startsWith(DOCS+path.sep))return r.abort();try{await r.fulfill({status:200,contentType:({'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.json':'application/json','.css':'text/css','.woff2':'font/woff2'})[path.extname(f)]||'application/octet-stream',body:fs.readFileSync(f)});}catch{await r.fulfill({status:404,body:'Missing fixture asset'});}});
 await ctx.addInitScript(()=>{window.WebSocket=class{constructor(){this.readyState=3}addEventListener(){}send(){}close(){}};});
 const page=await ctx.newPage();await page.goto(ORIGIN+'/index.html');
 async function openNotebook(){
   await page.waitForFunction(()=>window.AMG&&AMG.Hechos&&window.OCAuth);
   await page.evaluate(()=>{
     OCAuth.rolActual=()=> 'dueno';
     localStorage.setItem('f123_bienvenida_v3','1');
     localStorage.setItem('f123_bienvenida_confirmada','1');
     document.getElementById('oc-gate').style.display='none';
     document.body.style.overflow='';
     window.dispatchEvent(new CustomEvent('oc-login',{detail:{rol:'dueno',demo:false}}));
   });
   await page.waitForFunction(()=>window.__ocPostPinListo&&typeof cargarGridVender==='function');
   if(await page.locator('#am-welcome.abierto').isVisible()) await page.locator('#am-welcome-ok').click();
 }
 page.setDefaultTimeout(8000);
 await openNotebook();
 const fx=await page.evaluate(async lang=>{
 OCAuth.rolActual=()=> 'dueno';if(window.OCTabSession)OCTabSession.isCurrent=()=>true;
 OCI18n.setLang(lang);document.querySelectorAll('[id*="gate"]').forEach(e=>e.style.display='none');
 const req=async(u,m,b)=>{const r=await fetch(u,{method:m,body:JSON.stringify(b)});if(!r.ok)throw Error(await r.text());return r.json()};
 const c=await req('/api/clientes','POST',{nombre:'Synthetic UI customer'});
 const p=await req('/api/productos','POST',{nombre:'Synthetic UI item',barcode:'SYNTH-UI-489',precio:10,costo:2,stockInicial:20});
 document.querySelectorAll('.vista').forEach(e=>e.classList.remove('activa'));document.getElementById('gridVender').closest('.vista').classList.add('activa');
 await cargarGridVender();return{c:c.id,p:p.id};},lang);
 await page.locator('[data-vender-tile="'+fx.p+'"]').click();
 await page.locator('#vi-cliente').selectOption(fx.c);await page.locator('#vi-cantidad').fill('2');
 assert.equal(await page.locator('#vi-cantidad').isVisible(),true);
 await page.locator('[onclick*="confirmarVentaConInfo"]').click();
 await page.waitForFunction(()=>!document.getElementById('vi-cliente'));
 const id=await page.evaluate(async fx=>{
 const rows=await (await fetch('/api/ventas/todas')).json();const s=rows.find(v=>v.productoId===fx.p);if(!s||s.cantidad!==2)throw Error('UI sale quantity mismatch');
 document.querySelectorAll('.vista').forEach(e=>e.classList.remove('activa'));await cargarVentasSold();
 document.querySelector('.oc-vs-row[data-id="'+s.id+'"]').closest('.vista').classList.add('activa');return s.id;},fx);
 const row=()=>page.locator('.oc-vs-row[data-id="'+id+'"]');
 await page.locator('#ventasSold > summary').click();
 await row().waitFor({state:'visible'});
 async function edit(method,price){await row().locator('.oc-vs-edit').click();if(price)await row().locator('.vs-precio').fill(price);await row().locator('.vs-pago').selectOption(method);await row().locator('.oc-vs-save').click();await page.waitForFunction(({id,method})=>!document.querySelector('.oc-vs-row[data-id="'+id+'"] .oc-vs-editor[style*="block"]'),{id,method});}
 await edit('fiado');await edit('cash','12');await edit('fiado');
 const before=await page.evaluate(async c=>({info:await(await fetch('/api/clientes/'+c+'/cartera')).json(),facts:await AMG.Hechos.todos()}),fx.c);
 assert.equal(before.info.saldo,-24);assert.equal(before.facts.filter(h=>h.tipo==='cartera_cargo').length,1);
 await page.reload();await openNotebook();
 const after=await page.evaluate(async c=>{OCAuth.rolActual=()=> 'dueno';return {info:await(await fetch('/api/clientes/'+c+'/cartera')).json(),facts:await AMG.Hechos.todos()};},fx.c);
 assert.equal(after.info.saldo,-24);assert.deepEqual(after.facts,before.facts);

 const credit=await page.evaluate(async()=>{
   async function request(url,method='GET',body){
     const response=await fetch(url,{method,body:body && JSON.stringify(body)});
     if(!response.ok) throw Error(await response.text());
     return response.json();
   }
   const shelf=await request('/api/ubicaciones','POST',{nombre:'Synthetic discount shelf'});
   await request('/api/ubicaciones/'+shelf.id,'PUT',{rebajaEdad:{activa:true,pasos:[{dias:1,pct:10}]}});
   const customer=await request('/api/clientes','POST',{nombre:'Synthetic discount customer'});
   const item=await request('/api/productos','POST',{
     nombre:'Synthetic discounted item',barcode:'SYNTH-DISCOUNT-489',precio:50,costo:2,stockInicial:4,ubicacionId:shelf.id
   });
   const catalog=await request('/api/respaldo/exportar');
   catalog.productos.find(p=>p.id===item.id).creadoEn=new Date(Date.now()-2*86400000).toISOString();
   await request('/api/respaldo/importar','POST',catalog);
   const product=await request('/api/productos/'+item.id);
   if(product.precioRebajado!==45) throw Error('Expected the automatic markdown to be active');
   const originalFetch=window.fetch;
   window.fetch=async function(url,options){
     const response=await originalFetch(url,options);
     if(String(url).endsWith('/fiar') && options?.method==='POST'){
       window.creditPosting={status:response.status,body:await response.clone().json()};
     }
     return response;
   };
   document.querySelectorAll('[id*="gate"]').forEach(e=>e.style.display='none');
   document.querySelectorAll('.vista').forEach(e=>e.classList.remove('activa'));
   document.getElementById('gridVender').closest('.vista').classList.add('activa');
   await cargarGridVender();
   return {customer:customer.id,item:item.id};
 });
 await page.locator('[data-vender-tile="'+credit.item+'"]').click();
 await page.locator('#vi-cliente').selectOption(credit.customer);
 await page.locator('#vi-fiado').check();
 await page.locator('#vi-confirmar').click();
 await page.waitForFunction(()=>window.creditPosting);
 const posting=await page.evaluate(()=>window.creditPosting);
 assert.equal(posting.status,200,posting.body.error);
 assert.ok(posting.body.movimientoId);
 // The sale requests just the committed receipt. Verify the balance independently.
 const balance=await page.evaluate(async c=>(await fetch('/api/clientes/'+c+'/cartera')).json(),credit.customer);
 assert.equal(balance.saldo,-45);
 assert.equal(balance.historial.filter(m=>m.tipo==='cargo').length,1);
 const sold=await page.evaluate(async p=>(await (await fetch('/api/respaldo/exportar')).json()).ventas.filter(v=>v.productoId===p),credit.item);
 assert.equal(sold.length,1);
 assert.equal(sold[0].precioUnit,45);
 const stock=await page.evaluate(async p=>(await (await fetch('/api/productos/'+p)).json()).stockActual,credit.item);
 assert.equal(stock,3);
 await page.evaluate(c=>abonarCliente(c,'Synthetic discount customer'),credit.customer);
 await page.locator('.pp-chip[data-k]').click();
 assert.equal(await page.locator('#pp-ab-monto').inputValue(),'45.00');
 await page.locator('#pp-ab-ok').click();
 await page.waitForFunction(()=>!document.getElementById('pp-modal-abono'));
 await page.reload();
 await openNotebook();
 const paid=await page.evaluate(async c=>{
   OCAuth.rolActual=()=> 'dueno';
   return (await fetch('/api/clientes/'+c+'/cartera')).json();
 },credit.customer);
 assert.equal(paid.saldo,0);
 assert.equal(paid.historial.filter(m=>m.tipo==='abono').length,1);
 }finally{await web.close();}
 });
}
