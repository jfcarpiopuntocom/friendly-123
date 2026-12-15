/* Pure grouping over an immutable reporting cut; adapters supply periods and labels. */
(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? require('./business-read-model.js') : root.OCBusinessReadModel);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.OCFinanceProjection = api;
})(globalThis, function (RM) {
  'use strict';
  // Preserve every copy of an ID in every scope it touches, including deleted
  // and out-of-period copies: the core must see contradictory evidence.
  const ALL=Symbol('all scopes');
  function recordsByScope(records,scopeKey,multi=false) {
    const buckets=new Map();
    const put=(key,records)=>{
      if(key==null)return;
      let bucket=buckets.get(key);if(!bucket)buckets.set(key,bucket=[]);
      for(const v of records)bucket.push(v);
    };
    let extra=0;
    const {groups,anonymous}=RM.indexReceipts(records);
    function place(copies){
      if(!multi&&copies.length===1){put(scopeKey(copies[0]),copies);return true;}
      const keys=new Set();
      for(const v of copies){
        for(const key of multi?scopeKey(v):[scopeKey(v)]){
          if(key==null)continue;
          if(key===ALL){put(ALL,copies);return true;}
          keys.add(key);
          if(extra+(keys.size-1)*copies.length>records.length)return false;
        }
      }
      // Cap additional references under adversarial cross-scope conflicts.
      extra+=Math.max(0,keys.size-1)*copies.length;
      for(const key of keys)put(key,copies);
      return true;
    }
    for(const v of anonymous)if(!place([v]))return null;
    for(const g of groups.values())if(!place(g.repeats||[g.first]))return null;
    return buckets;
  }
  function build(input, events) {
    const groups = new Map();
    for (const sale of input.sales || []) {
      if (!sale || sale.borrado) continue;
      const key = events ? RM.eventKey(sale, input.zone) : sale.ubicacionId;
      if (!key) continue;
      if (!groups.has(key)) groups.set(key, {
        scope: events ? { eventKey: key } : { locationId: key },
        name: events ? (sale.eventoNombre || sale.productoNombre || '') + ' · ' + (sale.eventoFecha || '') : sale.ubicacionNombre || key
      });
    }
    for (const expense of input.expenses || []) {
      if (!expense || expense.borrado) continue;
      const eventId = expense.eventoId || expense.eventOccurrenceId || expense.ocurrenciaId;
      const key = events ? (expense.eventKey || (eventId ? 'id:' + eventId : null)) : expense.ubicacionId;
      if (!key || key === 'todas' || groups.has(key)) continue;
      groups.set(key, { scope: events ? { eventKey: key } : { locationId: key }, name: expense.eventoNombre || expense.ubicacionNombre || key });
    }
    const rows = [{ name: null, result: RM.businessResult(input) }];
    // Keep all copies of any receipt in scope, even historical sales. Empty
    // legacy IDs can alias anonymous facts in the adjustment resolver; fall back.
    let byScope=null;
    if(groups.size>1&&Array.isArray(input.sales)&&
      (input.adjustments==null||Array.isArray(input.adjustments)&&(!input.adjustments.length||!input.sales.some(v=>v&&v.id!=null&&String(v.id)==='')))){
      try{byScope=recordsByScope(input.sales,v=>events?RM.eventKey(v,input.zone):String(v.ubicacionId||''));}
      catch(error){
        // A skipped legacy record can reject eager scope coercion. Keep the original traversal.
        if(!(error instanceof TypeError))throw error;
      }
    }
    let expensesByScope=null;
    if(groups.size>1&&Array.isArray(input.expenses)){
      try{
        expensesByScope=recordsByScope(input.expenses,g=>{
          if(!events)return !g.ubicacionId||g.ubicacionId==='todas'?ALL:String(g.ubicacionId);
          const id=g.eventoId||g.eventOccurrenceId||g.ocurrenciaId;
          return (id?'id:'+String(id):g.eventKey)||ALL;
        });
      }catch(error){if(!(error instanceof TypeError))throw error;}
    }
    const general=expensesByScope&&expensesByScope.get(ALL)||[];
    // Adjustments inherit every possible scope of their referenced sale,
    // including deleted, historical and quarantined copies.
    let adjustmentsByScope=null;
    if(byScope&&Array.isArray(input.adjustments)&&input.adjustments.length){
      try{
        const scopes=new Map();
        for(const v of input.sales){
          if(!v||v.id==null)continue;
          const id=String(v.id),key=events?RM.eventKey(v,input.zone):String(v.ubicacionId||'');
          if(key==null)continue;
          let keys=scopes.get(id);if(!keys)scopes.set(id,keys=new Set());
          keys.add(key);
        }
        adjustmentsByScope=recordsByScope(input.adjustments,a=>scopes.get(String(a.ventaId||''))||[],true);
      }catch(error){if(!(error instanceof TypeError))throw error;}
    }
    for (const group of groups.values()) {
      const key=events?group.scope.eventKey:String(group.scope.locationId);
      const result = RM.businessResult({ ...input, ...(byScope?{sales:byScope.get(key)||[]}:{}), ...(expensesByScope?{expenses:general.concat(expensesByScope.get(key)||[])}:{}), ...(adjustmentsByScope?{adjustments:adjustmentsByScope.get(key)||[]}:{}), scope: group.scope });
      // Corrections can belong to a later period than the original sale. Conflicts
      // must remain visible as pending rows even when their IDs are quarantined.
      const pending = result.warnings.some(warning => ['conflicting-sale', 'conflicting-expense', 'conflicting-adjustment', 'unreconciled-commission-adjustment'].includes(warning));
      if (result.sourceIds.sales.length || result.sourceIds.adjustments.length || result.sourceIds.expenses.length && result.directExpensesCents !== 0 || pending) rows.push({ name: group.name, result });
    }
    return rows;
  }
  // D3 business-local realized earnings, O(sales) in the existing Worker.
  // An unknown cost or commission is NEVER interpreted as zero.
  const GROUPS={
    product:v=>[v.productoId,v.productoNombre],
    shelf:v=>[v.ubicacionId,v.ubicacionNombre],
    associate:v=>[v.asistenteId||v.promotoraId,v.asistenteNombre||v.promotoraNombre],
    customer:v=>[v.clienteId,v.clienteNombre],
    payment:v=>[v.formaPago,v.formaPago],
    channel:v=>[v.canalVenta,v.canalVenta],
    event:(v,z)=>[RM.eventKey(v,z),v.eventoNombre||v.nombreEvento]
  };
  function hour(iso,zone){
    const date=new Date(iso);
    if(!Number.isFinite(date.valueOf()))return null;
    return new Intl.DateTimeFormat('en-US',{timeZone:zone,hour:'2-digit',hourCycle:'h23'}).format(date);
  }
  function earnings(input={},by='product'){
    const zone=input.zone||'America/Guayaquil',period=input.period||{},groups=new Map();
    const within=date=>!!date&&(!period.from||date>=period.from)&&(!period.to||date<=period.to);
    const blank=(key,name)=>({key,name,units:0,netCents:0,costCents:0,commissionCents:0,
      profitCents:0,marginPct:null,salesWithoutCost:0});
    const total=blank(null,null);
    const add=(row,amounts,sign)=>{
      row.units=RM.sum([row.units,amounts.units===null?null:sign*amounts.units]);
      row.netCents=RM.accumulate(row.netCents,amounts.revenueCents===null?null:sign*amounts.revenueCents);
      row.costCents=RM.accumulate(row.costCents,amounts.costCents===null?null:sign*amounts.costCents);
      row.commissionCents=RM.accumulate(row.commissionCents,amounts.artistCents===null?null:sign*amounts.artistCents);
      const profit=amounts.houseCents===null||amounts.costCents===null
        ? null:RM.sum([amounts.houseCents,-amounts.costCents]);
      row.profitCents=RM.accumulate(row.profitCents,profit===null?null:sign*profit);
      if(amounts.costCents===null)row.salesWithoutCost++;
    };
    // Reuse the core's exact receipt evidence index before applying view filters.
    // Conflicting copies never certify the first arrival as financial truth.
    const {groups:receipts}=RM.indexReceipts(input.sales),conflicts=new Set(),seen=new Set();
    for(const [id,g] of receipts)if(RM.receiptConflict(g))conflicts.add(id);
    const invalidate=row=>{for(const k of ['units','netCents','costCents','commissionCents','profitCents'])row[k]=null;};
    for(const v of input.sales||[]){
      if(!v)continue;
      const id=v.id==null?'':String(v.id),conflicting=conflicts.has(id);
      if(!conflicting&&(v.borrado||v.anulada))continue;
      const d=RM.saleDay(v,zone);
      const returnDay=v.devuelta?RM.day(v.fechaDevolucion,zone):'';
      const signs=[within(d)?1:0,v.devuelta&&within(returnDay)?-1:0].filter(Boolean);
      if(!signs.length)continue;
      if(id&&!conflicting){if(seen.has(id))continue;seen.add(id);}
      let key,name;
      if(by==='weekday')key=name=d?new Date(d+'T12:00:00Z').getUTCDay():null;
      else if(by==='hour')key=name=hour(v.fecha,zone);
      else [key,name]=(GROUPS[by]||GROUPS.product)(v,zone);
      key=key===null||key===undefined||key===''?'—':String(key);
      if(!groups.has(key))groups.set(key,blank(key,name==null||name===''?key:name));
      if(conflicting){invalidate(total);invalidate(groups.get(key));continue;}
      const amounts=RM.saleAmounts(v);
      for(const sign of signs){add(groups.get(key),amounts,sign);add(total,amounts,sign);}
    }
    const rows=[total,...groups.values()];
    for(const row of rows){
      for(const k of ['netCents','costCents','commissionCents','profitCents'])row[k]=RM.seal(row[k]);
      row.marginPct=row.profitCents===null||row.netCents===null||
      row.netCents===0?null:Math.round(row.profitCents*1000/row.netCents)/10;
    }
    return rows;
  }
  // #6 Trial Balance Gate al Cierre del Dia (Ola I):
  // Verifies Total Sales === Cash + Transfer + Credit + Courtesy - Returns to the exact cent.
  function trialBalanceGate(cut) {
    const c = cut && typeof cut === 'object' ? cut : {};
    const toInt = (v) => (Number.isSafeInteger(v) ? v : Math.round(Number(v) || 0));
    const totalSalesCents = toInt(c.totalSalesCents);
    const cashCents = toInt(c.cashCents);
    const transferCents = toInt(c.transferCents);
    const creditCents = toInt(c.creditCents);
    const courtesyCents = toInt(c.courtesyCents);
    const returnsCents = toInt(c.returnsCents);
    const tenderNetCents = cashCents + transferCents + creditCents + courtesyCents - returnsCents;
    const diffCents = totalSalesCents - tenderNetCents;
    return {
      balanced: diffCents === 0,
      diffCents,
      totalSalesCents,
      tenderNetCents
    };
  }
  return { build, earnings, trialBalanceGate };
});
