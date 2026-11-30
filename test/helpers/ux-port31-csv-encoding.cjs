'use strict';
// A16: exact source/min CSV encoding hunks, no change to reports or controls.
// Base A15 749e6967c4bcb140c19ec7dd479ab83edba13236; apply only to the exact expected hunks.
const patches=[
  [
    [
      "const fila = (a, b) => `\"${a}\",\"${b}\"`;",
      "const escCsv = (v) => String(v == null ? \"\" : v).replace(/\"/g, '\"\"');\n      const fila = (a, b) => `\"${escCsv(a)}\",\"${escCsv(b)}\"`;"
    ],
    [
      "const csv = \"\" + filas.join(\"\\n\"); // BOM para que Excel abra tildes bien",
      "const csv = \"\\uFEFF\" + filas.join(\"\\n\"); // BOM UTF-8 real para que Excel abra tildes bien"
    ]
  ],
  [
    [
      "fila=(a2,b)=>`\"${a2}\",\"${b}\"`,csv=\"\"+",
      "escCsv=v=>String(v??\"\").replace(/\"/g,'\"\"'),fila=(a2,b)=>`\"${escCsv(a2)}\",\"${escCsv(b)}\"`,csv=\"\\uFEFF\"+"
    ]
  ]
];
function apply(s,i){for(const [a,b] of patches[i]){if(s.split(a).length!==2)throw Error('nonunique CSV hunk');s=s.replace(a,b)}new Function(s);return s}
const cases=[["Taza 12\"","1,2,3,4"],["Ñandú, café","0,0,0,0"],["a\nb","c\"d"],["",""],["0","-1"]];
function parseRow(s){let res=[],f="",inQ=false;for(let i=0;i<s.length;i++){let c=s[i];if(c==='"'){if(inQ&&s[i+1]==='"'){f+='"';i++}else inQ=!inQ}else if(c===','&&!inQ){res.push(f);f=""}else f+=c}res.push(f);if(inQ)throw Error("unclosed quote");return res}
function run(s,i){run.csv=undefined;const start=s.indexOf('$("oc-descargar-csv").addEventListener');const end=s.indexOf(i?`,fetch(\`\${API}/instancia\`)`:`\n\n    // El respaldo incluye`,start);if(start<0||end<0)throw Error("handler");let handler;new Function("$","window","API","ubic","fetch","money","Blob","URL","document","desbloqueadaSesion",s.slice(start,end).trim())(()=>({addEventListener:(_,fn)=>handler=fn}),{OCI18n:{locale:()=>"en-US"}},"",()=>"",async url=>({ok:true,json:async()=>url.includes("/pl?")?{ingresos:10,costoVentas:2,utilidadBruta:8,gastosOperativos:1,utilidadNeta:7}:url.includes("/balance?")?{activos:{efectivoEstimado:10,inventarioValorizado:2,total:12}}:{productos:cases.map(([nombre])=>({nombre,stockActual:1,valorCosto:2,valorVenta:3,utilidadPotencial:4}))}}),String,class{constructor(parts){this.parts=parts;run.csv=parts[0]}},{createObjectURL:()=>"blob:test",revokeObjectURL:()=>{}},{createElement:()=>({click(){}})},true);return handler({currentTarget:{isConnected:true}}).then(()=>{const csv=run.csv;let failures=0;if(csv.charCodeAt(0)!==0xfeff)failures++;for(const [name] of cases){const expected=`"${name.replace(/"/g,'""')}","1,2,3,4"`;if(!csv.includes(expected))failures++;else if(JSON.stringify(parseRow(expected))!==JSON.stringify([name,"1,2,3,4"]))failures++}return {failures,checks:cases.length+1}})}
module.exports={patches,apply,run};
if(require.main===module){(async()=>{const fs=require('node:fs'),assert=require('node:assert/strict');for(let i=0;i<2;i++){const old=fs.readFileSync(process.argv[i+2],'utf8');const candidate=apply(old,i);let restored=candidate;for(const [a,b] of [...patches[i]].reverse())restored=restored.replace(b,a);assert.equal(restored,old);const red=await run(old,i),green=await run(candidate,i);assert.ok(red.failures>0);assert.equal(green.failures,0);console.log({i,red,green})}})().catch(e=>{console.error(e);process.exitCode=1})}
