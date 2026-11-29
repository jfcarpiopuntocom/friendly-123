'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{execFileSync}=require('node:child_process');
const {apply,run}=require('./helpers/ux-port31-csv-encoding.cjs');
const base='749e6967c4bcb140c19ec7dd479ab83edba13236';
for(const [i,p] of ['docs/avanzado-extra.js','docs/avanzado-extra.min.js'].entries())test('UX: CSV encoding preserves report fields '+p,async()=>{const old=execFileSync('git',['show',base+':'+p],{encoding:'utf8'}),actual=fs.readFileSync(p,'utf8');assert.equal(actual,apply(old,i));assert.ok((await run(old,i)).failures>0);assert.equal((await run(actual,i)).failures,0);});
