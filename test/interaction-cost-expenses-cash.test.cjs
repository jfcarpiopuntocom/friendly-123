'use strict';
const {setImmediate:nextTurn}=require('node:timers/promises');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const read=require('../docs/core/business-read-model.js');
const auditScope={};
new Function('globalThis',fs.readFileSync(path.join(root,'docs/core/sales-audit.js'),'utf8'))(auditScope);
const salesAudit=auditScope.OCSalesAudit;

for(const artifact of ['src/app/app-inline-01.js','docs/app-inline-01.min.js']){
  test(artifact+' counts each cash payment identity once and requires complete inputs',async()=>{
    const source=fs.readFileSync(path.join(root,artifact),'utf8');
    const start=source.indexOf('function _contextoGastos()');
    const end=source.indexOf('async function registrarGasto(',start);
    assert.ok(start>=0&&end>start);
    const run=async ({payments,failSales=false,role='dueno',sales}={})=>{
      const now=new Date(),ts=now.getTime(),fecha=now.toISOString();
      const sale={id:'cash',fecha,precioUnit:10,costoUnit:5,cantidad:2,info:{formaPago:'efectivo'}};
      const payment={id:'f1',tipo:'cartera_abono',ts,datos:{clienteId:'c1',monto:10,opId:'payment-1',motivo:'abono'}};
      const expense={id:'e1',fecha,categoria:'rent',concepto:'Synthetic expense',monto:5};
      const gastos=[expense], ventas=sales===undefined?[sale]:sales;
      const ui={gastosResumen:{innerHTML:''}};
      const calls=[];
      const window={addEventListener(){},OCSalesAudit:salesAudit,OCBusinessReadModel:read,OCAuth:{rolActual:()=>role},AMG:{Hechos:{
        async todos(type){calls.push(type);return payments===undefined?[payment]:payments(payment);}
      }}};
      const reply=(data,ok=true)=>({ok,json:async()=>data});
      const fetch=async url=>{
        calls.push(url);
        if(url==='/api/reporting/corte') return failSales?reply({},false):reply({schema:1,ventas,gastos,ajustesComision:[]});
        if(url==='/api/gastos') return reply({gastos});
        if(url==='/api/ventas/todas') return failSales?reply({},false):reply(ventas);
        throw new Error('Unexpected request '+url);
      };
      const doc={getElementById:id=>ui[id]||null};
      const fn=new Function('window','document','localStorage','fetch','API','fmtMoney','escHtml','gastoCatLabel','fechaGastoVisible','argHtml',
        'let _gastoCatFiltro="",_gastosCache,_revisionGastos=0;'+source.slice(start,end)+';return cargarGastos;')(
        window,doc,{getItem:k=>k==='f123_timezone'?'UTC':'en'},fetch,'/api',x=>'$'+x.toFixed(2),String,String,String,JSON.stringify);
      await fn();
      const value=ui.gastosResumen.innerHTML.match(/Money received this month \(paid sales \+ payments on account\)<\/div>\s*<div[^>]*>([^<]+)/)?.[1];
      return {value,calls};
    };
    assert.equal((await run()).value,'$30.00');
    assert.equal((await run({payments:p=>[p,{...p,id:'f2',datos:{payload:p.datos}}]})).value,'$30.00');
    assert.equal((await run({payments:p=>[p,{...p,id:'f2',datos:{...p.datos,opId:'payment-2'}}]})).value,'$40.00');
    assert.equal((await run({payments:p=>[p,{...p,id:'f2',datos:{...p.datos,monto:11}}]})).value,'—');
    assert.equal((await run({payments:p=>[p,{...p,id:'f2',datos:{...p.datos,opId:'payment-2',motivo:'[for:synthetic]'}}]})).value,'$30.00');
    assert.equal((await run({failSales:true})).value,'—');
    assert.equal((await run({payments:()=>null})).value,'—');
    assert.equal((await run({sales:[],payments:()=>[]})).value,'$0.00');
    const result=await run();
    assert.equal(result.calls.filter(x=>x==='cartera_abono').length,1);
    assert.deepEqual(result.calls.filter(x=>x.includes('reporting/corte')),['/api/reporting/corte']);
  });
}

