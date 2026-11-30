'use strict';
const fs=require('node:fs'),path=require('node:path');
const dir=process.argv[2];if(!dir)throw Error('missing source test dir');
const helper=`'use strict';
const {execFileSync}=require('node:child_process');
const root=require('node:path').resolve(__dirname,'../..');
const BASE='d303b687f783d66cc432650239a31360de8ff41c';
function source(path){
 if(!/^(docs|src)\\/[a-zA-Z0-9_./-]+$/.test(path)||path.includes('..'))throw Error('invalid historic source');
 return execFileSync('git',['-C',root,'show',BASE+':'+path],{encoding:'utf8',maxBuffer:16*1024*1024});
}
function load(path){if(!['docs/core/business-read-model.js','docs/core/payout-ledger.js'].includes(path))throw Error('unsupported historical module');const m={exports:{}};new Function('module','globalThis',source(path))(m,{});return m.exports}
module.exports={source,load};
`;
function add(p,s){if(fs.existsSync(p))throw Error('existing '+p);fs.writeFileSync(p,s);}
add('test/helpers/risk75-historical.cjs',helper);
for(const name of fs.readdirSync(dir).filter(n=>n.endsWith('.cjs')).sort()){
 let s=fs.readFileSync(path.join(dir,name),'utf8'),before=s;
 s=s.replace(/require\(['"]\.\.\/\.\.\/baseline\/([^'"]+)['"]\)/g,(_,p)=>'historic.load('+JSON.stringify(p)+')');
 s=s.replace(/(?:fs|require\('node:fs'\))\.readFileSync\(['"]\.\.\/baseline\/([^'"]+)['"],['"]utf8['"]\)/g,(_,p)=>'historic.source('+JSON.stringify(p)+')');
 if(s.includes("predicate('../baseline/docs/mock-backend.js')")){
  if(!s.includes("const s=fs.readFileSync(path,'utf8'),a="))throw Error('predicate anchor');
  s=s.replace("const s=fs.readFileSync(path,'utf8'),a=","const s=path===null?historic.source('docs/mock-backend.js'):fs.readFileSync(path,'utf8'),a=").replace("predicate('../baseline/docs/mock-backend.js')","predicate(null)");
 }
 if(s.includes('../baseline/'))throw Error('unadapted baseline path '+name);
 if(s!==before){if(!s.startsWith("'use strict';"))throw Error('strict anchor '+name);s=s.replace("'use strict';","'use strict';\nconst historic=require('./helpers/risk75-historical.cjs');");}
 add('test/'+name,s);
}
