// 工項進度登記 － 前端（GitHub Pages 靜態網頁）
// 資料一律在登入後由 Apps Script API 取得；網頁本身不含任何數量或單價。
(function () {
  'use strict';
  // 不允許被其他網站嵌入（GitHub Pages 無法設 frame-ancestors 標頭）
  if (window.top !== window.self) { document.documentElement.style.display = 'none'; try { window.top.location = window.self.location.href; } catch (e) { /* 忽略 */ } return; }

  // ================= 常數與工具 =================
  const CFG = window.APP_CONFIG || {};
  const CODE_FL = '代號層';
  const FLOORS = [CODE_FL, '筏基層', 'B3F', 'B2F', 'B1F', '1F', '2F', '3F', '4F', '5F', '6F', '7F', '8F', '9F', '10F', '11F', '屋突層'];
  const flIdx = f => { const i = FLOORS.indexOf(f); return i < 0 ? 99 : i; };
  const unitTxt = u => ({ M2: 'm²', M: 'm', m2: 'm²', m: 'm' }[u] || u);
  const cmpRid = (a, b) => String(a).localeCompare(String(b), 'zh-Hant', { numeric: true });
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const r2 = x => Math.round(x * 100) / 100;
  const clamp = v => { let n = Number(v); if (!isFinite(n)) n = 0; return r2(Math.max(0, Math.min(100, n))); };
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = crypto.getRandomValues(new Uint8Array(1))[0] & 15; return (c === 'x' ? r : (r & 3) | 8).toString(16); }));
  const pad = n => ('0' + n).slice(-2);
  const localToday = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const fmt = (x, u) => { x = Number(x) || 0; const d = u === '樘' ? 0 : Math.abs(x) >= 100 ? 1 : 2; return x.toLocaleString('zh-TW', { maximumFractionDigits: d, minimumFractionDigits: u === '樘' ? 0 : Math.min(d, 1) }); };
  const fp = p => p == null || isNaN(p) ? '—' : (Math.round(p * 10) / 10).toString().replace(/\.0$/, '') + '%';
  const $ = id => document.getElementById(id);

  let toastTimer = null;
  function toast(msg, ms) {
    const t = $('toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), ms || 3000);
  }

  // ================= 狀態 =================
  let DEMO = false;
  let ME = null, GOLIVE = '', TODAY = localToday(), VERSION = '';
  let CATS = [], ITEMS = [], LOCS = [], ROOMS = [], IDX = {}, LVIDX = {};
  let OV = null;            // 房間總覽的房間與施工順序（seq.js），第一次打開分頁才建立
  let CUR = {};             // li → {p,f,s,d,by,pend}
  let OUTBOX = [];          // 待送批次
  let CONFLICTS = [];       // {id(位置ID), mine:{p|f,s}, server:[...], reason, level, date(原批次施工日期)}
  let NET = 'on';           // on | off | busy | auth
  let CF = null;            // 覆蓋確認 {changes, label, level, diff, n}
  let STALE = '';           // 非空＝目前顯示的是手機裡上次的資料（儲存時間），正在向伺服器更新
  let STALE_ERR = '';       // 快照畫面下更新失敗的原因（會自動再試）
  let starting = false;     // start() 進行中
  let DAY = localToday();   // 偵測頁面跨日
  let DATE_TOUCHED = false; // 使用者手動改過施工日期
  const S = {
    tab: 'G', date: localToday(),
    a: { view: 'cat', ci: null, fl: null, ri: null, q: '', draft: {} },
    c: { ci: 0, fl: null },
    e: { ci: 0, open: null },
    g: { fl: '', st: '', q: '', y: 0 }
  };

  // ================= 登入（Google Identity Services） =================
  const AUTH = { token: null, exp: 0 };
  function decodeJwt(t) {
    try {
      let p = t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      while (p.length % 4) p += '=';
      return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(p), c => c.charCodeAt(0))));
    } catch (e) { return {}; }
  }
  function setToken(t) {
    const p = decodeJwt(t);
    AUTH.token = t; AUTH.exp = (p.exp || 0) * 1000;
    try { sessionStorage.setItem('idtoken', t); } catch (e) { /* 忽略 */ }
  }
  function tokenValid() { return AUTH.token && AUTH.exp - Date.now() > 60000; }
  let gisReady = null;
  function loadGis() {
    if (gisReady) return gisReady;
    gisReady = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
      s.onload = () => res(); s.onerror = () => { s.remove(); gisReady = null; rej(new Error('無法載入 Google 登入元件，請確認網路（恢復連線後會自動再試）')); };
      document.head.appendChild(s);
    }).then(() => {
      google.accounts.id.initialize({
        client_id: CFG.CLIENT_ID, callback: r => onCredential(r.credential),
        auto_select: false, cancel_on_tap_outside: false, use_fedcm_for_prompt: true, ux_mode: 'popup'
      });
    });
    return gisReady;
  }
  let afterLogin = null;
  function showLogin(msg, forbidden) {
    $('login').hidden = false; $('app').hidden = true;
    $('loginMsg').textContent = msg || '';
    $('recheckBtn').hidden = !(forbidden && tokenValid());
    if (!CFG.API_URL || !CFG.CLIENT_ID) {
      $('gbtn').innerHTML = '<p class="muted">網站尚未設定 API 網址與 OAuth 用戶端 ID（web/config.js），目前只能使用示範模式。</p>';
      return;
    }
    loadGis().then(() => {
      google.accounts.id.renderButton($('gbtn'), { theme: 'outline', size: 'large', text: 'signin_with', locale: 'zh-TW', shape: 'rectangular' });
      google.accounts.id.prompt();
    }).catch(e => {
      $('loginMsg').textContent = e.message;
      window.addEventListener('online', () => { if (!$('login').hidden) showLogin(msg, forbidden); }, { once: true });
    });
  }
  function onCredential(cred) {
    setToken(cred);
    $('login').hidden = true; $('app').hidden = false;
    // 重新登入時選了另一個帳號：不能用新帳號送出前一個帳號的離線資料（各帳號的資料分開存，前一個帳號登入時才送）
    if (ME && !DEMO && tokenEmail() && tokenEmail() !== String(ME.email).toLowerCase()) {
      const prev = ME.email;
      afterLogin = null; ME = null; OUTBOX = []; CONFLICTS = []; RECENT.length = 0; CF = null; NET = 'on';
      S.a = { view: 'cat', ci: null, fl: null, ri: null, q: '', draft: {} }; S.e.open = null;
      toast(`已改用 ${tokenEmail()} 登入；${prev} 未送出的資料保留在這支手機，用該帳號登入時才會送出`, 8000);
      start();
      return;
    }
    if (afterLogin) { const f = afterLogin; afterLogin = null; f(); }
    else start();
  }
  function needLogin(msg) {
    NET = 'auth'; setNet();
    afterLogin = () => { NET = 'on'; setNet(); flush(); };
    showLogin(msg || '登入已過期，請再登入一次（未送出的資料會保留）。');
  }

  // ================= API 與離線佇列 =================
  async function api(action, payload) {
    if (DEMO) {
      let j;
      try { j = await window.Demo.call(action, payload); } catch (e) { throw { net: true, message: e.message }; }
      if (!j.ok) throw { code: j.error, message: j.message };
      return j;
    }
    if (!tokenValid()) throw { code: 'auth', message: '登入已過期' };
    let r;
    try {
      r = await fetch(CFG.API_URL, {
        method: 'POST', redirect: 'follow', credentials: 'omit',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(Object.assign({ action, token: AUTH.token }, payload || {}))
      });
    } catch (e) { throw { net: true, message: '無法連線' }; }
    if (!r.ok) throw { net: true, message: '伺服器暫時無法回應（' + r.status + '）' };
    let j;
    try { j = await r.json(); } catch (e) { throw { net: true, message: '伺服器回應格式錯誤' }; }
    if (!j.ok) throw { code: j.error, message: j.message, email: j.email };
    return j;
  }
  const obKey = () => 'progress-outbox:' + (DEMO ? 'demo' : (ME && ME.email) || String(decodeJwt(AUTH.token || '').email || 'anon').toLowerCase());
  function loadOutbox() {
    let raw = '[]';
    try { raw = localStorage.getItem(obKey()) || '[]'; } catch (e) { /* 無法讀取就當空的 */ }
    const r = cleanOutbox(raw); // web/outbox.js：格式不對的批次丟掉，避免畫面卡住
    OUTBOX = r.list;
    if (r.dropped) { saveOutbox(); toast('手機裡有 ' + r.dropped + ' 批離線資料格式不正確，已略過', 6000); }
  }
  function saveOutbox() { try { localStorage.setItem(obKey(), JSON.stringify(OUTBOX)); } catch (e) { toast('裝置儲存空間不足，離線資料可能無法保留'); } }
  // 上次讀到的資料（依帳號分開存在這支手機）：登入時先顯示，背景再向伺服器更新；登出時刪除
  const SNAP_SCHEMA = 1;    // bootstrap 回應格式改變時加 1，舊快照就不用
  const snapKey = email => 'progress-snap:' + String(email || '').toLowerCase();
  const tokenEmail = () => String(decodeJwt(AUTH.token || '').email || '').toLowerCase();
  function loadSnap() {
    if (DEMO) return null;
    try {
      const j = JSON.parse(localStorage.getItem(snapKey(tokenEmail())) || 'null');
      return j && j.schema === SNAP_SCHEMA && j.user && typeof j.user.email === 'string' && Array.isArray(j.items) && Array.isArray(j.locs) && j.cur && typeof j.cur === 'object' ? j : null;
    } catch (e) { return null; }
  }
  function saveSnap(j) {
    if (DEMO) return;
    try { localStorage.setItem(snapKey(j.user.email), JSON.stringify(Object.assign({}, j, { schema: SNAP_SCHEMA, savedAt: new Date().toLocaleString('zh-TW', { hour12: false }) }))); } catch (e) { /* 空間不足就不存 */ }
  }
  function dropSnap() { try { localStorage.removeItem(snapKey(tokenEmail())); if (ME) localStorage.removeItem(snapKey(ME.email)); } catch (e) { /* 忽略 */ } }

  let flushing = false;
  async function flush() {
    if (flushing || !OUTBOX.length) { setNet(); return; }
    flushing = true; setNet();
    try {
      while (OUTBOX.length) {
        const b = OUTBOX[0];
        let res;
        try { res = await api(b.type, b.payload); }
        catch (e) {
          if (e.net) { NET = 'off'; break; }
          // 登入過期但沒有網路：當離線處理（資料留在手機，不切到登入畫面擋住離線登記）
          if (e.code === 'auth' && navigator.onLine === false) { NET = 'off'; break; }
          if (e.code === 'auth') { needLogin(); break; }
          if (e.code === 'busy') { NET = 'busy'; break; }
          if (e.code === 'config') { NET = 'busy'; toast((e.message || '系統設定有問題') + '（資料已保留在手機，修好後會自動重送）', 6000); break; }
          // 權限被取消：資料保留，等管理者重新核准後再送
          if (e.code === 'forbidden') { NET = 'forbidden'; forbiddenAt = Date.now(); toast('帳號目前未核准，登記資料保留在手機，核准後會自動送出', 8000); break; }
          // 伺服器暫時錯誤：可能其實已寫入，保留重送（伺服器以 UUID 去重，不會重複）
          if (e.code === 'server' || !e.code) { NET = 'busy'; toast('伺服器暫時錯誤，資料保留在手機，稍後自動重送', 6000); break; }
          // 只有請求本身不合格（bad_request 等）才丟掉這批
          OUTBOX.shift(); saveOutbox(); revertBatch(b);
          toast('未儲存：' + (e.message || e.code), 6000);
          continue;
        }
        OUTBOX.shift(); saveOutbox(); NET = 'on';
        applyResult(b, res);
        RECENT.push({ b, res, t: Date.now() }); if (RECENT.length > 50) RECENT.shift();
      }
    } finally { flushing = false; setNet(); render(); }
  }
  const RECENT = [];        // 最近送出成功的批次（重新載入時，讀取期間剛送出的要重新套用）
  let forbiddenAt = 0;      // 送出時回「未核准」的時間：之後 5 分鐘內不再自動重送
  const canFlush = () => NET !== 'auth' && !(NET === 'forbidden' && Date.now() - forbiddenAt < 300000) && $('login').hidden;
  setInterval(() => {
    if (OUTBOX.length && canFlush()) flush();
    if (STALE && !starting && $('login').hidden && !DEMO) start();  // 上次更新失敗：自動再試
    if (ME && localToday() !== DAY) dayChanged();
  }, 30000);
  window.addEventListener('online', () => { if (STALE && !starting && $('login').hidden) start(); else if (canFlush()) flush(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && ME && localToday() !== DAY) dayChanged(); });
  /** 頁面跨日：施工日期（沒有手動改過時）跟著換成今天，並重新讀取（今天的日期以伺服器為準） */
  function dayChanged() {
    DAY = localToday();
    if (!DATE_TOUCHED) S.date = DAY;
    toast('已經換日，施工日期改為 ' + S.date + '（請確認）', 6000);
    if (!starting && $('login').hidden) start(); else render();
  }

  /** 進料批次套到畫面上的累計：新格式設成目標累計，舊格式（qty）加上差額 */
  function applyMatBatch(b, sign) {
    const ii = LVIDX[b.payload.lv]; if (ii == null) return;
    if (b.payload.target != null) ITEMS[ii].mat = sign > 0 ? +b.payload.target : +b.payload.base;
    else ITEMS[ii].mat += sign * +b.payload.qty;
  }
  function revertBatch(b) {
    if (b.type !== 'submit') { if (b.type === 'material') applyMatBatch(b, -1); return; }
    (b.prev || []).forEach(([id, st]) => { const li = IDX[id]; if (li != null) { if (st) CUR[li] = st; else delete CUR[li]; } });
  }
  function serverToCur(arr) { return arr ? { p: Number(arr[0]) || 0, f: arr[1] === '' ? '' : Number(arr[1]), s: arr[2] === '' ? '' : Number(arr[2]), d: arr[3] || '', by: arr[4] || '' } : null; }
  /** quiet：重新套用（重新載入時剛好送出的批次），只改資料，不提示、不加衝突 */
  function applyResult(b, res, quiet) {
    if (b.type === 'material') {
      const ii = LVIDX[res.lv]; if (ii != null) { ITEMS[ii].mat = +res.sum; ITEMS[ii].matLast = res.last; }
      if (quiet) return;
      const o = ii != null ? ITEMS[ii] : null, now = o ? fp(matRatio(ii) * 100) : '';
      if (res.conflict) toast(`進料未登記：${o ? o.code + ' ' : ''}別人剛登記過進料，目前累計 ${now}，請確認後再填`, 8000);
      else if (res.noop) toast(`進料已是 ${now}，不用登記`);
      else toast(res.dup ? '這筆進料先前已登記' : '進料已登記');
      return;
    }
    Object.keys(res.cur || {}).forEach(id => { const li = IDX[id]; if (li != null) CUR[li] = serverToCur(res.cur[id]); });
    if (quiet) return;
    const byUuid = {};
    b.payload.items.forEach(it => { byUuid[it.uuid] = it; });
    (res.conflicts || []).forEach(c => {
      const li = IDX[c.id]; if (li == null) return;
      const mine = byUuid[c.uuid];
      CUR[li] = serverToCur(c.server);
      CONFLICTS = CONFLICTS.filter(x => x.id !== c.id);
      CONFLICTS.push({ id: c.id, mine: LOCS[li].tag ? { f: mine.f, s: mine.s } : { p: mine.p }, server: c.server, reason: mine.reason || b.payload.reason || '', level: b.payload.level, date: b.payload.date });
    });
    (res.rejected || []).forEach(r => {
      const li = IDX[r.id];
      const prev = (b.prev || []).find(x => x[0] === r.id);
      if (li != null && prev && !res.cur[r.id]) { if (prev[1]) CUR[li] = prev[1]; else delete CUR[li]; }
    });
    const n = (res.saved || []).length + (res.dup || []).length;
    const msg = [];
    if (n) msg.push('已儲存 ' + n + ' 筆');
    if ((res.conflicts || []).length) msg.push(res.conflicts.length + ' 筆被別人改過，請確認');
    if ((res.rejected || []).length) msg.push(res.rejected.length + ' 筆未儲存：' + res.rejected[0].why);
    if (msg.length) toast(msg.join('；'), (res.rejected || []).length ? 6000 : 3000);
  }

  function setNet() {
    const n = $('net'); if (!n) return;
    const q = OUTBOX.reduce((s, b) => s + (b.type === 'submit' ? b.payload.items.length : 1), 0);
    let txt, cls;
    if (NET === 'off') { txt = '○ 離線' + (q ? '・' + q + ' 筆待送' : ''); cls = 'off'; }
    else if (NET === 'auth') { txt = '需重新登入' + (q ? '・' + q + ' 筆待送' : ''); cls = 'off'; }
    else if (NET === 'forbidden') { txt = '帳號未核准' + (q ? '・' + q + ' 筆待送' : ''); cls = 'off'; }
    else if (NET === 'busy' || flushing) { txt = '● 傳送中' + (q ? '・' + q + ' 筆' : ''); cls = 'busy'; }
    else { txt = '● 已連線' + (q ? '・' + q + ' 筆待送' : ''); cls = 'on'; }
    n.textContent = txt; n.className = 'net ' + cls;
  }

  // ================= 資料整理 =================
  function ingest(j) {
    ME = j.user; GOLIVE = j.goLive || ''; TODAY = j.today || localToday(); VERSION = j.version || '';
    CATS = []; ITEMS = []; LOCS = []; ROOMS = []; IDX = {}; LVIDX = {}; CUR = {}; OV = null;
    const catIdx = {}, rmap = {};
    j.items.forEach((a, ii) => {
      const [lv, name, unit, cat, code, tag, web, official, opening, matSum, matLast] = a;
      let ci = catIdx[cat];
      if (ci == null) { ci = catIdx[cat] = CATS.length; CATS.push({ ci, cat, items: [], rooms: [] }); }
      ITEMS.push({ ii, ci, lv, name, short: String(name).replace(/^[^，]*，/, ''), unit: unitTxt(unit), code, tag: tag || null,
        web, official, opening, mat: Number(matSum) || 0, matLast: matLast || '', locs: [], total: 0 });
      CATS[ci].items.push(ii); LVIDX[lv] = ii;
    });
    j.locs.forEach(a => {
      const [id, ii, fl, rid, nm, kind, q, room] = a;
      const o = ITEMS[ii]; if (!o) return;
      const tag = kind === '單樘';
      const R0 = roomOf({ fl, rid, nm, kind, room }, { cat: CATS[o.ci].cat, code: o.code, short: o.short }); // web/rooms.js
      const rkey = R0.key;
      let ri = rmap[rkey];
      if (ri == null) {
        ri = rmap[rkey] = ROOMS.length;
        ROOMS.push({ ri, ci: o.ci, fl, key: rkey, rid: R0.rid, nm: R0.nm, kind: R0.kind, door: R0.door, locs: [] });
        CATS[o.ci].rooms.push(ri);
      }
      const li = LOCS.length;
      LOCS.push({ li, id, ii, ci: o.ci, ri, fl, rid, nm, q: Number(q) || 0, kind, tag });
      o.locs.push(li); ROOMS[ri].locs.push(li); IDX[id] = li; o.total += Number(q) || 0;
    });
    Object.keys(j.cur || {}).forEach(id => { const li = IDX[id]; if (li != null) CUR[li] = serverToCur(j.cur[id]); });
    // 門窗房間內依代號、標籤序號排序（同代號排在一起）
    ROOMS.forEach(r => { if (r.door) r.locs.sort((a, b) => LOCS[a].ii - LOCS[b].ii || cmpRid(LOCS[a].rid, LOCS[b].rid)); });
    CATS.forEach(C => {
      C.floors = [...new Set(C.rooms.map(r => ROOMS[r].fl))].filter(f => f !== CODE_FL).sort((a, b) => flIdx(a) - flIdx(b));
      C.hasTag = C.items.some(i => ITEMS[i].tag);
      C.hasCodeLevel = C.items.some(i => codeLoc(i) != null);
    });
    ITEMS.forEach(o => { o.floors = [...new Set(o.locs.map(l => LOCS[l].fl))].sort((a, b) => flIdx(a) - flIdx(b)); });
    // 重新套用未送出的批次（離線時重新整理頁面）
    OUTBOX.forEach(b => {
      if (b.type === 'submit') b.payload.items.forEach(it => {
        const li = IDX[it.id]; if (li == null) return;
        const l = LOCS[li];
        CUR[li] = l.tag ? { p: tagP(l, it.f, it.s), f: it.f, s: it.s, d: b.payload.date, by: ME.name, pend: true } : { p: it.p, f: '', s: '', d: b.payload.date, by: ME.name, pend: true };
      });
      else if (b.type === 'material') applyMatBatch(b, 1);
    });
  }

  const codeLoc = ii => ITEMS[ii].locs.find(l => LOCS[l].fl === CODE_FL);
  const floorRooms = (ci, fl) => CATS[ci].rooms.map(r => ROOMS[r]).filter(r => r.fl === fl).sort((a, b) => cmpRid(a.rid, b.rid));
  const floorLocs = (ci, fl) => floorRooms(ci, fl).flatMap(r => r.locs);
  const itemFloorLocs = (ii, fl) => ITEMS[ii].locs.filter(l => LOCS[l].fl === fl);
  const tagP = (l, f, s) => { const w = ITEMS[l.ii].tag; return r2(f * w[0][1] + s * w[1][1]); };
  const val = li => (CUR[li] ? Number(CUR[li].p) || 0 : 0);
  const tagVals = li => { const c = CUR[li]; if (!c) return [0, 0]; const p = Number(c.p) || 0; return [c.f === '' || c.f == null ? p : Number(c.f), c.s === '' || c.s == null ? p : Number(c.s)]; };
  // 完成% ＝ 進料 50% × 進料比例（代號層整批）＋ 施作 50% × 施作完成%（各位置填的值）
  const MAT_W = 0.5;
  const matRatio = ii => { const o = ITEMS[ii]; return o.total > 0 ? Math.max(0, Math.min(1, o.mat / o.total)) : 0; };
  const eff = li => MAT_W * 100 * matRatio(LOCS[li].ii) + (1 - MAT_W) * val(li);
  function sum(locs) {
    const units = new Set(locs.map(l => ITEMS[LOCS[l].ii].unit));
    let q = 0, d = 0;
    locs.forEach(l => { q += LOCS[l].q; d += LOCS[l].q * eff(l) / 100; });
    const done = locs.filter(l => eff(l) >= 99.995).length;
    return { mixed: units.size > 1, unit: [...units].join('、'), q, d, p: units.size > 1 ? null : (q ? d / q * 100 : 0), done, n: locs.length };
  }
  const sumTxt = s => s.mixed ? `完成 ${s.done}/${s.n} 筆` : fp(s.p);
  /** 各單位的圖面數量合計，例如「605.96 m²」或「120.5 m²＋30 m」 */
  const qtyTotal = locs => {
    const by = {};
    locs.forEach(l => { const u = ITEMS[LOCS[l].ii].unit; by[u] = (by[u] || 0) + LOCS[l].q; });
    const order = u => ({ 'm²': 0, 'm': 1, '樘': 2 }[u] ?? 3);
    return Object.keys(by).sort((a, b) => order(a) - order(b)).map(u => `${fmt(by[u], u)} ${esc(u)}`).join('＋');
  };
  const bar = p => p == null ? '' : `<div class="pbar ${p >= 99.5 ? 'done' : ''}"><i style="width:${Math.max(0, Math.min(100, p))}%"></i></div>`;
  const heat = p => p <= 0 ? 'var(--h0)' : p < 20 ? 'var(--h1)' : p < 45 ? 'var(--h2)' : p < 70 ? 'var(--h3)' : p < 99.5 ? 'var(--h4)' : 'var(--h5)';
  const heatInk = p => p >= 70 ? '#fff' : 'var(--ink)';
  const kindTag = k => k === '房間' || k === '代號組' || k === '柱位包覆' ? '' : `<span class="kind">${esc(k)}</span>`; // 柱位包覆：空間名稱已帶「（柱位包覆）」
  const pendTag = li => CUR[li] && CUR[li].pend ? '<span class="pend">待送</span>' : '';
  const roomTitle = r => `<b class="mono">${esc(r.rid)}</b> ${esc(r.nm)}${r.kind === '代號組' ? '' : kindTag(r.kind)}`;
  const roomCodes = r => {
    if (r.kind === '代號組') { const g = sum(r.locs); return `<span class="codes"><span class="${g.done === g.n ? 'ok' : ''}">${g.n} 樘・完成 ${g.done}</span></span>`; }
    if (r.door) {
      const by = {}; r.locs.forEach(l => { const k = ITEMS[LOCS[l].ii].code; (by[k] = by[k] || []).push(l); });
      return `<span class="codes">${Object.keys(by).map(k => `<span class="${by[k].every(l => eff(l) >= 99.995) ? 'ok' : ''}">${esc(k)}${by[k].length > 1 ? '×' + by[k].length : ''}</span>`).join('')}</span>`;
    }
    return `<span class="codes">${r.locs.map(l => `<span class="${eff(l) >= 99.995 ? 'ok' : ''}">${esc(ITEMS[LOCS[l].ii].code)}</span>`).join('')}</span>`;
  };

  // ================= 變更、確認、送出 =================
  /** 完成% v → 變更；門窗依框先、扇後換算，使合計等於 v */
  function changeFor(li, v) {
    const l = LOCS[li]; v = clamp(v);
    if (!l.tag) return { li, p: v };
    const w0 = ITEMS[l.ii].tag[0][1] * 100;
    return { li, f: r2(Math.min(100, v / w0 * 100)), s: r2(Math.max(0, (v - w0) / (100 - w0) * 100)) };
  }
  const newP = c => LOCS[c.li].tag ? tagP(LOCS[c.li], c.f, c.s) : c.p;
  const isNoop = c => { const l = LOCS[c.li]; if (l.tag) { const t = tagVals(c.li); return CUR[c.li] && t[0] === c.f && t[1] === c.s; } return CUR[c.li] && val(c.li) === c.p; };

  /** 上層覆蓋底下：有不同的既有值就先提示 */
  function askBulk(locs, v, label, level) {
    const changes = locs.map(li => changeFor(li, v));
    const diff = locs.filter(l => val(l) > 0 && Math.abs(val(l) - clamp(v)) > 0.001).length;
    // 有不同的既有值、或整層一次改 10 筆以上：先確認（避免手機誤觸一次送出整層）
    if (diff || (level === '樓層' && locs.length >= 10)) { CF = { changes, label, level, v: clamp(v), diff, n: locs.length }; render(); return; }
    commit(changes, { level, label });
  }

  async function commit(changes, meta, opt) {
    opt = opt || {};
    if (STALE) { toast('資料更新中，請稍候幾秒再儲存（目前顯示的是上次的資料）'); return false; }
    if (!opt.force) changes = changes.filter(c => !isNoop(c));
    if (!changes.length) { toast('沒有需要儲存的變更'); return false; }
    const date = opt.date || S.date;
    if (GOLIVE && date < GOLIVE) { toast('施工日期不能早於上線日 ' + GOLIVE); return false; }
    if (date > TODAY) { toast('施工日期不能晚於今天'); return false; }
    const reason = opt.reason || '';
    const b = { type: 'submit', created: Date.now(), prev: [], payload: { date, level: meta.level || '代號', label: meta.label || '', reason, force: !!opt.force, items: [] } };
    changes.forEach(c => {
      const l = LOCS[c.li];
      const t = tagVals(c.li);
      b.prev.push([l.id, CUR[c.li] ? Object.assign({}, CUR[c.li]) : null]);
      b.payload.items.push(Object.assign({ uuid: uuid(), id: l.id }, l.tag ? { f: c.f, s: c.s, old: { f: t[0], s: t[1] } } : { p: c.p, old: { p: val(c.li) } }));
      CUR[c.li] = { p: newP(c), f: l.tag ? c.f : '', s: l.tag ? c.s : '', d: date, by: ME.name, pend: true };
    });
    OUTBOX.push(b); saveOutbox();
    render(); flush();
    return true;
  }

  /**
   * 進料：輸入「累計進料 %」（0～100，佔圖面合計），送出「目標累計數量 target」與「手機看到的目前累計 base」，
   * 由伺服器在鎖內換算差額；伺服器的累計與 base 不同（別人剛登記過）就不寫入、回最新值請使用者重新確認。調低時自動帶備註。
   */
  const r4 = x => Math.round(x * 10000) / 10000;
  function submitMaterial(ii, pct, note) {
    const o = ITEMS[ii];
    if (STALE) { toast('資料更新中，請稍候幾秒再登記進料'); return; }
    if (pct === '' || pct == null) { toast('請填累計進料 %'); return; }
    pct = Number(pct);
    if (!isFinite(pct) || pct < 0 || pct > 100) { toast('累計進料 % 要在 0～100 之間'); return; }
    if (!(o.total > 0)) { toast('此代號沒有圖面數量，無法換算'); return; }
    if (S.date > TODAY) { toast('日期不能晚於今天'); return; }
    if (GOLIVE && S.date < GOLIVE) { toast('日期不能早於上線日 ' + GOLIVE); return; }
    const target = r4(pct / 100 * o.total), base = r4(o.mat);
    if (Math.abs(target - base) < 0.0005) { toast(`進料已是 ${fp(matRatio(ii) * 100)}，不用登記`); return; }
    const now = fp(matRatio(ii) * 100);
    if (!note) note = target < base ? `調低累計進料 ${now} → ${fp(pct)}` : `累計進料 ${now} → ${fp(pct)}`;
    OUTBOX.push({ type: 'material', created: Date.now(), payload: { uuid: uuid(), lv: o.lv, date: S.date, target, base, note } });
    o.mat = target; saveOutbox(); render(); flush();
  }

  // ---------- 對話框 ----------
  function dialog(html, onOpen) {
    const d = $('dlg'), f = $('dlgForm');
    f.innerHTML = html;
    return new Promise(res => {
      const close = () => { d.removeEventListener('close', close); res(d.returnValue); };
      d.addEventListener('close', close);
      d.returnValue = '';
      d.showModal();
      if (onOpen) onOpen(f);
    });
  }
  async function showHistory(ids, lv, title) {
    dialog(`<h3>${esc(title)}・修改紀錄</h3><div class="list" id="histList"><p class="muted">讀取中…</p></div><div class="acts"><button class="btn" value="close">關閉</button></div>`);
    try {
      const j = await api('history', { ids, lv });
      const nameOf = id => { const li = IDX[id]; if (li == null) return id; const l = LOCS[li]; return l.tag ? l.rid : ITEMS[l.ii].code + ' ' + l.rid; };
      const rows = j.records.map(r => `<div><span class="mono">${esc(r.date)}</span><span><b>${esc(nameOf(r.id))}</b> ${esc(fp(r.old === '' ? null : Number(r.old)))} → <b>${esc(fp(Number(r.p)))}</b> ${esc(r.detail || '')}<br><span class="muted">${esc(r.level)}・${esc(r.by)}・${esc(r.ts)}${r.reason ? '・原因：' + esc(r.reason) : ''}${r.note ? '・' + esc(r.note) : ''}</span></span></div>`);
      const mats = (j.materials || []).map(m => `<div><span class="mono">${esc(m.date)}</span><span>進料 <b class="mono">${esc(fmt(m.qty))}</b><br><span class="muted">${esc(m.by)}${m.note ? '・' + esc(m.note) : ''}</span></span></div>`);
      const el = $('histList');
      if (el) el.innerHTML = (rows.concat(mats).join('') || '<p class="muted">沒有紀錄。</p>');
    } catch (e) {
      const el = $('histList'); if (el) el.innerHTML = `<p class="muted">讀取失敗：${esc(e.message || e.code)}</p>`;
    }
  }

  // ================= 輸入元件 =================
  function chips(li, cur, draft, attr) {
    attr = attr || 'set';
    const v = draft != null ? draft : cur;
    return `<div class="chips">${[0, 25, 50, 75, 100].map(x => `<button type="button" data-${attr}="${li}" data-v="${x}" class="${Math.abs(v - x) < 0.001 ? (draft != null && draft !== cur ? 'draft' : 'on') : ''}" aria-label="${x}%">${x}</button>`).join('')}<input class="pin" type="number" inputmode="decimal" min="0" max="100" step="1" value="${r2(v)}" data-${attr}in="${li}" id="in-${attr}-${li}" aria-label="完成百分比"></div>`;
  }
  function toggles(li, draft) {
    const st = ITEMS[LOCS[li].ii].tag, cur = tagVals(li), v = draft || cur;
    return `<div class="tg">${st.map((s, k) => {
      const on = v[k] >= 99.995, part = !on && v[k] > 0;
      const dr = draft && Math.abs(draft[k] - cur[k]) > 0.001;
      return `<button type="button" data-tg="${li}" data-k="${k}" class="${dr ? 'draft' : on ? 'on' : part ? 'part' : ''}" aria-pressed="${on}">${on ? '✓ ' : ''}${esc(s[0])}${part ? ' ' + fp(v[k]) : ''}</button>`;
    }).join('')}</div>`;
  }
  function bulkBar(label, scope) {
    return `<div class="bulk"><span>${esc(label)}</span><div class="chips">${[0, 25, 50, 75, 100].map(x => `<button type="button" data-bulk="${scope}" data-v="${x}">${x}</button>`).join('')}</div></div>`;
  }
  function codeLevel(ci, only) {
    const ids = only != null ? [only] : CATS[ci].items;
    return ids.map(i => {
      const o = ITEMS[i], cl = codeLoc(i);
      const g = sum(o.locs);
      return `<div class="mat"><div class="top"><span><span class="code">${esc(o.code)}</span><span class="muted" style="font-size:.78rem">${esc(o.short.slice(0, 24))}</span></span><span class="qty">圖面 ${fmt(o.total, o.unit)} ${esc(o.unit)}・完成 <b class="pct">${fp(g.p)}</b></span></div>
        <div class="row"><span><b>進料（佔 50%）</b> 累計 <b class="mono">${fmt(o.mat, o.unit)}</b>・進料比例 <b class="pct">${fp(matRatio(i) * 100)}</b>${o.matLast ? '・最後 ' + esc(o.matLast) : ''}</span><span style="flex:1"></span>
        <input class="pin" type="number" inputmode="decimal" step="any" min="0" max="100" placeholder="累計進料 %" id="mat-${i}" aria-label="${esc(o.code)} 累計進料百分比"><button type="button" class="btn" data-mat="${i}">登記進料</button><button type="button" class="btn sm" data-mhist="${i}">紀錄</button></div>
        ${cl != null ? `<div style="display:grid;gap:4px"><span style="font-size:.78rem">不分樓層（比例分配）${fmt(LOCS[cl].q, o.unit)} ${esc(o.unit)}・<b>施作完成 %</b>（佔 50%）${pendTag(cl)}</span>${chips(cl, val(cl), null, 'cl')}</div>` : ''}</div>`;
    }).join('');
  }

  // ================= 提示列 =================
  function bars() {
    let h = '';
    if (CF) h += `<div class="cf" role="alert"><span>將「${esc(CF.label)}」共 ${CF.n} 筆設為 <b>${CF.v}%</b>${CF.diff ? `，其中 ${CF.diff} 筆原本是其他值，會被覆蓋` : ''}。</span><button type="button" class="btn" data-cf="no">取消</button><button type="button" class="btn pri" data-cf="ok">${CF.diff ? '確定覆蓋' : '確定'}</button></div>`;
    if (CONFLICTS.length) {
      const ex = CONFLICTS.filter(c => IDX[c.id] != null).slice(0, 3).map(c => {
        const l = LOCS[IDX[c.id]], o = ITEMS[l.ii];
        const mine = l.tag ? tagP(l, c.mine.f, c.mine.s) : c.mine.p;
        return `${esc(l.fl)} ${esc(l.tag ? l.rid : l.rid + ' ' + o.code)}：你 ${fp(mine)}／目前 ${fp(Number(c.server[0]))}（${esc(c.server[4] || '')}）`;
      }).join('；');
      h += `<div class="cf bad" role="alert"><span>${CONFLICTS.length} 筆在你送出前已被別人修改，未儲存。${ex}${CONFLICTS.length > 3 ? '…' : ''}</span><button type="button" class="btn" data-cfl="server">採用目前值</button><button type="button" class="btn pri" data-cfl="mine">以我的為準重送</button></div>`;
    }
    if (STALE) h += STALE_ERR
      ? `<div class="cf bad" role="status"><span>更新資料失敗（${esc(STALE_ERR)}），目前顯示的是這支手機上次讀到的資料（${esc(STALE)}），更新完成前不能儲存；會自動再試。</span><button type="button" class="btn" data-retry="1">立即重試</button></div>`
      : `<div class="cf" role="status"><span>正在更新資料…目前顯示的是這支手機上次讀到的資料（${esc(STALE)}），更新完成前不能儲存。</span></div>`;
    if (GOLIVE && TODAY < GOLIVE) h += `<div class="cf"><span>尚未到上線日 ${esc(GOLIVE)}，目前不能登記。</span></div>`;
    return h;
  }

  // ================= 版面 A：手機逐層點選 =================
  function renderA() {
    const s = S.a; let crumb = [], title = '', body = '', back = '', foot = '', sub = '';
    if (s.view === 'cat') {
      title = '選擇工項';
      body = `<div class="grid">${CATS.map(C => { const g = sum(C.rooms.flatMap(r => ROOMS[r].locs)); return `<button type="button" class="tile" data-a="cat" data-ci="${C.ci}"><b>${esc(C.cat)}</b><span class="muted" style="font-size:.74rem">${C.items.length} 個代號・${C.floors.length} 層</span>${bar(g.p)}<span class="pct" style="font-size:.8rem">${sumTxt(g)}</span></button>`; }).join('')}</div>`;
    } else if (s.view === 'fl') {
      const C = CATS[s.ci]; title = C.cat; back = 'cat'; crumb = [['cat', '工項']];
      body = `<p class="note">完成% ＝ 進料 50%（代號層整批登記到貨數量）＋ 施作 50%（各房間填的「施作完成 %」）</p><button type="button" class="rowbtn" data-a="fl" data-fl="${CODE_FL}"><div class="top"><span><b>代號層</b>　<span class="muted" style="font-size:.78rem">進料${C.hasCodeLevel ? '・不分樓層' : ''}</span></span><span class="muted" style="font-size:.78rem">${C.items.length} 個代號 ›</span></div></button>` +
        C.floors.map(f => { const R = floorRooms(s.ci, f), g = sum(R.flatMap(r => r.locs)); return `<button type="button" class="rowbtn" data-a="fl" data-fl="${esc(f)}"><div class="top"><span><b class="mono">${esc(f)}</b>　<span class="muted" style="font-size:.78rem">${R.length} 間・${g.n} 筆</span></span><span><span class="qty" style="font-size:.78rem;margin-right:8px">${qtyTotal(R.flatMap(r => r.locs))}</span><span class="pct">${sumTxt(g)}</span></span></div>${bar(g.p)}</button>`; }).join('');
    } else if (s.view === 'code') {
      const C = CATS[s.ci]; title = C.cat + '・代號層'; back = 'fl'; crumb = [['cat', '工項'], ['fl', C.cat]];
      body = codeLevel(s.ci);
    } else if (s.view === 'room') {
      const C = CATS[s.ci]; title = C.cat + '・' + s.fl; back = 'fl'; crumb = [['cat', '工項'], ['fl', C.cat]];
      const q = s.q.toLowerCase();
      const R = floorRooms(s.ci, s.fl).filter(r => !q || (r.rid + ' ' + r.nm + ' ' + r.locs.map(l => (LOCS[l].tag ? LOCS[l].rid + ' ' : '') + ITEMS[LOCS[l].ii].code).join(' ')).toLowerCase().includes(q));
      body = bulkBar(`整層施作設為（${floorLocs(s.ci, s.fl).length} 筆）`, 'a-floor') +
        `<div class="search"><input id="a-search" type="search" placeholder="${C.hasTag ? '搜尋房號、空間、代號或標籤' : '搜尋房號、空間或代號'}" value="${esc(s.q)}" data-asearch="1" aria-label="搜尋"></div>` +
        (R.length ? R.map(r => { const g = sum(r.locs); return `<button type="button" class="rowbtn" data-a="room" data-ri="${r.ri}"><div class="top"><span class="nm">${roomTitle(r)}</span><span class="pct">${sumTxt(g)}</span></div>${roomCodes(r)}</button>`; }).join('') : '<p class="empty">沒有符合的項目。</p>');
    } else {
      const r = ROOMS[s.ri], C = CATS[s.ci];
      title = r.kind === '代號組' ? r.rid + '・' + s.fl : r.rid + ' ' + r.nm; back = 'room'; crumb = [['cat', '工項'], ['fl', C.cat], ['room', s.fl]];
      if (s.from === 'G') back = 'ov'; // 從房間總覽點進來的，‹ 回房間總覽
      sub = `<div class="crumb" style="margin-top:2px">${esc(r.fl)}・施工日期 <span class="mono">${esc(S.date)}</span>・<button type="button" data-a="hist">修改紀錄</button></div>`;
      body = bulkBar(r.kind === '代號組' ? `整組施作設為（${r.locs.length} 樘）` : r.door ? `整間施作設為（${r.locs.length} 樘，框＋扇）` : '整間施作設為', 'a-room') + r.locs.map(li => {
        const l = LOCS[li], o = ITEMS[l.ii], dr = s.draft[li];
        const curV = l.tag ? tagVals(li) : val(li);
        const ch = dr != null && JSON.stringify(dr) !== JSON.stringify(curV);
        const last = `<span class="sub">${l.tag ? '施作（框／扇）' : '施作完成 %'}（佔 50%）・含進料 ${fp(matRatio(l.ii) * 100)} 後完成 ${fp(eff(li))}${CUR[li] && CUR[li].d ? `・最後 ${esc(CUR[li].d)} ${esc(CUR[li].by)}` : ''}</span>`;
        const head = l.tag
          ? `<span><span class="code">${esc(o.code)}</span><b class="mono">${esc(l.rid)}</b>${pendTag(li)}</span><span class="area"><small>施作</small> ${fp(dr ? tagP(l, dr[0], dr[1]) : val(li))}</span>`
          : `<span><span class="code">${esc(o.code)}</span><span class="muted" style="font-size:.78rem">${esc(o.short.slice(0, 20))}</span>${pendTag(li)}</span><span class="area">${fmt(l.q, o.unit)} <small>${esc(o.unit)}</small></span>`;
        return `<div class="codeRow ${ch ? 'changed' : ''}"><div class="top">${head}</div>${l.tag ? toggles(li, dr) : chips(li, val(li), dr)}${last}</div>`;
      }).join('');
      // 房間圖面（工項分層數量圖，裁到房間外側軸線；web/plan.js）
      if (window.Plan) body += window.Plan.html(r.key, C.cat, r.fl, () => { if (S.tab === 'A' && S.a.view === 'loc' && S.a.ri === r.ri) render(); });
      const n = Object.keys(s.draft).filter(k => { const l = LOCS[k]; return JSON.stringify(s.draft[k]) !== JSON.stringify(l.tag ? tagVals(+k) : val(+k)); }).length;
      foot = `<div class="ft"><span class="sp">${n ? `${n} 筆未儲存` : '改過的會標黃，按儲存才送出'}</span>${n ? '<button type="button" class="btn" data-a="cancel">取消</button>' : ''}<button type="button" class="btn pri" data-a="save" ${n ? '' : 'disabled'}>儲存</button></div>`;
    }
    return `<div class="pa"><div class="hd">${crumb.length ? `<div class="crumb">${crumb.map(([v, t]) => `<button type="button" data-a="go" data-v="${v}">${esc(t)}</button><span>›</span>`).join('')}</div>` : ''}<div class="ttl">${back ? `<button type="button" class="back" data-a="go" data-v="${back}" aria-label="${back === 'ov' ? '回到房間總覽' : '上一層'}">‹</button>` : ''}<span class="nm">${esc(title)}</span></div>${sub}</div><div class="body" data-keep="a-body">${body}</div>${foot}</div>`;
  }

  // ================= 版面 C：房間 × 代號矩陣 =================
  function renderC() {
    const s = S.c, C = CATS[s.ci];
    if (!s.fl || (s.fl !== CODE_FL && !C.floors.includes(s.fl))) s.fl = C.floors[0] || CODE_FL;
    const flChips = `<div class="flchips"><button type="button" class="${s.fl === CODE_FL ? 'on' : ''}" data-c="fl" data-fl="${CODE_FL}" style="font-family:var(--font)">代號層<small>進料</small></button>${C.floors.map(f => `<button type="button" class="${f === s.fl ? 'on' : ''}" data-c="fl" data-fl="${esc(f)}">${esc(f)}<small>${sumTxt(sum(floorLocs(s.ci, f)))}</small></button>`).join('')}</div>`;
    let sheet;
    if (s.fl === CODE_FL) sheet = codeLevel(s.ci);
    else if (C.hasTag) {
      const R = floorRooms(s.ci, s.fl);
      sheet = `<table class="mx"><thead><tr><th>房間</th><th>代號</th><th>標籤</th><th class="cc">框</th><th class="cc">扇／五金</th><th class="n">完成</th></tr></thead><tbody>${R.map(r => r.locs.map((li, k) => {
        const l = LOCS[li], st = ITEMS[l.ii].tag, t = tagVals(li);
        return `<tr>${k === 0 ? `<td rowspan="${r.locs.length}" style="vertical-align:top"><b class="mono">${esc(r.rid)}</b><br><span class="muted" style="font-size:.74rem">${esc(r.nm)}</span><br><button type="button" class="btn sm" data-c="row" data-ri="${r.ri}">${r.kind === '代號組' ? '整組' : '整間'} 100</button></td>` : ''}<td><span class="code">${esc(ITEMS[l.ii].code)}</span></td><td class="mono">${esc(l.rid)}${pendTag(li)}</td>${st.map((x, j) => `<td class="cell"><label style="display:flex;gap:4px;align-items:center;justify-content:center;font-size:.74rem;cursor:pointer"><input type="checkbox" ${t[j] >= 99.995 ? 'checked' : ''} data-tgc="${li}" data-k="${j}" id="c-tg-${li}-${j}">${esc(x[0].slice(0, 5))}${t[j] > 0 && t[j] < 99.995 ? ' ' + fp(t[j]) : ''}</label></td>`).join('')}<td class="n">${fp(val(li))}</td></tr>`;
      }).join('')).join('')}</tbody></table>`;
    } else {
      const R = floorRooms(s.ci, s.fl);
      const codes = C.items.filter(i => ITEMS[i].floors.includes(s.fl));
      const g = sum(R.flatMap(r => r.locs));
      const cell = (r, i) => {
        const li = r.locs.find(l => LOCS[l].ii === i);
        if (li == null) return '<td class="na">·</td>';
        const o = ITEMS[i];
        return `<td class="cell ${val(li) >= 99.995 ? 'done' : ''}"><input class="pin" type="number" inputmode="decimal" min="0" max="100" step="1" value="${r2(val(li))}" data-setin="${li}" id="c-in-${li}" aria-label="${esc(r.rid)} ${esc(o.code)}"><small>${fmt(LOCS[li].q, o.unit)}${CUR[li] && CUR[li].pend ? '・待送' : ''}</small></td>`;
      };
      sheet = `<table class="mx"><thead><tr><th class="sticky">房號</th><th>空間</th>${codes.map(i => { const o = ITEMS[i]; return `<th class="cc" title="${esc(o.name)}">${esc(o.code)}<small>${esc(o.unit)}</small><button type="button" class="btn sm" data-c="col" data-ii="${i}">整欄施作 100</button></th>`; }).join('')}<th class="n" title="含進料 50%">房間完成</th><th></th></tr></thead>
        <tbody>${R.map(r => `<tr><td class="mono sticky"><b>${esc(r.rid)}</b></td><td>${esc(r.nm)}${kindTag(r.kind)}</td>${codes.map(i => cell(r, i)).join('')}<td class="n">${sumTxt(sum(r.locs))}</td><td><button type="button" class="btn sm" data-c="row" data-ri="${r.ri}">整列施作 100</button></td></tr>`).join('')}</tbody>
        <tfoot><tr><td colspan="2" style="text-align:left">本層代號完成率</td>${codes.map(i => `<td>${fp(sum(itemFloorLocs(i, s.fl)).p)}</td>`).join('')}<td>${sumTxt(g)}</td><td></td></tr></tfoot></table>`;
    }
    return `<div class="pc"><div class="tools"><select class="sel" id="c-cat" data-csel="cat" aria-label="工項">${CATS.map(x => `<option value="${x.ci}" ${x.ci === s.ci ? 'selected' : ''}>${esc(x.cat)}</option>`).join('')}</select>${flChips}</div>
      ${s.fl === CODE_FL ? '' : bulkBar(`${s.fl} 整層施作設為（${floorLocs(s.ci, s.fl).length} 筆）`, 'c-floor')}
      ${s.fl === CODE_FL ? '' : '<p class="note">格子裡填的是「施作完成 %」（佔 50%）；右側「房間完成」與下方本層完成率已含進料 50%（依代號層進料比例）。</p>'}
      <div class="sheet" data-keep="c-sheet">${sheet}</div></div>`;
  }

  // ================= 版面 E：熱力圖總覽 =================
  function renderE() {
    const s = S.e, C = CATS[s.ci];
    // 樓層欄固定 B3F～屋突層（該層沒有項目也顯示），另有其他樓層（如筏基層）時依順序插入
    const fls = (C.hasCodeLevel ? [CODE_FL] : []).concat([...new Set(FLOORS.slice(FLOORS.indexOf('B3F')).concat(C.floors))].sort((a, b) => flIdx(a) - flIdx(b)));
    const all = C.rooms.flatMap(r => ROOMS[r].locs);
    const g = sum(all);
    const rooms = C.rooms.map(r => ROOMS[r]).filter(r => r.fl !== CODE_FL);
    const roomsDone = rooms.filter(r => r.locs.every(l => eff(l) >= 99.995)).length;
    const itemsDone = C.items.filter(i => sum(ITEMS[i].locs).p >= 99.995).length;
    const fa = C.floors.map(f => { const L = floorLocs(s.ci, f); const x = sum(L); return { f, p: x.mixed ? L.reduce((a, l) => a + val(l), 0) / L.length : x.p, mixed: x.mixed }; }).sort((a, b) => a.p - b.p)[0];
    let drawer = '';
    if (s.open) {
      const [ii, f] = s.open, o = ITEMS[ii];
      if (f === CODE_FL) {
        drawer = `<div class="dh"><div style="flex:1;min-width:0"><div class="muted" style="font-size:.74rem">${esc(C.cat)}・代號層</div><b><span class="code">${esc(o.code)}</span>${esc(o.short)}</b></div><button type="button" class="btn" data-e="close" aria-label="關閉">✕</button></div><div class="db">${codeLevel(s.ci, ii)}</div>`;
      } else {
        const R = floorRooms(s.ci, f).filter(r => r.locs.some(l => LOCS[l].ii === ii));
        const x = sum(itemFloorLocs(ii, f));
        drawer = `<div class="dh"><div style="flex:1;min-width:0"><div class="muted" style="font-size:.74rem">${esc(C.cat)}・${esc(f)}</div><b><span class="code">${esc(o.code)}</span>${esc(o.short)}</b><div class="qty" style="font-size:.76rem">${fmt(x.d, o.unit)} / ${fmt(x.q, o.unit)} ${esc(o.unit)}（${fp(x.p)}）・${R.length} 間</div></div><button type="button" class="btn" data-e="close" aria-label="關閉">✕</button></div>
          ${bulkBar(`${o.code} ${f} 整層施作設為`, 'e-cell')}
          <div class="db" data-keep="e-db">${R.map(r => `<div style="padding:9px 14px;border-bottom:1px solid var(--line2);display:grid;gap:6px"><span>${roomTitle(r)}</span>${r.locs.filter(li => LOCS[li].ii === ii).map(li => { const l = LOCS[li]; return `<div class="hl" style="display:grid;gap:3px;padding:4px 6px"><span style="font-size:.78rem">${l.tag ? `<b class="mono">${esc(l.rid)}</b>` : `<span class="code">${esc(o.code)}</span><span class="qty">${fmt(l.q, o.unit)} ${esc(o.unit)}</span>`}${pendTag(li)}</span>${l.tag ? toggles(li) : chips(li, val(li), null, 'set')}</div>`; }).join('')}</div>`).join('')}</div>`;
      }
    }
    return `<div class="pe"><div class="kpis"><div><b>${g.mixed ? g.done + '/' + g.n : fp(g.p)}</b><span>${esc(C.cat)} ${g.mixed ? '完成筆數（單位不同不加權）' : '數量完成率'}</span></div><div><b>${roomsDone} / ${rooms.length}</b><span>${C.hasTag ? '全部完成的房間（含未對應房號的代號組）' : '全部代號完成的房間'}</span></div><div><b>${itemsDone} / ${C.items.length}</b><span>已完成代號</span></div><div><b>${fa ? esc(fa.f) + '・' + fp(fa.p) : '—'}</b><span>最落後樓層${fa && fa.mixed ? '（各筆平均）' : ''}</span></div></div>
      <div class="tools"><div class="flchips">${CATS.map(x => `<button type="button" class="${x.ci === s.ci ? 'on' : ''}" data-e="cat" data-ci="${x.ci}" style="font-family:var(--font)">${esc(x.cat)}<small>${sumTxt(sum(x.rooms.flatMap(r => ROOMS[r].locs)))}</small></button>`).join('')}</div></div>
      <div class="hm" data-keep="e-hm"><table><thead><tr><th class="rh">代號 ＼ 樓層</th>${fls.map(f => `<th>${esc(f)}</th>`).join('')}<th>網站</th><th>正式版</th><th title="網站累計 − 正式版使用數量（載入時）">差異</th></tr></thead><tbody>${C.items.map(i => {
        const o = ITEMS[i];
        const w = sum(o.locs).p;
        const op = o.official != null && o.total ? o.official / o.total * 100 : null;
        let diff = o.web != null && o.official != null ? r2(o.web - o.official) : null;
        if (diff != null && Math.abs(diff) < 0.005) diff = 0;
        return `<tr><th class="rh" title="${esc(o.name)}"><span class="rhn"><span class="code">${esc(o.code)}</span><span class="muted">${esc(o.short)}</span></span></th>${fls.map(f => {
          const L = itemFloorLocs(i, f);
          if (!L.length) {
            if (f !== CODE_FL) return '<td><span class="na"></span></td>';
            const m = matRatio(i) * 100;
            return `<td><button type="button" data-e="cell" data-ii="${i}" data-fl="${CODE_FL}" style="background:${heat(m)};color:${heatInk(m)};border:1px dashed var(--line);white-space:nowrap" title="進料比例 ${fp(m)}（進料累計 ${esc(fmt(o.mat, o.unit))} ÷ 圖面 ${esc(fmt(o.total, o.unit))}）" aria-label="${esc(o.code)} 進料 ${fp(m)}">進料 ${Math.round(m)}</button></td>`;
          }
          const p = sum(L).p;
          return `<td><button type="button" data-e="cell" data-ii="${i}" data-fl="${esc(f)}" style="background:${heat(p)};color:${heatInk(p)}" aria-label="${esc(o.code)} ${esc(f)} ${fp(p)}">${Math.round(p)}</button></td>`;
        }).join('')}<td class="v pct">${fp(w)}</td><td class="v ${op > 100.01 ? 'diffbad' : ''}" title="正式版使用數量 ${o.official == null ? '—' : fmt(o.official, o.unit)} ÷ 圖面 ${fmt(o.total, o.unit)}">${fp(op)}</td><td class="v ${diff ? 'diffbad' : ''}">${diff == null ? '—' : fmt(diff, o.unit)}</td></tr>`;
      }).join('')}</tbody></table>
      <p class="muted" style="font-size:.74rem;margin-top:8px">網站＝圖面完成率（進料 50% × 進料比例 ＋ 施作 50% × 施作完成%）；格子＝各層完成率（含進料）；正式版＝正式版使用數量 ÷ 圖面合計（紅字超過 100%）；差異＝網站累計 − 正式版使用數量（數量，載入時的值，非 0 標紅由內業判斷）。上線日 ${esc(GOLIVE || '未設定')}・數量版本 ${esc(VERSION)}</p></div>
      <div class="drawer ${s.open ? 'open' : ''}">${drawer}</div></div>`;
  }

  // ================= 版面 G：房間總覽（各房間的施工順序） =================
  function overview() {
    if (!OV) {
      OV = seqBuild(DEMO ? [] : FINISH, LOCS.map(l => {
        const r = ROOMS[l.ri];
        return { fl: l.fl, rid: r.kind === '代號組' ? '' : r.rid, nm: r.nm, cat: CATS[l.ci].cat, code: ITEMS[l.ii].code, full: ITEMS[l.ii].name, ref: l.li };
      }));
      OV.rooms.sort((a, b) => flIdx(a.fl) - flIdx(b.fl) || cmpRid(a.rid, b.rid));
      OV.rooms.forEach(r => r.parts.forEach(p => p.steps.forEach(x => x.items.forEach(i => {
        // 門窗代號（W5、W7…）和牆面代號重複，不查色彩計畫；改列品名規格
        if (SEQ_FLAT[p.part]) i.spec = ITEMS[LOCS[i.refs[0]].ii].short.replace(i.code, '').replace(/[（(](數量|規格)為.*$/, '').trim();
        else i.color = colorOf(r.fl, r.rid, r.nm, i.code);
      }))));
      OV.floors = [...new Set(OV.rooms.map(r => r.fl))];
    }
    return OV;
  }
  /** 某代號在本房間的施作完成 %（依數量加權；沒有全部 100% 就不顯示 100） */
  function seqPct(it) {
    if (it.refs.every(li => val(li) >= 99.995)) return 100;
    let q = 0, d = 0;
    it.refs.forEach(li => { q += LOCS[li].q; d += LOCS[li].q * val(li); });
    return Math.min(99.9, q ? d / q : 0);
  }
  // ---- 檢視圖面：底部彈窗（做法同施工儀表板的專管缺失彈窗） ----
  let PS = null; // { r 房間, opts 可看的圖, i 目前第幾張 }
  /** 這間房可看的圖：每個工項一張；同工項分區（例：121面117、121面118）各一張 */
  function planOpts(r) {
    const by = {};
    r.parts.forEach(p => p.steps.forEach(x => x.items.forEach(it => it.refs.forEach(li => {
      const l = LOCS[li], R = ROOMS[l.ri], c = CATS[l.ci].cat;
      (by[c] = by[c] || {})[R.key] = { cat: c, fl: l.fl, key: R.key, rid: R.rid };
    }))));
    return [].concat(...Object.keys(by).map(c => {
      const all = Object.values(by[c]).sort((a, b) => /\|柱$/.test(a.key) - /\|柱$/.test(b.key)), seen = {}; // 牆面與柱位同一間：留牆面那張
      if (!window.PLANS) return all.slice(0, 1);
      const on = all.filter(o => window.Plan.roomOnPlan(o.key) && !seen[o.rid] && (seen[o.rid] = 1));
      return (on.length ? on : all.slice(0, 1)).map((o, _, a) => Object.assign({ t: a.length > 1 ? c + ' ' + o.rid : c }, o));
    }));
  }
  function openPlan(fl, rid) {
    const r = overview().rooms.find(x => x.fl === fl && x.rid === rid); if (!r) return;
    PS = { r, i: null };
    drawPlan();
    const d = $('planSheet');
    if (!d.open) { d.showModal(); document.documentElement.classList.add('noscroll'); }
  }
  function drawPlan() {
    const { r } = PS, ready = !!window.PLANS;
    PS.opts = planOpts(r);
    if (ready && PS.i == null) {
      // 先開「接續」那一項的圖；圖上沒有這間房的範圍就換有的
      const nx = r.parts.map(p => seqStatus(p, seqPct).next[0]).filter(Boolean).map(it => CATS[LOCS[it.refs[0]].ci].cat);
      const pick = f => PS.opts.findIndex(f), has = o => !!window.Plan.roomOnPlan(o.key);
      PS.i = [pick(o => nx.includes(o.cat) && has(o)), pick(has), 0].find(i => i >= 0);
      PS.opts.forEach(o => window.Plan.reset(o.key));
    }
    const o = PS.opts[PS.i || 0];
    const chips = ready && PS.opts.length > 1 ? `<div class="flchips" role="group" aria-label="選擇工項圖面">${PS.opts.map((x, i) => `<button type="button" data-ps="${i}" class="${i === PS.i ? 'on' : ''}" aria-pressed="${i === PS.i}">${esc(x.t)}</button>`).join('')}</div>` : '';
    const body = o ? window.Plan.html(o.key, o.cat, o.fl, () => { if (PS && $('planSheet').open) drawPlan(); }) : '<p class="muted plan-msg">此位置沒有分層數量圖。</p>';
    $('planSheet').innerHTML = `<div class="ps-in"><div class="ps-hd"><div class="ps-grab"></div><span><b id="psTitle">${esc(r.rid)} ${esc(r.nm)}</b><small>${esc(r.fl)}・檢視圖面</small></span><button type="button" data-ps="close" aria-label="關閉">✕</button></div><div class="ps-bd">${chips}${body}</div></div>`;
  }
  function wirePlan() {
    const d = $('planSheet'); let y0 = null;
    d.addEventListener('click', e => {
      if (e.target === d) { d.close(); return; } // 點背景
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.ps === 'close') { d.close(); return; }
      if (b.dataset.ps != null) { PS.i = +b.dataset.ps; drawPlan(); }
      else if (b.dataset.planWhole != null) { window.Plan.toggle(b.dataset.planWhole); drawPlan(); }
    });
    // 按住標題列往下拉也可以關
    const inner = () => d.querySelector('.ps-in');
    d.addEventListener('pointerdown', e => { const h = e.target.closest('.ps-hd'); if (h && !e.target.closest('button')) { y0 = e.clientY; h.setPointerCapture(e.pointerId); /* 鎖在標題列：鎖在 dialog 上，放開時會被當成點背景 */ } });
    d.addEventListener('pointermove', e => { if (y0 != null) inner().style.transform = `translateY(${Math.max(0, e.clientY - y0)}px)`; });
    const end = e => { if (y0 == null) return; const dy = e.clientY - y0; y0 = null; if (e.type === 'pointerup' && dy > 90) d.close(); else inner().style.transform = ''; };
    d.addEventListener('pointerup', end); d.addEventListener('pointercancel', end);
    d.addEventListener('close', () => { if (d.open) return; /* 關掉後馬上又開：close 事件晚到，不要清掉新的內容 */ document.documentElement.classList.remove('noscroll'); d.innerHTML = ''; PS = null; });
  }
  const seqLabel = it => `<b class="mono">${esc(it.code)}</b>${esc(it.name)}`;
  function renderG() {
    const s = S.g, O = overview();
    if (s.fl !== '全部' && !O.floors.includes(s.fl)) s.fl = O.floors[0] || '全部';
    const q = s.q.trim().toLowerCase();
    const state = r => {
      const P = r.parts.filter(p => p.steps.length).map(p => seqStatus(p, seqPct));
      const done = P.filter(p => p.done).length;
      return { n: P.length, done, st: !P.length ? 'none' : done === P.length ? 'done' : P.some(p => p.started) ? 'doing' : 'todo' };
    };
    // 有搜尋字就找全部樓層（房號不會重複，不用先切樓層）
    const base = O.rooms.filter(r => q ? (r.rid + ' ' + r.nm + ' ' + r.parts.map(p => p.steps.map(x => x.items.map(i => i.code + i.name + (i.color ? ' ' + i.color.m + i.color.f : '') + (i.spec ? ' ' + i.spec : '')).join(' ')).join(' ') + ' ' + p.none.map(seqName).join(' ')).join(' ')).toLowerCase().includes(q) : s.fl === '全部' || r.fl === s.fl)
      .map(r => ({ r, x: state(r) }));
    const cnt = k => base.filter(b => b.x.st === k).length;
    const list = base.filter(b => !s.st || b.x.st === s.st);
    const stTxt = { done: '全部完成', doing: '施工中', todo: '未開始', none: '無登記項目' };
    const part = p => {
      const t = seqStatus(p, seqPct), flat = SEQ_FLAT[p.part];
      const chain = p.steps.map(x => x.items.map(it => {
        const v = seqPct(it), li = it.refs.find(l => val(l) < 99.995);
        return `<button type="button" class="rv-i ${v >= 99.995 ? 'done' : !flat && t.next.includes(it) ? 'next' : ''}" data-g="go" data-li="${li == null ? it.refs[0] : li}" title="到登記畫面">${v >= 99.995 ? '✓ ' : ''}${seqLabel(it)}${flat ? `${it.refs.length} 樘` : ''}<small>${fp(v)}</small>${it.spec ? `<span class="rv-m">${esc(it.spec)}</span>` : ''}${it.color ? `<span class="rv-m" title="色彩計畫第 ${esc(it.color.p)} 張">${esc(it.color.m)}${it.color.f ? `<i>${it.color.f}</i>` : ''}</span>` : ''}</button>`;
      }).join('')).join('<span class="rv-a" aria-label="接著">›</span>');
      const refs = flat ? [].concat(...p.steps[0].items.map(i => i.refs)) : [];
      const none = p.none.length ? `<span class="rv-x" title="裝修表有列，網站沒有這個登記項目">${esc(p.none.map(seqName).join('、'))}（無登記項目）</span>` : '';
      const next = !p.steps.length ? '' : t.done ? '<span class="rv-ok">✓ 100%</span>' : flat ? `<span class="muted">完成</span> ${refs.filter(l => val(l) >= 99.995).length} / ${refs.length} 樘` : `<span class="muted">${t.started ? '接續' : '先做'}</span> ${t.next.map(seqLabel).join('、')}`;
      return `<div class="rv-p"><span class="rv-l">${p.part}</span><div class="rv-c">${chain}${none}</div><div class="rv-n">${next}</div></div>`;
    };
    let fl = '';
    const rows = list.map(({ r, x }) => {
      const head = r.fl !== fl && (q || s.fl === '全部') ? `<h3 class="rv-f mono">${esc(r.fl)}</h3>` : '';
      fl = r.fl;
      return `${head}<section class="rv"><div class="rv-h"><span><b class="mono">${esc(r.rid)}</b> ${esc(r.nm)}${r.inTable || DEMO ? '' : '<span class="kind">裝修表未列</span>'}</span><span class="rv-s ${x.st}">${stTxt[x.st]}${x.st === 'doing' ? `・${x.done}/${x.n} 部位 100%` : ''}</span>${x.n ? `<button type="button" class="rv-plan" data-g="plan" data-fl="${esc(r.fl)}" data-rid="${esc(r.rid)}" aria-label="${esc(r.rid)} 檢視圖面">檢視圖面</button>` : ''}</div>${r.parts.map(part).join('')}</section>`;
    }).join('');
    return `<div class="pg"><div class="tools"><div class="flchips">${['全部'].concat(O.floors).map(f => `<button type="button" data-g="fl" data-fl="${esc(f)}" class="${!q && f === s.fl ? 'on' : ''}">${esc(f)}</button>`).join('')}</div>
      <input id="g-search" type="search" data-gsearch="1" placeholder="搜尋全部樓層：房號、空間、代號、型號" value="${esc(s.q)}" aria-label="搜尋房間">
      <div class="flchips">${[['', '全部狀態', base.length], ['doing', '施工中', cnt('doing')], ['todo', '未開始', cnt('todo')], ['done', '全部完成', cnt('done')]].map(([k, t, n]) => `<button type="button" data-g="st" data-st="${k}" class="${s.st === k ? 'on' : ''}">${t} ${n}</button>`).join('')}</div></div>
      <p class="note">順序依室內裝修表由底層排到面層；地坪、牆面、天花各自排，彼此不分先後；鋁窗、防火門每個型號一格，沒有順序。防火門只列有防火時效的門與防火捲門。% 是該房間的施作完成 %（不含進料）。點項目可到登記畫面。地坪、牆面項目下方是色彩計畫的型號；「推定」＝色彩計畫沒列這間、依同類空間填。</p>
      ${rows || '<p class="empty">沒有符合的房間。</p>'}</div>`;
  }

  // ================= 繪製 =================
  const stage = () => $('stage');
  function render() {
    if ($('app').hidden || !ME) return;
    $('bars').innerHTML = bars();
    const st = stage();
    // 缺失改善（web/improve.js，#improve）與勸導單（web/ticket.js，#ticket）：各畫在自己的面板，
    // 不重畫（照片畫布與輸入中的內容要保留）；兩者共用 IMPROVE_API_URL 那支 Apps Script。
    const side = { D: ['improve', window.Improve, '缺失改善'], F: ['ticket', window.Ticket, '勸導單'] }[S.tab];
    st.hidden = !!side;
    $('improve').hidden = S.tab !== 'D'; $('ticket').hidden = S.tab !== 'F';
    if (side) {
      if (side[1]) side[1].show({
        apiUrl: CFG.IMPROVE_API_URL || '', demo: DEMO, userName: (ME && ME.name) || '',
        getToken: () => (tokenValid() ? AUTH.token : ''),
        needLogin: () => needLogin('登入已過期，請再登入一次（' + side[2] + '輸入中的內容會保留）。')
      });
      [...$('tabs').children].forEach(b => b.setAttribute('aria-selected', b.dataset.tab === S.tab));
      setNet();
      return;
    }
    const keep = {};
    st.querySelectorAll('[data-keep]').forEach(n => { keep[n.dataset.keep] = [n.scrollTop, n.scrollLeft]; });
    const ae = document.activeElement, fid = ae && st.contains(ae) ? ae.id : null;
    // 正在輸入的值（還沒觸發 change）：背景重繪（送出結果回來、圖面載入）後寫回，不會被清掉
    const typing = fid && ae.tagName === 'INPUT' && ae.type !== 'checkbox' ? ae.value : null;
    const y = window.scrollY;
    st.innerHTML = { A: renderA, C: renderC, E: renderE, G: renderG }[S.tab]();
    st.querySelectorAll('[data-keep]').forEach(n => { const k = keep[n.dataset.keep]; if (k) { n.scrollTop = k[0]; n.scrollLeft = k[1]; } });
    window.scrollTo(0, y);
    if (fid) {
      const n = $(fid);
      if (n) {
        if (typing != null && n.value !== typing) n.value = typing;
        n.focus({ preventScroll: true });
        if (n.type === 'search') n.setSelectionRange(n.value.length, n.value.length);
      }
    }
    [...$('tabs').children].forEach(b => b.setAttribute('aria-selected', b.dataset.tab === S.tab));
    setNet();
  }

  function bulkScope(scope) {
    if (scope === 'a-floor') return [floorLocs(S.a.ci, S.a.fl), `${CATS[S.a.ci].cat} ${S.a.fl} 整層`, '樓層'];
    if (scope === 'c-floor') return [floorLocs(S.c.ci, S.c.fl), `${CATS[S.c.ci].cat} ${S.c.fl} 整層`, '樓層'];
    if (scope === 'e-cell') { const [ii, f] = S.e.open; return [itemFloorLocs(ii, f), `${ITEMS[ii].code} ${f} 整層`, '樓層']; }
  }
  function draftFromV(li, v) { const c = changeFor(li, v); return LOCS[li].tag ? [c.f, c.s] : c.p; }

  // ================= 事件 =================
  function wire() {
    wirePlan();
    $('tabs').addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (!b) return; S.tab = b.dataset.tab; CF = null; render(); if (S.tab === 'G') window.scrollTo(0, S.g.y); });
    $('workDate').addEventListener('change', e => {
      const v = e.target.value;
      if (!v || v > TODAY || (GOLIVE && v < GOLIVE)) { toast(GOLIVE ? `施工日期要在 ${GOLIVE} 到 ${TODAY} 之間` : '施工日期不能晚於今天'); e.target.value = S.date; return; }
      S.date = v; DATE_TOUCHED = true; render();
    });
    $('bars').addEventListener('click', onClick);
    stage().addEventListener('click', onClick);
    stage().addEventListener('change', onChange);
    stage().addEventListener('input', e => { if (e.target.dataset.asearch) { S.a.q = e.target.value; render(); } else if (e.target.dataset.gsearch) { S.g.q = e.target.value; render(); } });
    stage().addEventListener('keydown', e => {
      if (e.key === 'Enter' && e.target.id && e.target.id.startsWith('mat-')) { e.preventDefault(); const i = +e.target.id.slice(4); submitMaterial(i, e.target.value); }
    });
    const menu = $('menu'), mb = $('menuBtn');
    mb.addEventListener('click', () => { menu.hidden = !menu.hidden; mb.setAttribute('aria-expanded', !menu.hidden); });
    document.addEventListener('click', e => { if (!menu.hidden && !menu.contains(e.target) && e.target !== mb) { menu.hidden = true; mb.setAttribute('aria-expanded', 'false'); } });
    menu.addEventListener('click', async e => {
      const b = e.target.closest('[data-m]'); if (!b) return;
      menu.hidden = true; mb.setAttribute('aria-expanded', 'false');
      const m = b.dataset.m;
      if (m === 'reload') reload();
      else if (m === 'flush') { NET = 'on'; flush(); }
      else if (m === 'recalc') { try { const j = await api('recalc', {}); toast('已重算 ' + (j.result.levels || 0) + ' 個層級'); } catch (er) { toast('重算失敗：' + (er.message || er.code)); } }
      else if (m === 'demoOffline') { const off = window.Demo.toggleOffline(); toast(off ? '示範：已模擬斷線，登記會留在待送佇列' : '示範：已恢復連線'); if (!off) { NET = 'on'; flush(); } }
      else if (m === 'demoOther') { const r = window.Demo.otherUser(); toast('示範：別人剛改了 ' + r.join('、') + '，網頁還不知道；去改這些房間試試衝突提示', 6000); }
      else if (m === 'demoReset') { window.Demo.reset(); OUTBOX = []; saveOutbox(); CONFLICTS = []; reload(); }
      else if (m === 'logout') logout();
    });
  }

  async function onClick(e) {
    const t = e.target.closest('button'); if (!t) return;
    const d = t.dataset;
    if (d.retry) { if (!starting) start(); return; }
    if (d.planWhole != null) { window.Plan.toggle(d.planWhole); render(); return; }
    if (d.cf) { if (d.cf === 'ok' && CF) { const c = CF; CF = null; render(); commit(c.changes, { level: c.level, label: c.label }); } else { CF = null; render(); } return; }
    if (d.cfl) {
      if (d.cfl !== 'mine') { CONFLICTS = []; render(); return; }
      if (STALE) { toast('資料更新中，請稍候幾秒再重送'); return; }
      // 依原批次的施工日期（與填寫層級）分批重送；送不出去的留在清單上
      const list = CONFLICTS.filter(c => IDX[c.id] != null); CONFLICTS = [];
      const groups = {};
      list.forEach(c => { const k = (c.date || S.date) + '|' + (c.level || '代號'); (groups[k] = groups[k] || []).push(c); });
      for (const k of Object.keys(groups)) {
        const g = groups[k], [date, level] = k.split('|');
        const reason = g.map(c => c.reason).find(Boolean) || '';
        const ok = await commit(g.map(c => Object.assign({ li: IDX[c.id] }, c.mine)), { level, label: '衝突重送' }, { force: true, reason, date });
        if (!ok) CONFLICTS = CONFLICTS.concat(g);
      }
      render();
      return;
    }
    if (d.bulk) {
      if (d.bulk === 'a-room') { ROOMS[S.a.ri].locs.forEach(li => { S.a.draft[li] = draftFromV(li, +d.v); }); render(); return; }
      const [locs, label, level] = bulkScope(d.bulk); askBulk(locs, +d.v, label, level); return;
    }
    if (d.set !== undefined) {
      const li = +d.set;
      if (S.tab === 'A' && S.a.view === 'loc') { S.a.draft[li] = draftFromV(li, +d.v); render(); }
      else commit([changeFor(li, +d.v)], { level: '代號', label: ITEMS[LOCS[li].ii].code + ' ' + LOCS[li].rid });
      return;
    }
    if (d.cl !== undefined) { const li = +d.cl; commit([changeFor(li, +d.v)], { level: '代號層', label: ITEMS[LOCS[li].ii].code + ' 不分樓層' }); return; }
    if (d.tg !== undefined) {
      const li = +d.tg, k = +d.k;
      if (S.tab === 'A' && S.a.view === 'loc') { const base = (S.a.draft[li] || tagVals(li)).slice(); base[k] = base[k] >= 99.995 ? 0 : 100; S.a.draft[li] = base; render(); }
      else { const t2 = tagVals(li).slice(); t2[k] = t2[k] >= 99.995 ? 0 : 100; commit([{ li, f: t2[0], s: t2[1] }], { level: '代號', label: LOCS[li].rid }); }
      return;
    }
    if (d.mat !== undefined) { const n = $('mat-' + d.mat); submitMaterial(+d.mat, n && n.value); return; }
    if (d.mhist !== undefined) { const o = ITEMS[+d.mhist]; const cl = codeLoc(+d.mhist); showHistory(cl != null ? [LOCS[cl].id] : [], o.lv, o.code + ' 代號層'); return; }
    if (d.a) {
      const s = S.a; CF = null;
      if (d.a === 'cat') { s.ci = +d.ci; s.view = 'fl'; }
      else if (d.a === 'fl') { s.fl = d.fl; s.view = d.fl === CODE_FL ? 'code' : 'room'; s.q = ''; }
      else if (d.a === 'room') { s.ri = +d.ri; s.view = 'loc'; s.draft = {}; }
      else if (d.a === 'go') { if (Object.keys(s.draft).length && !confirm('有未儲存的變更，確定離開？')) return;
        s.draft = {}; s.from = '';
        if (d.v === 'ov') { s.view = 'room'; S.tab = 'G'; render(); window.scrollTo(0, S.g.y); return; } // 回到原本捲動的位置
        s.view = d.v;
      }
      else if (d.a === 'cancel') s.draft = {};
      else if (d.a === 'hist') { const r = ROOMS[s.ri]; showHistory(r.locs.map(l => LOCS[l].id), '', r.rid + ' ' + r.nm); return; }
      else if (d.a === 'save') {
        const ch = [];
        Object.keys(s.draft).forEach(k => { const li = +k, v = s.draft[k]; ch.push(LOCS[li].tag ? { li, f: v[0], s: v[1] } : { li, p: v }); });
        const r = ROOMS[s.ri];
        const ok = await commit(ch, { level: '房間', label: `${CATS[s.ci].cat} ${r.fl} ${r.rid}` });
        if (ok) s.draft = {};
      }
      window.scrollTo(0, 0);
      render(); return;
    }
    if (d.c) {
      const s = S.c;
      if (d.c === 'fl') { s.fl = d.fl; CF = null; render(); }
      else if (d.c === 'col') askBulk(itemFloorLocs(+d.ii, s.fl), 100, `${ITEMS[+d.ii].code} ${s.fl} 整欄`, '樓層');
      else if (d.c === 'row') { const r = ROOMS[+d.ri]; askBulk(r.locs, 100, `${r.rid} 整列`, '房間'); }
      return;
    }
    if (d.g === 'plan') { openPlan(d.fl, d.rid); return; }
    if (d.g) {
      const s = S.g; CF = null;
      if (d.g === 'fl') { s.fl = d.fl; s.q = ''; }
      else if (d.g === 'st') s.st = d.st;
      else if (d.g === 'go') {
        if (Object.keys(S.a.draft).length && !confirm('登記畫面有未儲存的變更，確定離開？')) return;
        const l = LOCS[+d.li];
        s.y = window.scrollY;
        S.a = { view: 'loc', ci: l.ci, fl: l.fl, ri: l.ri, q: '', draft: {}, from: 'G' }; S.tab = 'A';
        render(); window.scrollTo(0, 0); return;
      }
      s.y = 0; render(); return;
    }
    if (d.e) {
      const s = S.e; CF = null;
      if (d.e === 'cat') { s.ci = +d.ci; s.open = null; }
      else if (d.e === 'cell') s.open = [+d.ii, d.fl];
      else if (d.e === 'close') s.open = null;
      render(); return;
    }
  }

  function onChange(e) {
    const t = e.target, d = t.dataset;
    if (d.setin !== undefined) {
      const li = +d.setin;
      if (t.value === '') { t.value = r2(val(li)); return; }
      if (S.tab === 'A' && S.a.view === 'loc') { S.a.draft[li] = draftFromV(li, t.value); render(); }
      else commit([changeFor(li, t.value)], { level: '代號', label: ITEMS[LOCS[li].ii].code + ' ' + LOCS[li].rid }).then(ok => { if (!ok) render(); });
    } else if (d.clin !== undefined) {
      const li = +d.clin;
      if (t.value === '') { t.value = r2(val(li)); return; }
      commit([changeFor(li, t.value)], { level: '代號層', label: ITEMS[LOCS[li].ii].code + ' 不分樓層' }).then(ok => { if (!ok) render(); });
    } else if (d.tgc !== undefined) {
      const li = +d.tgc, k = +d.k; const t2 = tagVals(li).slice(); t2[k] = t.checked ? 100 : 0;
      commit([{ li, f: t2[0], s: t2[1] }], { level: '代號', label: LOCS[li].rid }).then(ok => { if (!ok) render(); });
    } else if (d.csel === 'cat') { S.c.ci = +t.value; S.c.fl = null; CF = null; render(); }
  }

  // ================= 啟動 =================
  const locSig = locs => locs.map(a => a[0]).join('|');
  const resetViews = () => { S.a = { view: 'cat', ci: null, fl: null, ri: null, q: '', draft: {} }; S.c.fl = null; S.e.open = null; CF = null; };
  async function start() {
    if (starting) return;
    starting = true;
    try { await startInner(); } finally { starting = false; }
  }
  async function startInner() {
    $('login').hidden = true; $('app').hidden = false;
    $('demoTag').hidden = !DEMO;
    document.querySelectorAll('[data-m^="demo"]').forEach(b => { b.hidden = !DEMO; });
    // 已有畫面資料（重新載入、自動重試、換日）：沿用目前畫面，背景更新；
    // 否則先用手機裡上次的資料畫面，背景再更新；快照壞掉就丟掉、照沒有快照處理
    let snap = null, sig = '';
    if (ME && LOCS.length) {
      snap = true; sig = locSig(LOCS.map(l => [l.id]));
      STALE = STALE || new Date().toLocaleString('zh-TW', { hour12: false }); STALE_ERR = ''; render();
    } else {
      const sn = loadSnap();
      if (sn) {
        try {
          ME = sn.user; loadOutbox(); ingest(Object.assign({}, sn, { today: localToday() })); STALE = sn.savedAt || '上次'; STALE_ERR = '';
          snap = true; sig = locSig(sn.locs);
          ready();
        } catch (e) {
          console.warn('手機裡上次的資料無法使用，改為重新讀取', e);
          dropSnap(); snap = null; sig = ''; STALE = ''; ME = null;
        }
      }
    }
    if (!snap) {
      STALE = ''; STALE_ERR = '';
      $('stage').innerHTML = '<p class="empty">讀取資料中…（第一次約需 10～20 秒，之後會先顯示上次的資料）</p>';
    }
    const t0 = Date.now();
    try {
      const j = await api('bootstrap', {});
      if (j.t) console.info('bootstrap 伺服器耗時（毫秒，累計）', j.t);
      // 位置清單或帳號變了：畫面狀態（以索引記的草稿、選到的房間、衝突清單）一律重設
      if (sig && (locSig(j.locs) !== sig || !ME || j.user.email !== ME.email)) { resetViews(); CONFLICTS = []; }
      STALE = ''; STALE_ERR = '';
      if (NET === 'forbidden') NET = 'on';
      ME = j.user;
      loadOutbox();
      ingest(j);
      // 讀取期間剛送出成功的批次：bootstrap 可能是送出前讀的，重新套用伺服器回傳的結果
      RECENT.filter(x => x.t >= t0).forEach(x => applyResult(x.b, x.res, true));
      saveSnap(j);
    } catch (e) {
      if (e.code === 'forbidden') { dropSnap(); STALE = ''; STALE_ERR = ''; showLogin(`${e.email || ''} 尚未核准：${e.message || '請管理者在試算表「人員」表勾選「核准」，勾選後重新整理此頁即可使用'}`, true); return; }
      if (e.code === 'auth' && !(snap && navigator.onLine === false)) { needLogin(e.message); afterLogin = start; return; }
      let pending = 0;
      try { pending = cleanOutbox(localStorage.getItem(obKey())).list.length; } catch (x) { /* 忽略 */ }
      if (snap) { STALE_ERR = e.message || e.code || '無法連線'; render(); return; }
      $('stage').innerHTML = `<p class="empty">讀取失敗：${esc(e.message || e.code)}。${pending ? `手機裡還有 ${pending} 批未送出的登記，連線後按重試會自動送出。` : ''}<button type="button" class="btn" id="retryBtn">重試</button></p>`;
      $('retryBtn').onclick = start;
      return;
    }
    ready();
  }
  function ready() {
    $('who').textContent = ME.name + (ME.role === 'editor' ? '（編輯者）' : '');
    $('who').title = ME.email;
    document.querySelector('[data-m="recalc"]').hidden = ME.role !== 'editor';
    const wd = $('workDate');
    wd.max = TODAY; if (GOLIVE) wd.min = GOLIVE;
    if (!DATE_TOUCHED || S.date > TODAY) S.date = TODAY;
    if (GOLIVE && S.date < GOLIVE) S.date = TODAY;
    wd.value = S.date;
    if (S.a.ci != null && !CATS[S.a.ci]) S.a = { view: 'cat', ci: null, fl: null, ri: null, q: '', draft: {} };
    if (!CATS[S.c.ci]) S.c.ci = 0;
    if (!CATS[S.e.ci]) S.e.ci = 0;
    render();
    if (!STALE) flush();
  }
  async function reload() { CF = null; await start(); }
  function logout() {
    if (OUTBOX.length && !confirm(`還有 ${OUTBOX.length} 批登記沒送出，登出後會留在這支手機，下次用同一帳號登入時才會送出。確定登出？`)) return;
    try { sessionStorage.removeItem('idtoken'); sessionStorage.removeItem('demo'); } catch (e) { /* 忽略 */ }
    dropSnap();
    if (!DEMO && window.google && google.accounts) google.accounts.id.disableAutoSelect();
    location.reload();
  }

  function boot() {
    wire();
    $('recheckBtn').addEventListener('click', () => { if (tokenValid()) start(); else showLogin('登入已過期，請再登入一次。'); });
    $('demoBtn').addEventListener('click', () => { DEMO = true; try { sessionStorage.setItem('demo', '1'); } catch (e) { /* 忽略 */ } start(); });
    const qs = new URLSearchParams(location.search);
    let demoSaved = false;
    try { demoSaved = sessionStorage.getItem('demo') === '1'; } catch (e) { /* 忽略 */ }
    if (qs.get('demo') === '1' || demoSaved) { DEMO = true; start(); return; }
    let t = null;
    try { t = sessionStorage.getItem('idtoken'); } catch (e) { /* 忽略 */ }
    if (t) { setToken(t); if (tokenValid()) { start(); return; } }
    showLogin();
  }
  boot();
})();
