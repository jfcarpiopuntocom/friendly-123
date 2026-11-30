'use strict';
const {execFileSync}=require('node:child_process');
const root=require('node:path').resolve(__dirname,'../..');
const BASE='d303b687f783d66cc432650239a31360de8ff41c';
function source(path){
 if(!/^(docs|src)\/[a-zA-Z0-9_./-]+$/.test(path)||path.includes('..'))throw Error('invalid historic source');
 return execFileSync('git',['-C',root,'show',BASE+':'+path],{encoding:'utf8',maxBuffer:16*1024*1024});
}
function load(path){if(!['docs/core/business-read-model.js','docs/core/payout-ledger.js'].includes(path))throw Error('unsupported historical module');const m={exports:{}};new Function('module','globalThis',source(path))(m,{});return m.exports}
module.exports={source,load};
