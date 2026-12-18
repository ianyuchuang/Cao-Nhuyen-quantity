// 缺失改善分頁（「工項進度登記」上方分頁「缺失改善」）
//
// - 資料：另一支 Apps Script（綁定「高軟缺失列表」試算表），網址在 config.js 的 IMPROVE_API_URL。
// - 登入：沿用本站的 Google 登入，每次請求帶 ID token；後端驗證後只允許「工項進度登記」人員表已核准的人。
// - 畫面放在 #improve，不放進 #stage：app.js 的 render() 會整個重畫 #stage，照片畫布會被洗掉。
// - 照片框選編輯器仿亞灣工地現場回報系統；照片用 FileReader 讀成 data: 網址（CSP 不開 blob:）。
// - 表單內容（說明、照片）屬於某一個缺失項目（formKey）：換到別的項目前會先確認並清空，
//   不會把 A 項打的內容送到 B 項。重新整理清單也不會自動改選別的項目。
// - 送出時每段附上畫面上看到的舊資料（expect），後端比對不同就回 conflict，避免覆蓋別人剛寫的內容。
(function () {
  'use strict';

  const MAX_IMAGE_SIZE = 1600;
  const JPEG_QUALITY = 0.78;
  const STAGE_LABEL = { during: '改善中', after: '改善後' };
  const STAGES = ['during', 'after'];
  const LIST_TIMEOUT_MS = 60000;
  const SUBMIT_TIMEOUT_MS = 180000;
  const HANDLE_CSS_PX = 12;       // 框選角點畫出來的大小（螢幕像素）
  const HIT_CSS_PX_TOUCH = 22;    // 手指點角點的容許半徑（螢幕像素）
  const HIT_CSS_PX_MOUSE = 12;

  let ctx = null;          // app.js 傳入：{ apiUrl, getToken, demo, needLogin }
  let built = false;
  let loaded = false;
  let items = [];
  let current = null;      // 目前選取（且還在清單裡）的項目
  let formKey = '';        // 表單內容屬於哪一項（keyOf）；空字串＝還沒選過
  let shown = { doc: '', item: '' };   // 下拉選單目前確定的值（取消切換時還原用）
  let dateEdited = { during: false, after: false };
  let listPending = null;  // 讀取清單中的 Promise（避免重複請求）
  let submitting = false;

  const $ = id => document.getElementById(id);
  const val = id => { const el = $(id); return el ? String(el.value || '').trim() : ''; };
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const errMsg = e => (e && e.message) || String(e || '發生未知錯誤');
  const cut = (s, n) => { s = String(s || '').replace(/\s+/g, ' '); return s.length > n ? s.slice(0, n) + '…' : s; };
  const keyOf = x => (x ? x.docNo + '\u0001' + x.item : '');
  const docOfKey = k => String(k || '').split('\u0001')[0];
  const itemOfKey = k => String(k || '').split('\u0001')[1] || '';

  /** 台北時間的今天（yyyy-mm-dd），跟後端 Asia/Taipei 一致。 */
  function isoToday() {
    try {
      const s = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    } catch (e) { /* 舊瀏覽器沒有時區資料，改用固定 +8（台灣沒有日光節約） */ }
    return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  }

  /** 送出後結果不明（可能已寫入）的錯誤：網路中斷、逾時、非 JSON 回應、後端未預期錯誤。 */
  function ambiguousError(text) {
    const e = new Error(text);
    e.ambiguous = true;
    return e;
  }

  /** app.js 切到「缺失改善」分頁時呼叫。 */
  function show(c) {
    ctx = c;
    const root = $('improve');
    if (!root) return;
    if (ctx.demo) {
      root.innerHTML = '<p class="empty">示範模式不提供缺失改善（要用 Google 帳號登入才能讀寫缺失試算表）。</p>';
      built = false; loaded = false;
      return;
    }
    if (!ctx.apiUrl) {
      root.innerHTML = '<p class="empty">缺失改善尚未設定後端網址（web/config.js 的 IMPROVE_API_URL）。</p>';
      built = false; loaded = false;
      return;
    }
    if (!built) build(root);
    else refreshDates();
    if (!loaded) loadList();
  }

  /* ---------------------------------------------------------------- 畫面 */

  function stageHtml(p) {
    const L = STAGE_LABEL[p];
    return `<section class="imp-card">
      <h3>${L}<span class="muted imp-sub">選填</span></h3>
      <div id="imp-${p}-exists" class="imp-exists" hidden></div>
      <div class="imp-grid">
        <label class="imp-f">${L}日期<input id="imp-${p}-date" type="date"></label>
        <label class="imp-f imp-full">${L}說明<textarea id="imp-${p}-note" maxlength="2000" rows="3"></textarea></label>
      </div>
      <input id="imp-${p}-camera" type="file" accept="image/*" capture="environment" hidden>
      <input id="imp-${p}-file" type="file" accept="image/*" hidden>
      <div class="imp-row">
        <button type="button" class="btn pri" data-imp-pick="imp-${p}-camera">拍照</button>
        <button type="button" class="btn" data-imp-pick="imp-${p}-file">從相簿選擇</button>
      </div>
      <p id="imp-${p}-status" class="muted imp-status">尚未載入照片</p>
      <canvas id="imp-${p}-canvas" class="imp-canvas" hidden></canvas>
      <label class="imp-check"><input id="imp-${p}-stamp" type="checkbox" checked> 照片右下角壓上日期（用時間相機拍、照片已有日期時取消勾選）</label>
      <div class="imp-row">
        <button type="button" class="btn imp-warn" data-imp-tool="add" data-p="${p}">新增框選</button>
        <button type="button" class="btn" data-imp-tool="del" data-p="${p}">刪除選取框</button>
        <button type="button" class="btn" data-imp-tool="undo" data-p="${p}">復原</button>
        <button type="button" class="btn" data-imp-tool="clear" data-p="${p}">清除照片</button>
      </div>
    </section>`;
  }

  function build(root) {
    root.innerHTML = `<div class="imp">
      <div id="imp-msg" class="imp-msg" role="status" aria-live="polite" hidden></div>
      <section class="imp-card">
        <h3>專管缺失改善回報</h3>
        <div class="imp-grid">
          <label class="imp-f">文件編號（未結案）<select id="imp-doc"><option value="">讀取中…</option></select></label>
          <label class="imp-f">缺失項次<select id="imp-item" disabled><option value="">請先選文件編號</option></select></label>
        </div>
        <div class="imp-row">
          <span id="imp-info" class="muted imp-grow"></span>
          <button type="button" class="btn" id="imp-reload">重新整理清單</button>
        </div>
        <div id="imp-detail" class="imp-detail" hidden></div>
      </section>
      <form id="imp-form" hidden novalidate>
        ${stageHtml('during')}
        ${stageHtml('after')}
        <section class="imp-card">
          <p class="muted">「改善中」「改善後」至少填一段；有填的那段一定要寫說明，照片可之後再補。按「新增框選」後在照片上拖曳畫框，單點一下產生預設框；拖曳框內可移動，拖曳四角可調整大小。有勾「壓上日期」的，送出時照片右下角會壓上該段日期。</p>
          <button type="submit" class="btn pri imp-submit" id="imp-submit">送出改善回報</button>
        </section>
      </form>
    </div>`;

    items = []; current = null; formKey = ''; shown = { doc: '', item: '' };
    submitting = false;
    $('imp-doc').addEventListener('change', onDocChange);
    $('imp-item').addEventListener('change', onItemChange);
    $('imp-reload').addEventListener('click', () => loadList());
    $('imp-form').addEventListener('submit', submit);
    root.querySelectorAll('[data-imp-pick]').forEach(b => b.addEventListener('click', () => $(b.dataset.impPick).click()));
    root.querySelectorAll('[data-imp-tool]').forEach(b => b.addEventListener('click', () => {
      const p = b.dataset.p;
      ({ add: addFrame, del: deleteSelectedFrame, undo: undoPhoto, clear: clearPhoto })[b.dataset.impTool](p);
    }));
    Object.keys(editors).forEach(p => {
      editors[p] = createEditor(p);
      const ed = editors[p];
      ed.canvas = $('imp-' + p + '-canvas');
      ed.context = ed.canvas.getContext('2d');
      ed.canvas.addEventListener('pointerdown', e => onPointerDown(p, e));
      ed.canvas.addEventListener('pointermove', e => onPointerMove(p, e));
      ed.canvas.addEventListener('pointerup', e => onPointerUp(p, e));
      ed.canvas.addEventListener('pointercancel', e => onPointerUp(p, e));
      ed.canvas.addEventListener('lostpointercapture', e => onPointerUp(p, e));
      $('imp-' + p + '-camera').addEventListener('change', e => loadPhoto(p, e));
      $('imp-' + p + '-file').addEventListener('change', e => loadPhoto(p, e));
      const markEdited = () => { dateEdited[p] = true; };
      $('imp-' + p + '-date').addEventListener('input', markEdited);
      $('imp-' + p + '-date').addEventListener('change', markEdited);
    });
    resetDates();
    built = true;
  }

  /** 日期回到今天、「壓上日期」回到勾選。 */
  function resetDates() {
    const today = isoToday();
    STAGES.forEach(p => {
      const el = $('imp-' + p + '-date');
      el.max = today;
      el.value = today;
      dateEdited[p] = false;
      $('imp-' + p + '-stamp').checked = true;
    });
  }

  /** 再次進入分頁時：沒被手動改過的日期換成今天（跨日沒重新整理網頁的情況），上限一律是今天。 */
  function refreshDates() {
    const today = isoToday();
    STAGES.forEach(p => {
      const el = $('imp-' + p + '-date');
      if (!el) return;
      el.max = today;
      if (!dateEdited[p] && !submitting) el.value = today;
    });
  }

  function hasUnsaved() {
    return STAGES.some(p => val('imp-' + p + '-note') !== '' || (editors[p] && editors[p].loaded));
  }

  /** 清空表單內容（說明、照片、日期、壓日期勾選）。 */
  function clearInputs() {
    STAGES.forEach(p => { $('imp-' + p + '-note').value = ''; clearPhoto(p); });
    resetDates();
  }

  /** 要把表單換到 nextKey 那一項：有未送出內容就確認；取消回傳 false。 */
  function confirmSwitch(nextKey) {
    if (!formKey || nextKey === formKey || !hasUnsaved()) return true;
    if (!confirm('切換項目會清除尚未送出的內容，確定切換？')) return false;
    clearInputs();
    return true;
  }

  function msg(text, type) {
    const el = $('imp-msg');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'imp-msg ' + (type || 'info');
    el.hidden = !text;
    if (type === 'error') el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  /** 送出中鎖住選單、重新整理與整個表單。 */
  function setBusy(on) {
    submitting = on;
    const form = $('imp-form');
    if (form) form.querySelectorAll('input, textarea, button, select').forEach(el => { el.disabled = on; });
    $('imp-doc').disabled = on;
    $('imp-item').disabled = on || !val('imp-doc');
    $('imp-reload').disabled = on || !!listPending;
  }

  /* ---------------------------------------------------------------- 清單 */

  function loadList() {
    if (listPending) return listPending;
    listPending = doLoadList().finally(() => {
      listPending = null;
      const btn = $('imp-reload');
      if (btn) btn.disabled = submitting;
    });
    return listPending;
  }

  async function doLoadList() {
    const btn = $('imp-reload');
    btn.disabled = true;
    msg('正在讀取未結案缺失…', 'info');
    try {
      const r = await call('list', {}, LIST_TIMEOUT_MS);
      if (!$('imp-doc')) return;   // 讀取中分頁被重建（例如切到示範模式）
      items = Array.isArray(r.items) ? r.items : [];
      loaded = true;
      // 只保留原本選的那一項（用新資料），不自動改選別項；current 一律重新對應，不會留著舊物件。
      const prevKey = keyOf(current);
      fillDocs(shown.doc);
      const doc = val('imp-doc');
      const picked = renderItems(doc, doc && doc === shown.doc ? shown.item : '');
      const lost = !!prevKey && keyOf(picked) !== prevKey;
      current = picked;
      if (current) formKey = keyOf(current);
      shown = { doc, item: val('imp-item') };
      renderDetail();
      $('imp-info').textContent = `未結案 ${items.length} 項・讀取時間 ${r.fetchedAt || ''}`;
      if (lost) {
        // 原項目已結案／被刪：表單隱藏，但輸入中的內容先保留（選回同一項會再出現；選別項時會詢問是否清除）。
        msg('原選取項目已結案或已被移除' + (hasUnsaved() ? '，尚未送出的內容先保留（選其他項目時會詢問是否清除）。' : '。'), 'info');
      } else {
        msg('', '');
      }
    } catch (e) {
      if (!$('imp-doc')) return;
      // 之前讀過清單就保留原本的選單，只顯示錯誤
      if (!loaded) {
        $('imp-doc').innerHTML = '<option value="">清單讀取失敗</option>';
        shown = { doc: '', item: '' };
      }
      msg('讀取失敗：' + errMsg(e), 'error');
    }
  }

  function fillDocs(selected) {
    const counts = {};
    items.forEach(x => { counts[x.docNo] = (counts[x.docNo] || 0) + 1; });
    const docs = Object.keys(counts).sort().reverse();
    $('imp-doc').innerHTML = `<option value="">請選擇文件編號（${docs.length} 份）</option>` +
      docs.map(d => `<option value="${esc(d)}">${esc(d)}（${counts[d]} 項未結案）</option>`).join('');
    $('imp-doc').value = selected && counts[selected] ? selected : '';
    $('imp-doc').disabled = submitting;
  }

  /** 依文件編號重建項次選單，選 wantItem（存在的話）；回傳選到的項目或 null。 */
  function renderItems(doc, wantItem) {
    const sel = $('imp-item');
    if (!doc) {
      sel.innerHTML = '<option value="">請先選文件編號</option>';
      sel.disabled = true;
      return null;
    }
    const list = items.filter(x => x.docNo === doc).sort((a, b) => a.item.localeCompare(b.item, 'zh-Hant', { numeric: true }));
    sel.innerHTML = `<option value="">請選擇項次（${list.length} 項）</option>` + list.map(x =>
      `<option value="${esc(x.item)}">項次 ${esc(x.item)}｜${esc(x.location || '未填位置')}｜${esc(cut(x.description, 28))}${x.status === '已完成' ? '［已完成，待結案］' : ''}</option>`).join('');
    sel.disabled = submitting;
    const hit = wantItem ? list.find(x => x.item === wantItem) : null;
    sel.value = hit ? hit.item : '';
    return hit || null;
  }

  function onDocChange() {
    const doc = val('imp-doc');
    // 換到別的文件編號：表單內容（屬於 formKey 那一項）會用不上，先確認。
    // 選回「請選擇」不算換項目（表單只是隱藏，內容保留）。
    if (doc && formKey && docOfKey(formKey) !== doc && hasUnsaved()) {
      if (!confirm('切換項目會清除尚未送出的內容，確定切換？')) {
        $('imp-doc').value = shown.doc;
        return;
      }
      clearInputs();
    }
    // 手動選文件編號：回到原本那一項；只有一項時直接選它
    let want = '';
    if (formKey && docOfKey(formKey) === doc) want = itemOfKey(formKey);
    else if (doc && items.filter(x => x.docNo === doc).length === 1) want = items.find(x => x.docNo === doc).item;
    current = renderItems(doc, want);
    if (current) formKey = keyOf(current);
    shown = { doc, item: val('imp-item') };
    renderDetail();
  }

  function onItemChange() {
    const doc = val('imp-doc'), item = val('imp-item');
    const next = items.find(x => x.docNo === doc && x.item === item) || null;
    if (next && !confirmSwitch(keyOf(next))) {
      $('imp-item').value = shown.item;
      return;
    }
    current = next;
    if (current) formKey = keyOf(current);
    shown = { doc, item };
    renderDetail();
  }

  function photoBox(title, url, date, note) {
    const img = url
      ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer"><img src="${esc(url)}" alt="${esc(title)}照片" loading="lazy"></a>`
      : '<div class="imp-nophoto">尚無照片</div>';
    return `<div class="imp-photo"><b>${esc(title)}${date ? '　' + esc(date) : ''}</b>${img}${note ? `<p>${esc(note)}</p>` : ''}</div>`;
  }

  function renderDetail() {
    const box = $('imp-detail'), form = $('imp-form');
    if (!current) { box.hidden = true; box.innerHTML = ''; form.hidden = true; return; }
    const x = current;
    const done = x.status === '已完成';
    box.innerHTML = `<dl>
        <dt>案號</dt><dd>${esc(x.docNo)} 項次 ${esc(x.item)}</dd>
        <dt>狀態</dt><dd><span class="imp-badge${done ? ' ok' : ''}">${esc(x.status || '未完成')}</span>${x.flag && x.flag !== '-' ? '　' + esc(x.flag) : ''}</dd>
        <dt>督導日期</dt><dd>${esc(x.date || '—')}</dd>
        <dt>位置</dt><dd>${esc(x.location || '—')}</dd>
        <dt>負責</dt><dd>${esc([x.team, x.owner].filter(Boolean).join(' / ') || '—')}</dd>
        <dt>缺失說明</dt><dd>${esc(x.description || '—')}</dd>
      </dl>
      <div class="imp-photos">${photoBox('改善前', x.before.url, x.date, '')}${photoBox('改善中', x.during.url, x.during.date, x.during.note)}${photoBox('改善後', x.after.url, x.after.date, x.after.note)}</div>`;
    box.hidden = false;
    STAGES.forEach(p => {
      const old = x[p], el = $('imp-' + p + '-exists');
      el.hidden = !(old.date || old.note || old.url);
      el.textContent = el.hidden ? '' : `此項已有${STAGE_LABEL[p]}資料（${old.date || '無日期'}）。這段有填就會覆蓋日期與說明；有附照片才會換照片。`;
    });
    form.hidden = false;
  }

  /* ---------------------------------------------------------------- 送出 */

  async function submit(e) {
    e.preventDefault();
    if (submitting) return;
    if (listPending) { msg('清單讀取中，請稍候再送出。', 'info'); return; }
    setBusy(true);
    try {
      if (!current) throw new Error('請先選擇缺失項目。');
      const today = isoToday();
      const stages = [], overwrite = [];
      STAGES.forEach(p => {
        const note = val('imp-' + p + '-note');
        const hasPhoto = editors[p].loaded;
        if (!note && !hasPhoto) return;
        if (!note) throw new Error(STAGE_LABEL[p] + '：請填寫說明。');
        const date = val('imp-' + p + '-date');
        if (!date) throw new Error(STAGE_LABEL[p] + '：請選擇日期。');
        if (date > today) throw new Error(STAGE_LABEL[p] + '：日期不能晚於今天。');
        const old = current[p] || {};
        if (old.date || old.note || (hasPhoto && old.url)) overwrite.push(STAGE_LABEL[p]);
        stages.push({
          stage: p, date, note,
          photo: hasPhoto ? finalPhoto(p, date, $('imp-' + p + '-stamp').checked) : '',
          // 畫面上看到的舊資料；後端比對不同（別人剛改過）就拒絕，避免覆蓋
          expect: { date: old.date || '', note: old.note || '', url: old.url || '' }
        });
      });
      if (!stages.length) throw new Error('請至少填寫「改善中」或「改善後」其中一段。');
      if (overwrite.length && !confirm(`${current.docNo} 項次 ${current.item} 的「${overwrite.join('、')}」已有資料，送出會覆蓋。確定送出？`)) {
        msg('已取消送出。', 'info');
        return;
      }
      msg('正在上傳照片並寫入缺失試算表，請勿關閉網頁…', 'info');
      const target = { docNo: current.docNo, item: current.item };
      const key = keyOf(target);
      const r = await call('submit', { docNo: target.docNo, item: target.item, stages }, SUBMIT_TIMEOUT_MS);
      if (r.item) items = items.map(x => (keyOf(x) === key ? r.item : x));
      // 只處理送出的那一項（仍是目前選取時才清表單、重畫）
      if (formKey === key) clearInputs();
      if (keyOf(current) === key) {
        if (r.item) current = r.item;
        renderDetail();
      }
      msg(`已送出：${target.docNo} 項次 ${target.item}（${(r.savedStages || []).join('、')}）。`, 'ok');
    } catch (err) {
      msg(errMsg(err) + (err && err.ambiguous ? '\n資料可能已寫入；重送前請先按「重新整理清單」確認。' : ''), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function call(action, data, timeoutMs) {
    const token = ctx.getToken();
    if (!token) { ctx.needLogin(); throw new Error('登入已過期，請重新登入後再試。'); }
    const ac = typeof AbortController === 'function' ? new AbortController() : null;
    let timedOut = false;
    const timer = ac && timeoutMs ? setTimeout(() => { timedOut = true; ac.abort(); }, timeoutMs) : null;
    try {
      let r;
      try {
        r = await fetch(ctx.apiUrl, {
          method: 'POST', redirect: 'follow', credentials: 'omit',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ action, token, data: data || {} }),
          signal: ac ? ac.signal : undefined
        });
      } catch (e) {
        throw ambiguousError(timedOut ? '缺失改善後端回應逾時。' : '無法連線到缺失改善後端，請檢查網路。');
      }
      if (!r.ok) throw ambiguousError('缺失改善後端暫時無法回應（' + r.status + '）');
      let j;
      try { j = await r.json(); } catch (e) {
        throw ambiguousError(timedOut ? '缺失改善後端回應逾時。' : '缺失改善後端回應格式錯誤（請確認已部署為網頁應用程式、存取權「任何人」）');
      }
      if (!j || !j.ok) {
        if (j && j.error === 'auth') ctx.needLogin();
        const msgText = (j && j.message) || '操作失敗';
        // auth / forbidden / bad_request / conflict / closed / not_found / busy 都是寫入前就擋下的
        if (!j || !j.error || j.error === 'server') throw ambiguousError(msgText);
        const err = new Error(msgText);
        err.code = j.error;
        throw err;
      }
      return j;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /* ---------------------------------------------------------------- 照片框選（仿亞灣） */

  function createEditor(p) {
    return { prefix: p, canvas: null, context: null, base: null, loaded: false, tool: '', shapes: [], selected: -1, drag: null, history: [], loadToken: 0 };
  }
  const editors = { during: null, after: null };

  function status(p, text, bad) {
    const el = $('imp-' + p + '-status');
    el.textContent = text;
    el.classList.toggle('imp-bad', !!bad);
  }

  function loadPhoto(p, event) {
    const input = event.target;
    const file = input.files && input.files[0];
    if (!file) return;
    if (!file.type || file.type.indexOf('image/') !== 0) { input.value = ''; status(p, '檔案格式不正確', true); return; }
    const ed = editors[p];
    const token = ++ed.loadToken;
    ed.loaded = false;
    ed.canvas.hidden = true;
    status(p, '正在讀取照片：' + file.name);
    const fail = text => { if (token !== ed.loadToken) return; input.value = ''; ed.loaded = false; ed.canvas.hidden = true; status(p, text, true); };
    const reader = new FileReader();
    reader.onerror = () => fail('無法讀取此檔案');
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => fail('瀏覽器無法開啟此照片，請改用 JPG／PNG');
      image.onload = () => {
        try {
          if (token !== ed.loadToken) return;
          const sw = image.naturalWidth || image.width, sh = image.naturalHeight || image.height;
          if (!sw || !sh) throw new Error('無法取得照片尺寸');
          const ratio = Math.min(1, MAX_IMAGE_SIZE / Math.max(sw, sh));
          const w = Math.max(1, Math.round(sw * ratio)), h = Math.max(1, Math.round(sh * ratio));
          ed.canvas.width = w; ed.canvas.height = h;
          ed.context = ed.canvas.getContext('2d');
          ed.base = document.createElement('canvas');
          ed.base.width = w; ed.base.height = h;
          const bc = ed.base.getContext('2d');
          bc.fillStyle = '#ffffff';          // 透明 PNG 轉 JPEG 時底色是白的，預覽也一致
          bc.fillRect(0, 0, w, h);
          bc.drawImage(image, 0, 0, w, h);
          ed.loaded = true; ed.tool = ''; ed.shapes = []; ed.selected = -1; ed.drag = null; ed.history = [];
          ed.canvas.hidden = false;
          renderEditor(p);
          status(p, `照片已載入：${file.name}（${w} × ${h}），可按「新增框選」標示位置。`);
        } catch (e) { fail('照片處理失敗：' + errMsg(e)); }
      };
      image.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  /** 1 個螢幕（CSS）像素等於幾個畫布像素；畫布縮小顯示時角點才不會變得點不到。 */
  function cssScale(ed) {
    const r = ed.canvas.getBoundingClientRect();
    return r && r.width > 0 ? ed.canvas.width / r.width : 1;
  }
  const handleSize = ed => HANDLE_CSS_PX * cssScale(ed);
  const hitRadius = (ed, e) => ((e && (e.pointerType === 'touch' || e.pointerType === 'pen')) ? HIT_CSS_PX_TOUCH : HIT_CSS_PX_MOUSE) * cssScale(ed);
  const corners = s => [[s.x, s.y], [s.x + s.w, s.y], [s.x, s.y + s.h], [s.x + s.w, s.y + s.h]];
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  function drawShapes(c, ed, withHandles) {
    const lw = Math.max(5, ed.canvas.width * 0.006);
    const size = withHandles ? handleSize(ed) : 0;
    ed.shapes.forEach((s, i) => {
      c.strokeStyle = '#ff0000'; c.lineWidth = lw; c.lineJoin = 'round';
      c.strokeRect(s.x, s.y, s.w, s.h);
      if (withHandles && i === ed.selected) {
        corners(s).forEach(k => {
          c.fillStyle = '#ffffff';
          c.fillRect(k[0] - size / 2, k[1] - size / 2, size, size);
          c.lineWidth = Math.max(1, size * 0.18); c.strokeStyle = '#ff0000';
          c.strokeRect(k[0] - size / 2, k[1] - size / 2, size, size);
        });
      }
    });
  }

  function renderEditor(p) {
    const ed = editors[p];
    if (!ed.loaded || !ed.base) return;
    ed.context.clearRect(0, 0, ed.canvas.width, ed.canvas.height);
    ed.context.drawImage(ed.base, 0, 0);
    drawShapes(ed.context, ed, true);
  }

  function pointOf(ed, e) {
    const r = ed.canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) * ed.canvas.width / r.width, y: (e.clientY - r.top) * ed.canvas.height / r.height };
  }

  function findHandle(ed, pt, radius) {
    if (ed.selected < 0 || !ed.shapes[ed.selected]) return -1;
    const cs = corners(ed.shapes[ed.selected]);
    for (let i = 0; i < cs.length; i++) if (Math.hypot(pt.x - cs[i][0], pt.y - cs[i][1]) <= radius) return i;
    return -1;
  }

  function findShapeAt(ed, pt, tol) {
    for (let i = ed.shapes.length - 1; i >= 0; i--) {
      const s = ed.shapes[i];
      if (pt.x >= s.x - tol && pt.x <= s.x + s.w + tol && pt.y >= s.y - tol && pt.y <= s.y + s.h + tol) return i;
    }
    return -1;
  }

  const snapshot = ed => JSON.stringify({ shapes: ed.shapes, selected: ed.selected });

  function onPointerDown(p, e) {
    const ed = editors[p];
    if (!ed.loaded || ed.drag || submitting) return;
    e.preventDefault();
    const raw = pointOf(ed, e);
    const pt = { x: clamp(raw.x, 0, ed.canvas.width), y: clamp(raw.y, 0, ed.canvas.height) };
    try { ed.canvas.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
    // 先記下操作前的狀態；放開時確定真的有新增／移動／縮放才放進復原紀錄（單點選取不算）
    const before = snapshot(ed);
    if (ed.tool === 'draw') {
      ed.shapes.push({ x: pt.x, y: pt.y, w: 0, h: 0 });
      ed.selected = ed.shapes.length - 1;
      ed.drag = { type: 'create', startX: pt.x, startY: pt.y, pointerId: e.pointerId, before };
      renderEditor(p);
      return;
    }
    const radius = hitRadius(ed, e);
    const h = findHandle(ed, pt, radius);
    if (h >= 0) {
      const a = corners(ed.shapes[ed.selected])[3 - h];
      ed.drag = { type: 'resize', anchorX: a[0], anchorY: a[1], pointerId: e.pointerId, before };
      return;
    }
    const idx = findShapeAt(ed, pt, radius * 0.5);
    if (idx >= 0) {
      const s = ed.shapes[idx];
      ed.selected = idx;
      ed.drag = { type: 'move', offsetX: pt.x - s.x, offsetY: pt.y - s.y, pointerId: e.pointerId, before };
      renderEditor(p);
      return;
    }
    ed.selected = -1;
    renderEditor(p);
  }

  function onPointerMove(p, e) {
    const ed = editors[p];
    if (!ed.loaded || !ed.drag || ed.drag.pointerId !== e.pointerId) return;
    e.preventDefault();
    const pt = pointOf(ed, e), W = ed.canvas.width, H = ed.canvas.height, s = ed.shapes[ed.selected];
    if (!s) return;
    const px = clamp(pt.x, 0, W), py = clamp(pt.y, 0, H);
    if (ed.drag.type === 'create') {
      s.x = Math.min(ed.drag.startX, px); s.y = Math.min(ed.drag.startY, py);
      s.w = Math.abs(px - ed.drag.startX); s.h = Math.abs(py - ed.drag.startY);
    } else if (ed.drag.type === 'resize') {
      s.x = Math.min(ed.drag.anchorX, px); s.y = Math.min(ed.drag.anchorY, py);
      s.w = Math.abs(px - ed.drag.anchorX); s.h = Math.abs(py - ed.drag.anchorY);
    } else {
      s.x = clamp(pt.x - ed.drag.offsetX, 0, W - s.w);
      s.y = clamp(pt.y - ed.drag.offsetY, 0, H - s.h);
    }
    renderEditor(p);
  }

  // pointerup／pointercancel／lostpointercapture 都走這裡；drag 清掉後重複觸發會直接略過
  function onPointerUp(p, e) {
    const ed = editors[p];
    if (!ed.loaded || !ed.drag || ed.drag.pointerId !== e.pointerId) return;
    const drag = ed.drag, type = drag.type, s = ed.shapes[ed.selected], min = Math.max(20, ed.canvas.width * 0.02);
    if (s && (type === 'create' || type === 'resize') && (s.w < min || s.h < min)) {
      if (type === 'create') {
        s.w = ed.canvas.width * 0.25; s.h = ed.canvas.height * 0.25;
        s.x = clamp(drag.startX - s.w / 2, 0, ed.canvas.width - s.w);
        s.y = clamp(drag.startY - s.h / 2, 0, ed.canvas.height - s.h);
      } else {
        s.w = Math.min(ed.canvas.width, Math.max(s.w, min)); s.h = Math.min(ed.canvas.height, Math.max(s.h, min));
        s.x = clamp(s.x, 0, ed.canvas.width - s.w); s.y = clamp(s.y, 0, ed.canvas.height - s.h);
      }
    }
    const prev = JSON.parse(drag.before);
    if (type === 'create' || JSON.stringify(prev.shapes) !== JSON.stringify(ed.shapes)) pushHistory(ed, drag.before);
    if (type === 'create') { ed.tool = ''; status(p, '已加入框選。拖曳框內可移動，拖曳四角可調整大小。'); }
    ed.drag = null;
    renderEditor(p);
  }

  function addFrame(p) {
    const ed = editors[p];
    if (!ed.loaded) { status(p, '請先拍照或選擇照片。', true); return; }
    ed.tool = 'draw';
    status(p, '請在照片上拖曳畫框；單點一下會產生預設框。');
  }

  function deleteSelectedFrame(p) {
    const ed = editors[p];
    if (!ed.loaded) { status(p, '請先拍照或選擇照片。', true); return; }
    if (ed.selected < 0 || !ed.shapes[ed.selected]) { status(p, '請先點選要刪除的框。'); return; }
    saveHistory(p);
    ed.shapes.splice(ed.selected, 1);
    ed.selected = -1;
    renderEditor(p);
    status(p, '已刪除選取的框。');
  }

  function pushHistory(ed, state) {
    ed.history.push(state);
    if (ed.history.length > 20) ed.history.shift();
  }

  function saveHistory(p) {
    pushHistory(editors[p], snapshot(editors[p]));
  }

  function undoPhoto(p) {
    const ed = editors[p];
    if (!ed.history.length) { status(p, '沒有可以復原的操作。'); return; }
    const st = JSON.parse(ed.history.pop());
    ed.shapes = st.shapes; ed.selected = st.selected; ed.tool = ''; ed.drag = null;
    renderEditor(p);
    status(p, '已復原上一個操作。');
  }

  function clearPhoto(p) {
    const ed = editors[p];
    ed.loadToken++;
    if (ed.canvas && ed.context) ed.context.clearRect(0, 0, ed.canvas.width, ed.canvas.height);
    ed.loaded = false; ed.base = null; ed.tool = ''; ed.shapes = []; ed.selected = -1; ed.drag = null; ed.history = [];
    ed.canvas.hidden = true;
    $('imp-' + p + '-file').value = '';
    $('imp-' + p + '-camera').value = '';
    status(p, '尚未載入照片');
  }

  /** 合成框線；stamp 為 true 時右下角壓該段日期（yyyy/mm/dd）。輸出 JPEG data URL。 */
  function finalPhoto(p, dateIso, stamp) {
    const ed = editors[p];
    if (!ed.loaded || !ed.base) throw new Error(STAGE_LABEL[p] + '照片尚未載入。');
    const out = document.createElement('canvas');
    out.width = ed.canvas.width; out.height = ed.canvas.height;
    const c = out.getContext('2d');
    c.fillStyle = '#ffffff';   // JPEG 沒有透明：先鋪白底，透明 PNG 才不會變黑底
    c.fillRect(0, 0, out.width, out.height);
    c.drawImage(ed.base, 0, 0);
    drawShapes(c, ed, false);
    if (stamp) stampDate(c, out, dateIso);
    const url = out.toDataURL('image/jpeg', JPEG_QUALITY);
    if (!url || url.indexOf('data:image/jpeg;base64,') !== 0) throw new Error('照片轉換失敗，請重新選擇照片。');
    return url;
  }

  function stampDate(c, out, dateIso) {
    const fontSize = Math.max(20, out.width * 0.024), pad = Math.max(12, out.width * 0.015);
    const text = String(dateIso || isoToday()).replace(/-/g, '/');
    c.font = 'bold ' + fontSize + 'px sans-serif';
    const bw = c.measureText(text).width + pad * 2, bh = fontSize + pad * 2;
    c.fillStyle = 'rgba(0,0,0,0.68)';
    c.fillRect(out.width - bw, out.height - bh, bw, bh);
    c.fillStyle = '#ffffff'; c.textAlign = 'left'; c.textBaseline = 'alphabetic';
    c.fillText(text, out.width - bw + pad, out.height - pad - fontSize * 0.15);
  }

  window.Improve = { show };
})();
