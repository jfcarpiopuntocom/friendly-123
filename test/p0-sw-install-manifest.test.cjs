'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),crypto=require('node:crypto');
const src=fs.readFileSync(process.env.F123_SW_SOURCE||'docs/sw.js','utf8');
const shell=/^const CACHE = "([^"]+)";/m.exec(src)[1];
const install=src.slice(src.indexOf('self.addEventListener("install"'),src.indexOf('self.addEventListener("activate"'));
assert.ok(install.length>0);
const finance=["./cartera.min.js","./plan-pagos.min.js","./plan-pagos-ui.min.js","./pago-intento-idb.mjs","./core/ledger.min.js"];
const assets=['./index.html','./dashboard.html',...finance];
const body=Buffer.from('<!doctype html><title>synthetic</title>');
const digest='sha256-'+crypto.createHash('sha256').update(body).digest('hex');
async function run(mode,target){
 const manifest={shell,files:Object.fromEntries(assets.map(rel=>[rel,digest]))};
 if(mode==='wrong-shell')manifest.shell='f123-shell-v99999';
 if(mode==='missing-digest')delete manifest.files['./dashboard.html'];
 if(mode==='bad-digest')manifest.files['./index.html']='sha256-xyz';
 if(mode==='files-array')manifest.files=[];
 if(mode==='wrong-digest')manifest.files['./index.html']='sha256-'+'0'.repeat(64);
 if(mode==='finance-no-digest')delete manifest.files[target];
 let handler,wait,skip=0,prepared=0;const previous='f123-shell-v1-golden1',stores=new Set([previous]);
 const cache={async add(req){if(mode==='optional-missing'&&req.url==='./manual.html')throw Error('optional offline');if(mode==='finance-missing'&&req.url===target)throw Error('finance offline')},async match(rel){
  if(rel==='./version-manifest.json'){
   if(mode==='absent')return null;
   return {ok:mode!=='non-ok',async json(){if(mode==='malformed')throw SyntaxError('invalid JSON');return manifest;}};
  }
  if(mode==='optional-missing'&&rel==='./manual.html')return null;
  if(mode==='finance-missing'&&rel===target)return null;
  if((mode==='finance-stale'||mode==='finance-recovered')&&rel===target)return {async arrayBuffer(){return Uint8Array.of(1,2,3).buffer;}};
  return {async arrayBuffer(){return body.buffer.slice(body.byteOffset,body.byteOffset+body.byteLength);}};
 },async put(){}};
 const context={self:{addEventListener(name,fn){handler=fn},skipWaiting(){skip++;return Promise.resolve()}},
 caches:{async open(name){stores.add(name);return cache},async keys(){return [...stores]}},
 Request:class{constructor(url){this.url=url}},crypto:{subtle:crypto.webcrypto.subtle},fetch:async(req)=>{if(mode!=='finance-recovered'||req.url!==target)return null;const response={ok:true,clone(){return response},async arrayBuffer(){return body.buffer.slice(body.byteOffset,body.byteOffset+body.byteLength)}};return response},console:{warn(){}},prepared:()=>{prepared++}};
 const decl='const CACHE='+JSON.stringify(shell)+',CACHE_LOCAL=CACHE+"-golden1",SHELL='+JSON.stringify([...assets,"./manual.html","./version-manifest.json"])+';function prepararShellPorDocumento(){prepared()}';
 vm.runInNewContext(decl+'\n'+install,context);handler({waitUntil(p){wait=p}});
 let accepted=true;try{await wait}catch(e){accepted=false;}
 return {accepted,skip,prepared,previousPreserved:stores.has(previous)};
}
for(const mode of ['valid','optional-missing','absent','malformed','wrong-shell','missing-digest','bad-digest','non-ok','files-array','wrong-digest']){
 test('install manifest '+mode,async()=>{
  const allow=mode==='valid'||mode==='optional-missing';
  const result=await run(mode);
  assert.deepEqual(result,{accepted:allow,skip:allow?1:0,prepared:allow?1:0,previousPreserved:true},'install manifest contract: '+mode);
 });
}

for(const asset of finance)for(const mode of ['finance-stale','finance-missing','finance-no-digest','finance-recovered']){
 test('finance install '+asset+' '+mode,async()=>{
  const allow=mode==='finance-recovered';
  assert.deepEqual(await run(mode,asset),{accepted:allow,skip:allow?1:0,prepared:allow?1:0,previousPreserved:true});
 });
}