for(const artifact of ['src/app/app-inline-01.js','docs/app-inline-01.min.js']){
  test(artifact+' keeps the latest expense snapshot and changes category without another read',async()=>{
    const source=fs.readFileSync(path.join(root,artifact),'utf8');
    const start=source.indexOf('function _contextoGastos()');
    const end=source.indexOf('async function registrarGasto(',start);
    assert.ok(start>=0&&end>start);
    const listeners={}, buttons=[], requests=[], pending=[], finance=[];
    let role='dueno', store='first';
    const ui={
      listaGastos:{innerHTML:'',textContent:''},gastosResumen:{innerHTML:'',textContent:''},
      gastosPorCategoria:{innerHTML:'',textContent:'',querySelectorAll(){
        return ['rent','other',''].map(category=>({getAttribute:()=>category,addEventListener:(_,fn)=>{buttons.push(fn);}}));
      }}
    };
    const window={
      OCSalesAudit:salesAudit,OCBusinessReadModel:read,
      OCAuth:{rolActual:()=>role},OCTienda:{licenciaActual:()=>store},
      addEventListener(name,f){listeners[name]=f;},
      AMG:{Hechos:{async todos(type){finance.push(type);return [];}}},
      OCExpenseReceipt:{destinations(){}}
    };
    const fetch=url=>{
      requests.push(url);
      if(url==='/api/reporting/corte')return new Promise(resolve=>pending.push(label=>resolve({ok:true,json:async()=>({
        schema:1,ventas:[],ajustesComision:[],gastos:[
          {id:'rent',fecha:new Date().toISOString(),monto:3,concepto:label+' rent',categoria:'rent'},
          {id:'other',fecha:new Date().toISOString(),monto:5,concepto:label+' other',categoria:'other'}
        ]
      })})));
      if(url==='/api/ubicaciones')return Promise.resolve({ok:true,json:async()=>[]});
      throw new Error('Unexpected request '+url);
    };
    const fn=new Function('window','document','localStorage','fetch','API','fmtMoney','escHtml','gastoCatLabel','fechaGastoVisible','argHtml',
      'let _gastoCatFiltro="",_gastosCache,_revisionGastos=0;'+source.slice(start,end)+';return cargarGastos;')(
      window,{getElementById:id=>ui[id]||null},{getItem:()=> 'UTC'},fetch,'/api',x=>'$'+x.toFixed(2),String,String,String,JSON.stringify);
    const older=fn(),newer=fn();
    pending[1]('NEW');await newer;
    assert.match(ui.listaGastos.innerHTML,/NEW rent/);
    pending[0]('OLD');await older;
    assert.doesNotMatch(ui.listaGastos.innerHTML,/OLD/);
    const before=[...requests], beforeCash=[...finance];
    for(let i=0;i<5;i++)buttons.at(-3+(i%2))();
    await nextTurn();
    assert.deepEqual(requests,before);
    assert.deepEqual(finance,beforeCash);
    assert.match(ui.listaGastos.innerHTML,/NEW rent/);
    assert.doesNotMatch(ui.listaGastos.innerHTML,/NEW other/);

    const wrongStore=fn();store='second';pending[2]('WRONG STORE');await wrongStore;
    assert.doesNotMatch(ui.listaGastos.innerHTML,/WRONG STORE/);
    const wrongRole=fn();role='empleado';pending[3]('WRONG ROLE');await wrongRole;
    assert.doesNotMatch(ui.listaGastos.innerHTML,/WRONG ROLE/);
    role='dueno';
    const afterLogout=fn();listeners['oc-logout']();pending[4]('LOGGED OUT');await afterLogout;
    assert.doesNotMatch(ui.listaGastos.innerHTML,/LOGGED OUT/);
    assert.equal(ui.listaGastos.textContent,'');
  });
}
