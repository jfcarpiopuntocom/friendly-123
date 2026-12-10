'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),cp=require('node:child_process'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const workflow=fs.readFileSync('.github/workflows/qa-port2-v785-shell-seal.yml','utf8');
const source=workflow.slice(workflow.indexOf('          const git='),workflow.indexOf('          assert.equal(m.version,v.version)'));
assert.ok(source.includes('nextUnused'));
test('shell seal rejects reused merged identity and accepts exact next unused',()=>{
 const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'shell-seal-'));
 const exec=(...args)=>cp.execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']});
 const git=(...args)=>exec(...args).trim();
 const file=path.join(cwd,'docs/version.json'),eventPath=path.join(cwd,'.git','event.json');
 const version=n=>({shell:'f123-shell-v'+n,cacheGeneration:'golden'+(n-462)});
 function write(n){fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(version(n),null,2)+'\n');git('add','docs/version.json');git('commit','-m','identity '+n);}
 function check(n){fs.writeFileSync(eventPath,JSON.stringify({pull_request:{head:{sha:git('rev-parse','HEAD')}}}));return vm.runInNewContext(source,{cp:{execFileSync:(_cmd,args)=>exec(...args)},fs,process:{env:{GITHUB_EVENT_PATH:eventPath}},v:version(n),old:version(969),num:s=>Number(String(s).match(/\d+$/)?.[0]),assert});}
 try{
  git('init','-b','master');git('config','user.email','fixture@example.invalid');git('config','user.name','Fixture');write(969);git('update-ref','refs/remotes/origin/master','HEAD');
  git('checkout','-b','side');write(970);write(971);write(970);
  git('checkout','master');git('checkout','-b','candidate');write(970);
  git('merge','-s','ours','--no-ff','side','-m','merge candidate history');
  assert.throws(()=>check(970),/next never-used shell/);
  write(972);assert.doesNotThrow(()=>check(972));
  git('commit','--allow-empty','-m','metadata only');assert.doesNotThrow(()=>check(972));
 }finally{fs.rmSync(cwd,{recursive:true,force:true});}
});
