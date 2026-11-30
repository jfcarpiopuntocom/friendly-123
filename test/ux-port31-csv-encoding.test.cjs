'use strict';
const {historical}=require('./helpers/ux-port31-reviewed-asset.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{execFileSync}=require('node:child_process');
const {apply,run}=require('./helpers/ux-port31-csv-encoding.cjs');
const base='afd53b940f0d69533e51c08577423259b1fcba6c';
for(const [i,p] of ['docs/avanzado-extra.js','docs/avanzado-extra.min.js'].entries())test('UX: CSV encoding preserves report fields '+p,async()=>{const old=execFileSync('git',['show',base+':'+p],{encoding:'utf8'}),actual=fs.readFileSync(p,'utf8');const historic=historical(p,actual,'16a816741e020edf93da074bc90f152e9bebb51b');assert.equal(historic,apply(old,i));assert.ok((await run(old,i)).failures>0);assert.equal((await run(actual,i)).failures,0);});
