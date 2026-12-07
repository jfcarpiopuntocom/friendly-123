'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

test('Dashboard confirms copy only for the action that emitted a native clipboard event',()=>{
  const docs=process.env.DASHBOARD_COPY_DOCS||path.resolve(__dirname,'../docs');
  const source=fs.readFileSync(path.join(docs,'dashboard-main.min.js'),'utf8');
  const copy=source.match(/var avisoCopiar=0;function copiarTabla\(boton\)\{.*?(?=function exportar\()/s)?.[0];
  assert.ok(copy);
  assert.match(source,/clipboard:"copy"/);
  const button={textContent:'Copy'};
  let lang='en', handler, nativeEvent=true, callback, cancels=0;
  const sandbox={
    tabla:{
      on(name,fn){assert.equal(name,'clipboardCopied');handler=fn;},
      off(name,fn){assert.equal(name,'clipboardCopied');assert.equal(fn,handler);handler=undefined;},
      copyToClipboard(rows){assert.equal(rows,'all');if(nativeEvent)handler();}
    },
    localStorage:{getItem:()=>lang},
    setTimeout(fn,delay){assert.equal(delay,1800);callback=fn;return 17;},
    clearTimeout(handle){if(handle===17)cancels++;}
  };
  const run=vm.runInNewContext(copy+';copiarTabla',sandbox);
  run(button);
  assert.equal(button.textContent,'Copied ✓');
  assert.equal(handler,undefined);
  lang='es';nativeEvent=false;
  run(button);
  assert.equal(button.textContent,'No se pudo copiar');
  assert.equal(handler,undefined);
  assert.equal(cancels,1);
  callback();
  assert.equal(button.textContent,'Copiar');
});
