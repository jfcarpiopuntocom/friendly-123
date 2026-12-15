// License-only Owner PIN authority. Phase 1 discovers existing device claims.
// Phase 2 requires two explicit JFC actions. Never stores notebook/business data.
const enc=new TextEncoder();
const LICENSE=/^F123-[A-Z0-9*~$=-]{8,34}$/;
const PIN=/^\d{3}$/;
const RESERVED=new Set(["456","789"]);
const WINDOW=15*60*1000,MAX=10,REPORT_INTERVAL=86400000,REPORT_CHANGE_INTERVAL=15*60*1000,PROPOSAL_TTL=15*60*1000;
function cleanLicense(v){const s=String(v||"").trim().toUpperCase();if(!LICENSE.test(s))throw Error("invalid license");return s}
function cleanPin(v){if(typeof v!=="string"||!PIN.test(v)||RESERVED.has(v))throw Error("invalid PIN");return v}
function rev(v){if(!Number.isSafeInteger(v)||v<0)throw Error("revision required");return v}
function equal(a,b){if(typeof a!=="string"||typeof b!=="string"||a.length!==64||b.length!==64)return false;let d=0;for(let i=0;i<64;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0}
async function mac(secret,license,pin){if(typeof secret!=="string"||secret.length<32)throw Error("PIN_PEPPER missing");const key=await crypto.subtle.importKey("raw",enc.encode("f123-pin-owner-v1:"+secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);const digest=await crypto.subtle.sign("HMAC",key,enc.encode(license+"\n"+pin));return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("")}
function pub(r,p,observations,registeredIds){
 const entries=Object.entries(observations?.devices||{}).sort((a,b)=>(a[1].at||0)-(b[1].at||0));
 const groups=new Map();
 const devices=entries.map(([id,value])=>{
  if(!groups.has(value.fingerprint))groups.set(value.fingerprint,String.fromCharCode(65+groups.size));
  return {deviceSuffix:id.slice(-8),pinGroup:groups.get(value.fingerprint),reportedAt:value.at,verified:false};
 });
 return {
  configured:!!r,phase:r?"enforced":"collecting",revision:r?.revision??0,
  changedAt:r?.changedAt??null,changedBy:r?.changedBy??null,
  pendingRevision:p?.revision??null,pendingAt:p?.createdAt??null,
  observedDevices:entries.length,conflictingReports:groups.size>1,deviceReports:devices,
  registeredDevices:Array.isArray(registeredIds)?registeredIds.length:null,
  censusComplete:censusMatches(registeredIds,observations),
  // Only anonymous group labels and ID suffixes are returned to master admin.
  // Report provenance is client-asserted, never cryptographic proof of ownership.
  reportsVerified:false
 };
}
// The client UI's count is never authorization. Require the exact server
// registry cohort before a stage or activation can supersede real client PINs.
function censusMatches(ids,observed) {
 if(!Array.isArray(ids)||ids.length===0||ids.length>60||
    !observed||!observed.devices)return false;
 const unique=new Set(ids);
 if(unique.size!==ids.length ||
    [...unique].some(id=>typeof id!=="string"||!/^[a-zA-Z0-9_-]{6,120}$/.test(id)))return false;
 const reported=Object.keys(observed.devices);
 return reported.length===unique.size&&reported.every(id=>unique.has(id));
}
export function pinAuthority(storage,secret,clock=Date.now){
 if(!storage||typeof storage.transaction!=="function")throw Error("transactional storage required");
 const key=l=>"pin-owner:"+l,limit=l=>"pin-owner-attempts:"+l,report=l=>"pin-owner-observed:"+l,proposal=l=>"pin-owner-proposal:"+l;
 async function status(license,registeredIds){const l=cleanLicense(license);return pub(await storage.get(key(l)),await storage.get(proposal(l)),await storage.get(report(l)),registeredIds)}
 /* TRANSITION (JFC 2026-11-03, literal): «el mas reciente admin u owner del negocio ... esto es para absorberles y luego
    sellar lo que YA TIENEN ... y centralizarlo GOING FORWARD en mi panel privado». A device-reported Owner PIN with the
    time of its last explicit change by owner/admin (pinTs) seals the license ONCE. v655 (Codex audit 2026-11-03): a sealed
    PIN is never replaced by a report or a login claiming a newer time (no proof of the current PIN); later changes go
    through the authenticated rotation (needs the current PIN) or JFC's panel. 456/789 never reach here (cleanPin).
    Reports without pinTs (older shells) are only observed, never sealed. */
 async function absorb(tx,l,fingerprint,pinTs,now){
  const ts=Number(pinTs);
  if(!Number.isSafeInteger(ts)||ts<=0||ts>now+300000)return null;
  const prior=await tx.get(key(l));
  /* 2026-11-04 (debug S1a/S4/S7a; JFC literal «el mas reciente admin u owner del negocio»): while the PIN still comes from
     absorption, a report of a MORE RECENT change (newer pinTs) replaces it, so arrival order no longer decides. A PIN set
     by JFC's panel or by the authenticated rotation is never replaced by a report. Known risk (Codex v655): a registered
     device can claim a newer change without proving the old PIN; JFC's panel always overrides. */
  if(prior&&(prior.changedBy!=="absorbed"||!(ts>Number(prior.pinTs))||equal(prior.fingerprint,fingerprint)))return null;
  const sealed={v:1,revision:(prior?.revision||0)+1,fingerprint,changedAt:now,changedBy:"absorbed",pinTs:ts};
  await tx.put(key(l),sealed);await tx.delete(limit(l));await tx.delete(proposal(l));
  return sealed;
 }
 async function reportExisting(license,instanceId,pin,pinTs){
  const l=cleanLicense(license),p=cleanPin(pin);
  if(!/^[A-Za-z0-9_-]{6,120}$/.test(String(instanceId||"")))throw Error("invalid device");
  const fingerprint=await mac(secret,l,p);
  return storage.transaction(async tx=>{
   const now=clock(),obs=await tx.get(report(l))||{devices:{}};
   const prior=Object.prototype.hasOwnProperty.call(obs.devices,instanceId)?obs.devices[instanceId]:undefined;
   // One daily refresh for unchanged credentials. A changed claim is allowed
   // only after a 15-minute cooldown to prevent quota storms and false census
   // churn if an unauthenticated client repeatedly reports alternate PINs.
   const elapsed=prior?now-Number(prior.at):Infinity;
   if(prior&&(!Number.isFinite(elapsed)||elapsed<0))
     return {ok:false,reason:"report-rate-limited"};
   // v655: sealing happens only on accepted reports (never on a rate-limited one).
   if(prior&&equal(prior.fingerprint,fingerprint)&&elapsed<REPORT_INTERVAL){
     await absorb(tx,l,fingerprint,pinTs,now);
     return {ok:true,observed:true,unchanged:true};
   }
   if(prior&&elapsed<REPORT_CHANGE_INTERVAL)
     return {ok:false,reason:"report-rate-limited"};
   if(!prior&&Object.keys(obs.devices).length>=60)return {ok:false,reason:"device-report-limit"};
   Object.defineProperty(obs.devices,instanceId,{value:{fingerprint,at:now,firstAt:prior?.firstAt||now,source:"client-reported"},enumerable:true,writable:true,configurable:true});
   // Pin a census generation so a new report after preparation invalidates
   // that pending activation. No customer PINs or notebook bytes are stored.
   obs.generation=(Number.isSafeInteger(obs.generation)&&obs.generation>=0?obs.generation:0)+1;
   await tx.put(report(l),obs);
   await absorb(tx,l,fingerprint,pinTs,now);
   return {ok:true,observed:true,unchanged:false};
  });
 }
 async function masterSet(license,pin,expectedRevision,registeredIds){
  const l=cleanLicense(license),p=cleanPin(pin),expected=rev(expectedRevision),fingerprint=await mac(secret,l,p);
  return storage.transaction(async tx=>{
   const prior=await tx.get(key(l)),current=prior?.revision??0,observed=await tx.get(report(l));
   if(current!==expected)return {ok:false,reason:"revision-conflict",...pub(prior,await tx.get(proposal(l)),observed,registeredIds)};
   // No device census gate (JFC 2026-11-03: devices are abandoned for weeks or only admins log in). The panel dictates.
   if(prior&&equal(prior.fingerprint,fingerprint)){
    // Explicitly returning to the current PIN cancels any stale proposal.
    await tx.delete(proposal(l));
    // v655 (Codex audit): JFC confirming an absorbed PIN makes it his panel's PIN.
    if(prior.changedBy==="absorbed"){const own={...prior,changedAt:clock(),changedBy:"JFC-panel"};await tx.put(key(l),own);return {ok:true,unchanged:true,...pub(own,null,observed,registeredIds)}}
    return {ok:true,unchanged:true,...pub(prior,null,observed,registeredIds)};
   }
   // A stage is NEVER an effective Owner PIN. It only creates an admin proposal.
   const staged={revision:current+1,fingerprint,createdAt:clock(),by:"JFC-panel",
    censusGeneration:Number.isSafeInteger(observed?.generation)?observed.generation:0};
   await tx.put(proposal(l),staged);
   return {ok:true,staged:true,...pub(prior,staged,observed,registeredIds)};
  });
 }
 async function masterActivate(license,pin,expectedRevision,registeredIds){
  const l=cleanLicense(license),p=cleanPin(pin),expected=rev(expectedRevision),fingerprint=await mac(secret,l,p);
  return storage.transaction(async tx=>{
   const prior=await tx.get(key(l)),current=prior?.revision??0;
   const staged=await tx.get(proposal(l)),observed=await tx.get(report(l));
   if(current!==expected)return {ok:false,reason:"revision-conflict",...pub(prior,staged,observed,registeredIds)};
   if(staged&&(clock()-staged.createdAt>PROPOSAL_TTL||clock()<staged.createdAt)){
    await tx.delete(proposal(l));
    return {ok:false,reason:"expired-proposal",...pub(prior,null,observed,registeredIds)};
   }
   if(!staged||staged.revision!==current+1||!equal(staged.fingerprint,fingerprint))
     return {ok:false,reason:"proposal-mismatch",...pub(prior,staged,observed,registeredIds)};
   const next={v:1,revision:staged.revision,fingerprint,changedAt:clock(),changedBy:"JFC-panel"};
   await tx.put(key(l),next);await tx.delete(proposal(l));await tx.delete(limit(l));
   return {ok:true,activated:true,...pub(next,null,observed,registeredIds)};
  });
 }
 async function verify(license,pin,rotation,pinTs){
  const l=cleanLicense(license),p=cleanPin(pin),candidate=await mac(secret,l,p);
  const next=rotation?await mac(secret,l,cleanPin(rotation.newPin)):null;
  const expected=rotation?rev(rotation.expectedRevision):null;
  return storage.transaction(async tx=>{
   const stored=await tx.get(key(l));if(!stored)return {ok:false,reason:"unconfigured"};
   const now=clock();
   // v655 (Codex audit 2026-11-03): a login never re-seals a PIN by claiming a newer change time.
   let guard=await tx.get(limit(l));
   if(!guard||!Number.isSafeInteger(guard.start)||now-guard.start>=WINDOW||now<guard.start)guard={start:now,attempts:0,lockedUntil:0};
   if(guard.lockedUntil>now)return {ok:false,reason:"rate-limited"};
   if(rotation&&expected!==stored.revision)return {ok:false,reason:"revision-conflict",revision:stored.revision};
   if(!equal(candidate,stored.fingerprint)){
    guard.attempts++;if(guard.attempts>=MAX)guard.lockedUntil=now+WINDOW;
    await tx.put(limit(l),guard);
    return {ok:false,reason:guard.lockedUntil>now?"rate-limited":"invalid-pin"};
   }
   await tx.delete(limit(l));
   if(!rotation)return {ok:true,revision:stored.revision};
   if(equal(next,stored.fingerprint))return {ok:true,unchanged:true,...pub(stored,null,null)};
   const newer={v:1,revision:stored.revision+1,fingerprint:next,changedAt:now,changedBy:"authenticated-owner"};
   await tx.put(key(l),newer);
   // Expire staged edits from older revisions; they must never revert this one.
   await tx.delete(proposal(l));
   return {ok:true,unchanged:false,...pub(newer,null,null)};
  });
 }
 return {status,reportExisting,masterSet,masterActivate,verify:(lic,pin,pinTs)=>verify(lic,pin,null,pinTs),rotate:(lic,pin,newPin,expectedRevision)=>verify(lic,pin,{newPin,expectedRevision})};
}
