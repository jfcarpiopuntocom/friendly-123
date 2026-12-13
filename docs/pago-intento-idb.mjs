function equalJSON(a,b){
 if(a===b)return true;
 if(a===null||b===null||typeof a!=='object'||typeof b!=='object')return false;
 if(Array.isArray(a)!==Array.isArray(b))return false;
 if(Array.isArray(a))return a.length===b.length&&a.every((v,i)=>equalJSON(v,b[i]));
 const ak=Object.keys(a),bk=Object.keys(b);
 return ak.length===bk.length&&ak.every(k=>Object.hasOwn(b,k)&&equalJSON(a[k],b[k]));
}
// P0 idiomARTE · Belén Safari credit payment intent journal (QA-only source).
// Atomic IndexedDB receipt references, NOT a payment executor or ACK authority.
// Caller supplies SHA-256 namespace for the active business; never a raw PIN.
const DB_NAME='f123_payment_intents_v1';
const STORE='intents';
function idbError(message,code){
  const err=new Error(message);
  if(code)err.code=code;
  return err;
}
function ensureText(value,label,max=160) {
  if(typeof value!=='string'||!value.length||value.length>max||
     value.trim()!==value||/[\u0000-\u001f\u007f]/.test(value))
    throw new TypeError('Invalid '+label);
  return value;
}
function safeValue(value){
  if(!value||typeof value!=='object'||Array.isArray(value))
    throw new TypeError('Invalid payment intent');
  ensureText(value.opId,'opId');
  const encoded=JSON.stringify(value);
  if(!encoded||new TextEncoder().encode(encoded).byteLength>128*1024)
    throw new TypeError('Invalid payment intent size');
  const clone=JSON.parse(encoded);
  if(clone.opId!==value.opId) throw new TypeError('Invalid opId');
  return clone;
}
function clone(value){return value==null?null:JSON.parse(JSON.stringify(value));}
export function createPaymentIntentStore({indexedDB,namespace}={}){
  if(!indexedDB||typeof indexedDB.open!=='function')
    throw new TypeError('IndexedDB is required for durable intents');
  if(!/^[a-f0-9]{64}$/.test(namespace||''))
    throw new TypeError('SHA-256 business namespace required');
  function key({kind,clientId}){
    if(!['payment','allocation','credit','credit-plan'].includes(kind))throw new TypeError('Invalid intent kind');
    return JSON.stringify([namespace,ensureText(clientId,'clientId') ,kind]);
  }
  function open(){
    return new Promise((resolve,reject)=>{
      let req, settled=false, timer;
      const finish=(error,db)=>{
        if(settled){try{db?.close();}catch(_){}return;}
        settled=true;clearTimeout(timer);
        if(error)reject(error);else resolve(db);
      };
      try{req=indexedDB.open(DB_NAME,1);}catch(error){finish(error);return;}
      // Opening a connection has not started the payment transaction.
      // A lost terminal event must not strand the receipt intent indefinitely.
      timer=setTimeout(()=>finish(idbError('Payment intent IndexedDB open timeout','F123_IDB_OPEN_TIMEOUT')),8000);
      req.onupgradeneeded=()=>{
        if(settled){try{req.transaction.abort();}catch(_){}return;}
        try{
          if(!req.result.objectStoreNames.contains(STORE))
            req.result.createObjectStore(STORE,{keyPath:'key'});
        }catch(error){try{req.transaction.abort();}catch(_){}finish(error);}
      };
      req.onsuccess=()=>finish(null,req.result);
      req.onerror=()=>finish(req.error||idbError('Payment intent persistence unavailable','F123_IDB_UNAVAILABLE'));
      req.onblocked=()=>finish(idbError('Payment intent IndexedDB blocked','F123_IDB_BLOCKED'));
    });
  }
  async function transact(mode,run){
    const db=await open();
    try{
      return await new Promise((resolve,reject)=>{
        let tx,output=null,failure=null,settled=false,txTimer;
        const done=(err,val)=>{
          if(settled)return;
          settled=true;clearTimeout(txTimer);
          if(err)reject(err);else resolve(val);
        };
        try{tx=db.transaction(STORE,mode);}catch(error){done(error);return;}
        txTimer=setTimeout(()=>{
          failure=idbError('Payment intent transaction timeout','F123_IDB_TX_TIMEOUT');
          try{tx.abort();}catch(_){}
          done(failure);
        },15000);
        tx.oncomplete=()=>done(null,clone(output));
        tx.onabort=()=>done(failure||tx.error||idbError('Payment intent transaction aborted','F123_IDB_TX_ABORTED'));
        tx.onerror=()=>{}; // abort is canonical failure signal; never return false success
        try{
          const store=tx.objectStore(STORE);
          run(store,result=>{output=result},err=>{
            failure=err;
            try{tx.abort();}catch(error){done(error);}
          });
        }catch(error){
          failure=error;try{tx.abort();}catch(_){done(error);}
        }
      });
    }finally{db.close();}
  }
  // A separate generation record preserves the existing intent schema so old
  // readers can still see a missing intent after an acknowledged payment.
  function generationKey(k){return k+':generation';}
  function generationOf(row){
    if(!row)return 0;
    if(!Number.isSafeInteger(row.generation)||row.generation<0)
      throw new Error('Invalid payment intent generation');
    return row.generation;
  }
  const api={
    async observe(params){
      const k=key(params);
      return transact('readonly',(store,result,fail)=>{
        const req=store.get(k);
        req.onsuccess=()=>{
          const gen=store.get(generationKey(k));
          gen.onsuccess=()=>{
            try{
              const snapshot={value:req.result?req.result.value:null,generation:generationOf(gen.result)};
              if(params.kind!=='credit'||!params.includePlan)return result(snapshot);
              const shadow=store.get(key({clientId:params.clientId,kind:'credit-plan'}));
              shadow.onsuccess=()=>result({...snapshot,plan:shadow.result?shadow.result.value:null});
              shadow.onerror=()=>fail(shadow.error||new Error('Credit plan read failed'));
            }
            catch(error){fail(error);}
          };
          gen.onerror=()=>fail(gen.error||new Error('Payment generation read failed'));
        };
        req.onerror=()=>fail(req.error||new Error('Payment intent read failed'));
      });
    },
    async get(params){
      const k=key(params);
      return transact('readonly',(store,result,fail)=>{
        const req=store.get(k);
        req.onsuccess=()=>result(req.result?req.result.value:null);
        req.onerror=()=>fail(req.error||new Error('Payment intent read failed'));
      });
    },
    async putIfAbsent(params){
      const k=key(params),value=safeValue(params.value);
      return transact('readwrite',(store,result,fail)=>{
        const req=store.get(k);
        req.onsuccess=()=>{
          const existing=req.result;
          if(existing){
            if(existing.value.opId!==value.opId||
                !equalJSON(existing.value,value)){
              fail(idbError('Payment intent conflict: original opId must be resumed','F123_IDB_CONFLICT'));return;
            }
            result({created:false,value:existing.value});return;
          }
          const gen=store.get(generationKey(k));
          gen.onsuccess=()=>{
            try{
              if(params.expectedGeneration!==undefined&&generationOf(gen.result)!==params.expectedGeneration){
                fail(idbError('Payment intent conflict: earlier intent was already confirmed; review original receipt','F123_IDB_STALE_GEN'));return;
              }
              const insert=()=>{
                const insertCredit=()=>{
                  const put=store.add({key:k,value});
                  put.onsuccess=()=>result({created:true,value});
                  put.onerror=()=>fail(put.error||idbError('Payment intent write failed','F123_IDB_WRITE_FAILED'));
                };
                // Legacy versions may retire the credit without understanding
                // its plan. Keep an independent copy in this same transaction.
                if(params.kind==='credit'){
                  const shadowKey=key({kind:'credit-plan',clientId:params.clientId});
                  const shadow=store.get(shadowKey);
                  shadow.onerror=()=>fail(shadow.error||idbError('Payment plan recovery read failed','F123_IDB_PLAN_READ_FAILED'));
                  shadow.onsuccess=()=>{
                    if(shadow.result){fail(idbError('Payment plan needs reconciliation','F123_IDB_PLAN_RECONCILE'));return;}
                    if(value.planAcordado){
                      const saved=store.add({key:shadowKey,value});
                      saved.onerror=()=>fail(saved.error||new Error('Payment plan recovery write failed'));
                      saved.onsuccess=insertCredit;
                    }else insertCredit();
                  };
                }else insertCredit();
              };
              // A new allocation must be based on the payment generation
              // observed when its modal opened, in this same transaction.
              if(params.kind==='allocation'&&value.paymentGeneration!==undefined){
                const pg=store.get(generationKey(key({kind:'payment',clientId:params.clientId})));
                pg.onerror=()=>fail(pg.error||new Error('Payment generation read failed'));
                pg.onsuccess=()=>{
                  try{
                    if(!Number.isSafeInteger(value.paymentGeneration)||value.paymentGeneration<0||
                        generationOf(pg.result)!==value.paymentGeneration){
                      fail(new Error('Payment intent conflict: stale payment observation'));return;
                    }
                    insert();
                  }catch(error){fail(error);}
                };
              }else insert();
            }catch(error){fail(error);}
          };
          gen.onerror=()=>fail(gen.error||new Error('Payment generation read failed'));
        };
        req.onerror=()=>fail(req.error||new Error('Payment intent read failed'));
      });
    },
    async replaceIfOp(params){
      const k=key(params),value=safeValue(params.value);
      ensureText(params.expectedOpId,'expected opId');
      if(value.opId!==params.expectedOpId)
        throw new Error('Payment intent conflict: wrong original opId');
      return transact('readwrite',(store,result,fail)=>{
        const req=store.get(k);
        req.onsuccess=()=>{
          if(!req.result){result({updated:false,value:null});return;}
          if(req.result.value.opId!==params.expectedOpId){
            fail(new Error('Payment intent conflict: original opId differs'));return;
          }
          // A receipt is monotonic: a stale tab must not erase or change a
          // business-confirmed abonoId, nor silently mutate its allocation.
          const previous=req.result.value;
          const invariant=(x)=>Object.fromEntries(Object.entries(x).filter(([k])=>k!=='abonoId'));
          if(!equalJSON(invariant(previous),invariant(value)) ||
             (previous.abonoId && previous.abonoId!==value.abonoId)){
            fail(new Error('Payment intent conflict: receipt or allocation changed'));return;
          }
          const put=store.put({key:k,value});
          put.onsuccess=()=>result({updated:true,value});
          put.onerror=()=>fail(put.error||new Error('Payment intent update failed'));
        };
        req.onerror=()=>fail(req.error||new Error('Payment intent read failed'));
      });
    },
    // Recovery is deliberately narrower than deletion: a payment and an
    // unconfirmed allocation with the SAME payment opId but different amounts.
    // Archive the rejected intent and advance its generation atomically.
    async archiveIncompatibleAllocation({clientId,payment,allocation}){
      const p=safeValue(payment),a=safeValue(allocation);
      const pc=Math.round(Number(p.monto)*100),ac=Math.round(Number(a.monto)*100);
      if(a.abonoId || a.paymentOpId!==p.opId || !Number.isSafeInteger(pc) ||
         !Number.isSafeInteger(ac) || pc<=0 || ac<=0 || pc===ac)
        throw new Error('Not an incompatible unconfirmed allocation');
      const pk=key({clientId,kind:'payment'}),ak=key({clientId,kind:'allocation'});
      return transact('readwrite',(store,result,fail)=>{
        const pr=store.get(pk);
        pr.onerror=()=>fail(pr.error);
        pr.onsuccess=()=>{
          const ar=store.get(ak);
          ar.onerror=()=>fail(ar.error);
          ar.onsuccess=()=>{
            if(!pr.result || !ar.result ||
               !equalJSON(pr.result.value,p) ||
               !equalJSON(ar.result.value,a)){
              fail(new Error('Original payment or allocation changed'));return;
            }
            const gen=store.get(generationKey(ak));
            gen.onerror=()=>fail(gen.error);
            gen.onsuccess=()=>{
              try{
                const generation=generationOf(gen.result)+1;
                if(!Number.isSafeInteger(generation))throw new Error('Payment generation overflow');
                const archive=store.add({key:ak+':incompatible:'+generation,value:a,
                  reason:'amount-mismatch',generation});
                archive.onerror=()=>fail(archive.error);
                archive.onsuccess=()=>{
                  const mark=store.put({key:generationKey(ak),generation});
                  mark.onerror=()=>fail(mark.error);
                  mark.onsuccess=()=>{
                    const del=store.delete(ak);
                    del.onerror=()=>fail(del.error);
                    del.onsuccess=()=>result(true);
                  };
                };
              }catch(error){fail(error);}
            };
          };
        };
      });
    },
    async listPending(){
      const prefix='['+JSON.stringify(namespace)+',';
      const validKinds=new Set(['payment','allocation','credit','credit-plan']);
      return transact('readonly',(store,result,fail)=>{
        const out=[];
        const req=store.openCursor();
        req.onerror=()=>fail(req.error||idbError('Payment intent scan failed','F123_IDB_SCAN_FAILED'));
        req.onsuccess=()=>{
          const cursor=req.result;
          if(!cursor){result(out);return;}
          try{
            const k=cursor.key;
            if(typeof k==='string'&&k.startsWith(prefix)&&k.endsWith(']')){
              const parsed=JSON.parse(k);
              if(Array.isArray(parsed)&&parsed.length===3&&parsed[0]===namespace&&
                 typeof parsed[1]==='string'&&validKinds.has(parsed[2])&&
                 cursor.value&&cursor.value.value){
                out.push({clientId:parsed[1],kind:parsed[2],value:cursor.value.value});
              }
            }
          }catch(_){}
          cursor.continue();
        };
      });
    },
    async archiveConflictingPlan({clientId,expectedOpId,reason}={}){
      const k=key({clientId,kind:'credit-plan'});
      ensureText(expectedOpId,'expected opId');
      const why=typeof reason==='string'&&reason.trim()?reason.trim().slice(0,80):'plan-conflict';
      return transact('readwrite',(store,result,fail)=>{
        const req=store.get(k);
        req.onerror=()=>fail(req.error||idbError('Payment plan read failed','F123_IDB_PLAN_READ_FAILED'));
        req.onsuccess=()=>{
          if(!req.result){result(false);return;}
          if(req.result.value.opId!==expectedOpId){
            fail(idbError('Payment plan conflict: original opId differs','F123_IDB_CONFLICT'));return;
          }
          const gen=store.get(generationKey(k));
          gen.onerror=()=>fail(gen.error||idbError('Payment generation read failed','F123_IDB_GEN_READ_FAILED'));
          gen.onsuccess=()=>{
            try{
              const generation=generationOf(gen.result)+1;
              if(!Number.isSafeInteger(generation))throw new Error('Payment generation overflow');
              const archive=store.add({key:k+':conflict:'+generation,value:req.result.value,
                reason:why,generation,archivedAt:new Date().toISOString()});
              archive.onerror=()=>fail(archive.error||idbError('Payment plan archive failed','F123_IDB_ARCHIVE_FAILED'));
              archive.onsuccess=()=>{
                const mark=store.put({key:generationKey(k),generation});
                mark.onerror=()=>fail(mark.error||idbError('Payment generation write failed','F123_IDB_GEN_WRITE_FAILED'));
                mark.onsuccess=()=>{
                  const del=store.delete(k);
                  del.onerror=()=>fail(del.error||idbError('Payment plan delete failed','F123_IDB_DELETE_FAILED'));
                  del.onsuccess=()=>result(true);
                };
              };
            }catch(error){fail(error);}
          };
        };
      });
    },
    async removeIfOp(params){
      const k=key(params);
      ensureText(params.expectedOpId,'expected opId');
      if(params.confirmedReceipt!==undefined){
        if(params.kind!=='payment')throw new Error('Invalid receipt handoff kind');
        ensureText(params.confirmedReceipt,'confirmed receipt');
      }
      return transact('readwrite',(store,result,fail)=>{
        const req=store.get(k);
        req.onsuccess=()=>{
          if(!req.result){result(false);return;}
          if(req.result.value.opId!==params.expectedOpId){
            fail(new Error('Payment intent conflict: cannot delete newer opId'));return;
          }
          const retire=()=>{
          const gen=store.get(generationKey(k));
          gen.onsuccess=()=>{
            try{
              const generation=generationOf(gen.result)+1;
              if(!Number.isSafeInteger(generation))throw new Error('Payment generation overflow');
              const mark=store.put({key:generationKey(k),generation});
              mark.onsuccess=()=>{
                const del=store.delete(k);
                del.onsuccess=()=>result(true);
                del.onerror=()=>fail(del.error||new Error('Payment intent delete failed'));
              };
              mark.onerror=()=>fail(mark.error||new Error('Payment generation write failed'));
            }catch(error){fail(error);}
          };
          gen.onerror=()=>fail(gen.error||new Error('Payment generation read failed'));
          };
          // The ACK and retirement must not strand an allocation that adopted
          // this exact payment. Transfer its receipt in the SAME transaction.
          if(params.confirmedReceipt!==undefined){
            const ak=key({kind:'allocation',clientId:params.clientId}), ar=store.get(ak);
            ar.onerror=()=>fail(ar.error);
            ar.onsuccess=()=>{
              try{
                const a=ar.result?.value,p=req.result.value;
                if(!a||a.paymentOpId!==p.opId){retire();return;}
                if(a.monto!==p.monto||a.motivo!==p.motivo||
                   (a.abonoId&&a.abonoId!==params.confirmedReceipt)){
                  fail(new Error('Payment intent conflict: adopted receipt does not match'));return;
                }
                const put=store.put({key:ak,value:{...a,abonoId:params.confirmedReceipt}});
                put.onerror=()=>fail(put.error);put.onsuccess=retire;
              }catch(error){fail(error);}
            };
          }else if(params.onlyUnsent===true&&params.kind==='allocation'){
            const pr=store.get(key({kind:'payment',clientId:params.clientId}));
            pr.onerror=()=>fail(pr.error);pr.onsuccess=()=>{
              if(req.result.value.abonoId||pr.result){fail(new Error('Payment intent conflict: allocation may have been paid'));return;}
              retire();
            };
          }else retire();
        };
        req.onerror=()=>fail(req.error||new Error('Payment intent read failed'));
      });
    }
  };
  return Object.freeze(api);
}
