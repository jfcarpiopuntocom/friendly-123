'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{execFileSync}=require('node:child_process');
const base='afec425504e97187c7f282f65181230361b158c5';
function line(s){const lines=s.split('\n').filter(l=>l.includes('fmtVentas(f.ventasBrutas)')&&l.includes('% of target'));assert.equal(lines.length,1);return lines[0];}
function render(l,lang,v){return new Function('window','f','fmtVentas','return `'+l+'`;')({OCI18n:{getLang:()=>lang}},{ventasBrutas:0,cumplimientoMeta:v},String);}
for(const p of ["docs/avanzado-extra.js","docs/avanzado-extra.min.js"])test('UX: missing target differs from zero '+p,()=>{const src=fs.readFileSync(p,'utf8'),old=execFileSync('git',['show',base+':'+p],{encoding:'utf8'}),a=line(old),b=line(src);assert.equal(src.replace(b,a),old);for(const lang of ['en','es'])for(const v of [null,undefined,0,27,100]){const actual=render(b,lang,v);assert.ok(actual.includes(v==null?(lang==='es'?'Sin meta':'No target set'):v+'% of target'));if(v==null){assert.ok(render(a,lang,v).includes('0% of target'));assert.ok(!actual.includes('0% of target'));}}});
