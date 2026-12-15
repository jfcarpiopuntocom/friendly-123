// COMPARTIDO: utilidad generica identica en las 3 apps a proposito.
// device-identity.js — unified device ID (JFC 2026-07-28)
//
// Today there are 2 separate device-identity spaces that never talk to each
// other: amigable_device_id (sync-realtime.js) and oc_device_id
// (avanzado-extra.js / OCSync). Each generates its own random ID, so the
// same phone shows up as "2 different devices" depending on who asks — that
// makes any future correlation (e.g. "which device made this change" for
// location tracking) useless.
//
// This file does NOT touch sync-realtime.js or avanzado-extra.js — both
// keep reading their own localStorage key exactly as before, zero risk to
// sync that already works. All this does: on load, if an ID already exists
// under EITHER key, copy it into whichever key is missing, so both converge
// on the same value going forward. If NEITHER exists yet (brand-new device),
// generate one ID and seed both. Devices that already have two DIFFERENT
// values (diverged before this file existed) are left untouched — silently
// overwriting an already-established device ID could disrupt an in-flight
// sync session keyed on the old value.
(function () {
  var CLAVES = ["amigable_device_id", "oc_device_id"];
  function leer(clave) {
    try { return localStorage.getItem(clave) || null; } catch (_) { return null; }
  }
  function escribir(clave, valor) {
    try { localStorage.setItem(clave, valor); } catch (_) {}
  }
  function generar() {
    var c = globalThis.crypto;
    if (c && c.randomUUID) return c.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (ch) {
      var r = (Math.random() * 16) | 0, v = ch === "x" ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }
  var existente = null;
  for (var i = 0; i < CLAVES.length; i++) {
    var v = leer(CLAVES[i]);
    if (v) { existente = v; break; }
  }
  var canonico = existente || generar();
  for (var j = 0; j < CLAVES.length; j++) {
    if (!leer(CLAVES[j])) escribir(CLAVES[j], canonico);
  }
  window.OCDeviceId = canonico;

  // #32 Idle Auto-Lock Helper (Ola J): pauses while F123MoneyLock is active.
  var _idle = { lastActivity: Date.now(), timeoutMs: 0, locked: false, cbs: [] };
  window.F123IdleLock = {
    configure: function (ms) { _idle.timeoutMs = Math.max(0, Number(ms) || 0); },
    touch: function (nowMs) { _idle.lastActivity = Number(nowMs) || Date.now(); _idle.locked = false; },
    onLock: function (fn) { if (typeof fn === "function") _idle.cbs.push(fn); },
    check: function (nowMs) {
      if (_idle.timeoutMs <= 0 || _idle.locked) return _idle.locked;
      try { if (window.F123MoneyLock && window.F123MoneyLock.isLocked && window.F123MoneyLock.isLocked()) return false; } catch (_) {}
      var now = Number(nowMs) || Date.now();
      if ((now - _idle.lastActivity) >= _idle.timeoutMs) {
        _idle.locked = true;
        for (var k = 0; k < _idle.cbs.length; k++) { try { _idle.cbs[k](); } catch (_) {} }
        return true;
      }
      return false;
    },
    isLocked: function () { return _idle.locked; }
  };

  // #42 Optimistic State Scent Helper (Ola J): pending/confirmed/failed tracking with rollback.
  var _ops = Object.create(null);
  window.F123OptimisticScent = {
    begin: function (id, label, rollbackFn) {
      var key = String(id || ("op_" + Date.now()));
      _ops[key] = { id: key, label: String(label || ""), status: "saving", ts: Date.now(), rollback: typeof rollbackFn === "function" ? rollbackFn : null };
      return _ops[key];
    },
    confirm: function (id) {
      var op = _ops[String(id || "")];
      if (!op) return null;
      op.status = "saved"; op.rollback = null; op.confirmedAt = Date.now();
      return op;
    },
    fail: function (id, reason) {
      var op = _ops[String(id || "")];
      if (!op) return null;
      op.status = "retry_needed"; op.reason = String(reason || "error");
      if (op.rollback) { try { op.rollback(op.reason); } catch (_) {} op.rollback = null; }
      return op;
    },
    pendingCount: function () {
      var n = 0, ks = Object.keys(_ops);
      for (var k = 0; k < ks.length; k++) if (_ops[ks[k]].status === "saving") n++;
      return n;
    },
    get: function (id) { return _ops[String(id || "")] || null; }
  };

  // #50 Long-Task & Memory Drift Watchdog (Ola J): bounded perf telemetry without blocking UI.
  var _pw = { longTasks: 0, maxTaskMs: 0, samples: [] };
  function _recTask(ms) {
    ms = Number(ms) || 0;
    if (ms >= 50) {
      _pw.longTasks++;
      if (ms > _pw.maxTaskMs) _pw.maxTaskMs = Math.round(ms);
      try { if (ms >= 200 && window.F123Diag && window.F123Diag.record) window.F123Diag.record("LONG_TASK", { ms: Math.round(ms) }); } catch (_) {}
    }
  }
  function _sampleMem() {
    var usedMB = null, limitMB = null;
    try {
      if (typeof performance !== "undefined" && performance && performance.memory) {
        usedMB = Math.round(performance.memory.usedJSHeapSize / 1048576);
        limitMB = Math.round(performance.memory.jsHeapSizeLimit / 1048576);
      }
    } catch (_) {}
    var s = { ts: Date.now(), usedMB: usedMB, limitMB: limitMB };
    _pw.samples.push(s);
    if (_pw.samples.length > 20) _pw.samples.shift();
    return s;
  }
  try {
    if (typeof PerformanceObserver === "function") {
      var po = new PerformanceObserver(function (list) {
        var es = list && list.getEntries ? list.getEntries() : [];
        for (var i = 0; i < es.length; i++) _recTask(es[i] && es[i].duration);
      });
      po.observe({ entryTypes: ["longtask"] });
    }
  } catch (_) {}
  window.F123PerfWatchdog = {
    recordTask: _recTask,
    sampleMemory: _sampleMem,
    stats: function () { return { longTasks: _pw.longTasks, maxTaskMs: _pw.maxTaskMs, samples: _pw.samples.slice() }; }
  };
  // #15 Sync Conflict Evidence Collector (Ola K): bounded ring buffer, zero silent loss.
  var _conflicts = [];
  window.F123ConflictScent = {
    record: function (entity, id, localRev, remoteRev, resolution) {
      var entry = { ts: Date.now(), entity: String(entity || "unknown"), id: String(id || ""), localRev: String(localRev || ""), remoteRev: String(remoteRev || ""), resolution: String(resolution || "kept") };
      _conflicts.push(entry);
      if (_conflicts.length > 50) _conflicts.shift();
      try { if (window.F123Diag && window.F123Diag.record) window.F123Diag.record("SYNC_CONFLICT", { entity: entry.entity, resolution: entry.resolution }); } catch (_) {}
      return entry;
    },
    list: function () { return _conflicts.slice(); },
    count: function () { return _conflicts.length; },
    clear: function () { _conflicts.length = 0; }
  };
})();
