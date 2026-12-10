// 缺失改善分頁（「工項進度登記」上方分頁「缺失改善」）
//
// - 資料：另一支 Apps Script（綁定「高軟缺失列表」試算表），網址在 config.js 的 IMPROVE_API_URL。
// - 登入：沿用本站的 Google 登入，每次請求帶 ID token；後端驗證後只允許「工項進度登記」人員表已核准的人。
// - 畫面放在 #improve，不放進 #stage：app.js 的 render() 會整個重畫 #stage，照片畫布會被洗掉。
// - 照片框選編輯器仿亞灣工地現場回報系統；照片用 FileReader 讀成 data: 網址（CSP 不開 blob:）。
(function () {
  'use strict';

  const MAX_IMAGE_SIZE = 1600;
  const JPEG_QUALITY = 0.78;
  const STAGE_LABEL = { during: '改善中', after: '改善後' };

  let ctx = null;          // app.js 傳入：{ apiUrl, getToken, demo, needLogin }
  let built = false;
  let loaded = false;
  let items = [];
  let current = null;

  const $ = id => document.getElementById(id);
  const val = id => { const el = $(id); return el ? String(el.value || '').trim() : ''; };
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const errMsg = e => (e && e.message) || String(e || '發生未知錯誤');
  const cut = (s, n) => { s = String(s || '').replace(/\s+/g, ' '); return s.length > n ? s.slice(0, n) + '…' : s; };
  const isoToday = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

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
          <p class="muted">「改善中」「改善後」至少填一段；有填的那段一定要寫說明，照片可之後再補。按「新增框選」後在照片上拖曳畫框，單點一下產生預設框；拖曳框內可移動，拖曳四角可調整大小。送出時照片右下角自動壓上該段日期。</p>
          <button type="submit" class="btn pri imp-submit" id="imp-submit">送出改善回報</button>
        </section>
      </form>
    </div>`;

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
      $('imp-' + p + '-camera').addEventListener('change', e => loadPhoto(p, e));
      $('imp-' + p + '-file').addEventListener('change', e => loadPhoto(p, e));
    });
    resetDates();
    built = true;
  }

  function resetDates() {
    $('imp-during-date').value = isoToday();
    $('imp-after-date').value = isoToday();
  }

  function msg(text, type) {
    const el = $('imp-msg');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'imp-msg ' + (type || 'info');
    el.hidden = !text;
    if (type === 'error') el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  /* ---------------------------------------------------------------- 清單 */

  async function loadList() {
    const btn = $('imp-reload');
    btn.disabled = true;
    const keepDoc = val('imp-doc');
    const keepItem = current ? current.item : '';
    msg('正在讀取未結案缺失…', 'info');
    try {
      const r = await call('list', {});
      items = Array.isArray(r.items) ? r.items : [];
      loaded = true;
      fillDocs(keepDoc);
      if (keepDoc && val('imp-doc') === keepDoc) {
        onDocChange();
        if (keepItem && items.some(x => x.docNo === keepDoc && x.item === keepItem)) {
          $('imp-item').value = keepItem;
          onItemChange();
        }
      }
      $('imp-info').textContent = `未結案 ${items.length} 項・讀取時間 ${r.fetchedAt || ''}`;
      msg('', '');
    } catch (e) {
      $('imp-doc').innerHTML = '<option value="">清單讀取失敗</option>';
      msg('讀取失敗：' + errMsg(e), 'error');
    } finally {
      btn.disabled = false;
    }
  }

  function fillDocs(selected) {
    const counts = {};
    items.forEach(x => { counts[x.docNo] = (counts[x.docNo] || 0) + 1; });
    const docs = Object.keys(counts).sort().reverse();
    $('imp-doc').innerHTML = `<option value="">請選擇文件編號（${docs.length} 份）</option>` +
      docs.map(d => `<option value="${esc(d)}">${esc(d)}（${counts[d]} 項未結案）</option>`).join('');
    if (selected && counts[selected]) $('imp-doc').value = selected;
  }

  function onDocChange() {
    const doc = val('imp-doc');
    const sel = $('imp-item');
    current = null;
    renderDetail();
    if (!doc) { sel.innerHTML = '<option value="">請先選文件編號</option>'; sel.disabled = true; return; }
    const list = items.filter(x => x.docNo === doc).sort((a, b) => a.item.localeCompare(b.item, 'zh-Hant', { numeric: true }));
    sel.innerHTML = `<option value="">請選擇項次（${list.length} 項）</option>` + list.map(x =>
      `<option value="${esc(x.item)}">項次 ${esc(x.item)}｜${esc(x.location || '未填位置')}｜${esc(cut(x.description, 28))}${x.status === '已完成' ? '［已完成，待結案］' : ''}</option>`).join('');
    sel.disabled = false;
    if (list.length === 1) { sel.value = list[0].item; onItemChange(); }
  }

  function onItemChange() {
    const doc = val('imp-doc'), item = val('imp-item');
    current = items.find(x => x.docNo === doc && x.item === item) || null;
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
    ['during', 'after'].forEach(p => {
      const old = x[p], el = $('imp-' + p + '-exists');
      el.hidden = !(old.date || old.note || old.url);
      el.textContent = el.hidden ? '' : `此項已有${STAGE_LABEL[p]}資料（${old.date || '無日期'}）。這段有填就會覆蓋日期與說明；有附照片才會換照片。`;
    });
    form.hidden = false;
  }

  /* ---------------------------------------------------------------- 送出 */

  async function submit(e) {
    e.preventDefault();
    const btn = $('imp-submit');
    if (btn.disabled) return;
    btn.disabled = true;
    let sent = false;
    try {
      if (!current) throw new Error('請先選擇缺失項目。');
      const stages = [], overwrite = [];
      ['during', 'after'].forEach(p => {
        const note = val('imp-' + p + '-note');
        const hasPhoto = editors[p].loaded;
        if (!note && !hasPhoto) return;
        if (!note) throw new Error(STAGE_LABEL[p] + '：請填寫說明。');
        const date = val('imp-' + p + '-date');
        if (!date) throw new Error(STAGE_LABEL[p] + '：請選擇日期。');
        if (date > isoToday()) throw new Error(STAGE_LABEL[p] + '：日期不能晚於今天。');
        const old = current[p];
        if (old.date || old.note || (hasPhoto && old.url)) overwrite.push(STAGE_LABEL[p]);
        stages.push({ stage: p, date, note, photo: hasPhoto ? finalPhoto(p, date) : '' });
      });
      if (!stages.length) throw new Error('請至少填寫「改善中」或「改善後」其中一段。');
      if (overwrite.length && !confirm(`${current.docNo} 項次 ${current.item} 的「${overwrite.join('、')}」已有資料，送出會覆蓋。確定送出？`)) {
        msg('已取消送出。', 'info');
        return;
      }
      msg('正在上傳照片並寫入缺失試算表，請勿關閉網頁…', 'info');
      const target = { docNo: current.docNo, item: current.item };
      const r = await call('submit', { docNo: target.docNo, item: target.item, stages });
      sent = true;
      ['during', 'after'].forEach(p => { $('imp-' + p + '-note').value = ''; clearPhoto(p); });
      resetDates();
      if (r.item) {
        items = items.map(x => (x.docNo === target.docNo && x.item === target.item ? r.item : x));
        current = r.item;
        renderDetail();
      }
      msg(`已送出：${target.docNo} 項次 ${target.item}（${(r.savedStages || []).join('、')}）。`, 'ok');
    } catch (err) {
      msg(errMsg(err) + (sent ? '' : '\n若是網路中斷，資料可能已寫入；重送前請先按「重新整理清單」確認。'), 'error');
    } finally {
      btn.disabled = false;
    }
  }

  async function call(action, data) {
    const token = ctx.getToken();
    if (!token) { ctx.needLogin(); throw new Error('登入已過期，請重新登入後再試。'); }
    let r;
    try {
      r = await fetch(ctx.apiUrl, {
        method: 'POST', redirect: 'follow', credentials: 'omit',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action, token, data: data || {} })
      });
    } catch (e) { throw new Error('無法連線到缺失改善後端，請檢查網路。'); }
    if (!r.ok) throw new Error('缺失改善後端暫時無法回應（' + r.status + '）');
    let j;
    try { j = await r.json(); } catch (e) { throw new Error('缺失改善後端回應格式錯誤（請確認已部署為網頁應用程式、存取權「任何人」）'); }
    if (!j.ok) {
      if (j.error === 'auth') ctx.needLogin();
      throw new Error(j.message || '操作失敗');
    }
    return j;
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
          ed.base.getContext('2d').drawImage(image, 0, 0, w, h);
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

  const handleSize = ed => Math.max(18, ed.canvas.width * 0.025);
  const corners = s => [[s.x, s.y], [s.x + s.w, s.y], [s.x, s.y + s.h], [s.x + s.w, s.y + s.h]];
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  function drawShapes(c, ed, withHandles) {
    const lw = Math.max(5, ed.canvas.width * 0.006);
    ed.shapes.forEach((s, i) => {
      c.strokeStyle = '#ff0000'; c.lineWidth = lw; c.lineJoin = 'round';
      c.strokeRect(s.x, s.y, s.w, s.h);
      if (withHandles && i === ed.selected) {
        const size = handleSize(ed);
        corners(s).forEach(k => {
          c.fillStyle = '#ffffff';
          c.fillRect(k[0] - size / 2, k[1] - size / 2, size, size);
          c.lineWidth = Math.max(3, lw * 0.6); c.strokeStyle = '#ff0000';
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

  function findHandle(ed, pt) {
    if (ed.selected < 0 || !ed.shapes[ed.selected]) return -1;
    const cs = corners(ed.shapes[ed.selected]), radius = handleSize(ed) * 1.2;
    for (let i = 0; i < cs.length; i++) if (Math.hypot(pt.x - cs[i][0], pt.y - cs[i][1]) <= radius) return i;
    return -1;
  }

  function findShapeAt(ed, pt) {
    const tol = handleSize(ed) * 0.5;
    for (let i = ed.shapes.length - 1; i >= 0; i--) {
      const s = ed.shapes[i];
      if (pt.x >= s.x - tol && pt.x <= s.x + s.w + tol && pt.y >= s.y - tol && pt.y <= s.y + s.h + tol) return i;
    }
    return -1;
  }

  function onPointerDown(p, e) {
    const ed = editors[p];
    if (!ed.loaded || ed.drag) return;
    e.preventDefault();
    const raw = pointOf(ed, e);
    const pt = { x: clamp(raw.x, 0, ed.canvas.width), y: clamp(raw.y, 0, ed.canvas.height) };
    try { ed.canvas.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
    if (ed.tool === 'draw') {
      saveHistory(p);
      ed.shapes.push({ x: pt.x, y: pt.y, w: 0, h: 0 });
      ed.selected = ed.shapes.length - 1;
      ed.drag = { type: 'create', startX: pt.x, startY: pt.y, pointerId: e.pointerId };
      renderEditor(p);
      return;
    }
    const h = findHandle(ed, pt);
    if (h >= 0) {
      const a = corners(ed.shapes[ed.selected])[3 - h];
      saveHistory(p);
      ed.drag = { type: 'resize', anchorX: a[0], anchorY: a[1], pointerId: e.pointerId };
      return;
    }
    const idx = findShapeAt(ed, pt);
    if (idx >= 0) {
      const s = ed.shapes[idx];
      saveHistory(p);
      ed.selected = idx;
      ed.drag = { type: 'move', offsetX: pt.x - s.x, offsetY: pt.y - s.y, pointerId: e.pointerId };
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

  function onPointerUp(p, e) {
    const ed = editors[p];
    if (!ed.loaded || !ed.drag || ed.drag.pointerId !== e.pointerId) return;
    const type = ed.drag.type, s = ed.shapes[ed.selected], min = Math.max(20, ed.canvas.width * 0.02);
    if (s && (type === 'create' || type === 'resize') && (s.w < min || s.h < min)) {
      if (type === 'create') {
        s.w = ed.canvas.width * 0.25; s.h = ed.canvas.height * 0.25;
        s.x = clamp(ed.drag.startX - s.w / 2, 0, ed.canvas.width - s.w);
        s.y = clamp(ed.drag.startY - s.h / 2, 0, ed.canvas.height - s.h);
      } else {
        s.w = Math.min(ed.canvas.width, Math.max(s.w, min)); s.h = Math.min(ed.canvas.height, Math.max(s.h, min));
        s.x = clamp(s.x, 0, ed.canvas.width - s.w); s.y = clamp(s.y, 0, ed.canvas.height - s.h);
      }
    }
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

  function saveHistory(p) {
    const ed = editors[p];
    ed.history.push(JSON.stringify({ shapes: ed.shapes, selected: ed.selected }));
    if (ed.history.length > 20) ed.history.shift();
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

  /** 合成框線＋右下角日期（該段日期，yyyy/mm/dd），輸出 JPEG data URL。 */
  function finalPhoto(p, dateIso) {
    const ed = editors[p];
    if (!ed.loaded || !ed.base) throw new Error(STAGE_LABEL[p] + '照片尚未載入。');
    const out = document.createElement('canvas');
    out.width = ed.canvas.width; out.height = ed.canvas.height;
    const c = out.getContext('2d');
    c.drawImage(ed.base, 0, 0);
    drawShapes(c, ed, false);
    const fontSize = Math.max(20, out.width * 0.024), pad = Math.max(12, out.width * 0.015);
    const text = String(dateIso || isoToday()).replace(/-/g, '/');
    c.font = 'bold ' + fontSize + 'px sans-serif';
    const bw = c.measureText(text).width + pad * 2, bh = fontSize + pad * 2;
    c.fillStyle = 'rgba(0,0,0,0.68)';
    c.fillRect(out.width - bw, out.height - bh, bw, bh);
    c.fillStyle = '#ffffff'; c.textAlign = 'left'; c.textBaseline = 'alphabetic';
    c.fillText(text, out.width - bw + pad, out.height - pad - fontSize * 0.15);
    const url = out.toDataURL('image/jpeg', JPEG_QUALITY);
    if (!url || url.indexOf('data:image/jpeg;base64,') !== 0) throw new Error('照片轉換失敗，請重新選擇照片。');
    return url;
  }

  window.Improve = { show };
})();
