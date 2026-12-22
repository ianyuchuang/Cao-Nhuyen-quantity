// 安全衛生勸導罰款單分頁（「工項進度登記」上方分頁「勸導單」）
//
// - 後端：跟缺失改善同一支 Apps Script（config.js 的 IMPROVE_API_URL），動作 ticketList／ticketCreate／
//   ticketUpdate／ticketVoid／ticketPhotos／ticketSetDocNo；資料存「安全衛生勸導單」試算表，照片存不公開的雲端資料夾。
// - 修改：清單按「修改」把那張單帶回上方表單（罰單編號不變），儲存時附上舊值給後端比對，別人改過就擋下。
// - 撤銷：勾選後批次撤銷，不刪資料，罰單編號與文件編號保留並標「已撤銷」；PDF 會壓「已撤銷」字樣，不能再修改。
// - 罰款項目：ticket-fines.js（window.TICKET_FINES），選了自動帶類別、項次、金額、缺失事項與概述，都可再改。
// - PDF：在瀏覽器把每張單畫到 A4 畫布（200 dpi），轉 JPEG 後自己組成 PDF（一頁一張圖），
//   不用外部套件、不用下載中文字型；文字用系統字型（Windows 標楷體／微軟正黑體）。
//   單據上的簽名、工務所章、意見欄勾選留白，列印後手寫。
// - 畫面放在 #ticket（不放 #stage）：app.js 的 render() 會整個重畫 #stage，輸入中的內容會被洗掉。
(function () {
  'use strict';

  const PROJECT = '高雄軟體園區第二園區第一棟大樓興建統包工程';
  const TITLE = '安全衛生勸導罰款單';
  const SIDES = ['東側', '西側', '南側', '北側'];
  const VOID = '已撤銷';
  const MAX_VOID = 200;      // 跟後端 TK.MAX_VOID 一致
  const OTHER = '__other__';   // 廠商下拉「其他（手動輸入）」
  const MAX_PHOTOS = 2;
  const MAX_IMAGE_SIZE = 1600;
  const JPEG_QUALITY = 0.8;
  const DPI = 200;
  const PAGE_MM = [210, 297];
  const PDF_JPEG_QUALITY = 0.85;
  const KAI = '"DFKai-SB","標楷體","BiauKai","Kaiti TC","STKaiti","KaiTi",serif';
  const SANS = '"Microsoft JhengHei","微軟正黑體","PingFang TC","Noto Sans TC","Heiti TC",sans-serif';

  let ctx = null;            // app.js 傳入：{ apiUrl, getToken, demo, needLogin, userName }
  let built = false;
  let loaded = false;
  let listing = null;        // 讀清單中的 Promise（避免重複送）
  let busy = false;          // 送出／輸出 PDF 中
  let tickets = [];
  let vendorList = [];      // 後端回傳：「安全衛生勸導單」data 分頁 A 欄的廠商清單
  let autoDocNo = '';       // 文件編號欄目前自動帶入的值（使用者改過就不再覆蓋）
  const selected = new Set();
  const photoCache = {};     // 罰單編號 → [data URL]（剛開的單不用再下載）
  let formPhotos = [];       // 表單中的照片：data URL，或 { keep: 原本第幾張, url }（修改時保留的舊照片）
  let editing = null;        // 修改中的單（開始修改當下的內容，送出時當 expect）
  let logoImg = null;

  const $ = id => document.getElementById(id);
  const val = id => { const el = $(id); return el ? String(el.value || '').trim() : ''; };
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const errMsg = e => (e && e.message) || String(e || '發生未知錯誤');
  const fines = () => (Array.isArray(window.TICKET_FINES) ? window.TICKET_FINES : []);
  const money = n => '$' + Number(n || 0).toLocaleString('en-US');
  // 台北時間的今天（跟後端 Asia/Taipei 一致）
  const isoToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const isoToRoc = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? (m[1] - 1911) + '/' + m[2] + '/' + m[3] : ''; };
  const catLabel = c => (!c ? '' : /類$/.test(c) ? c : c + '類');
  const rocToIso = roc => { const m = /^(\d{2,3})\/(\d{1,2})\/(\d{1,2})$/.exec(roc || ''); return m ? (+m[1] + 1911) + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0') : ''; };
  const isVoid = t => t.status === VOID;
  const photoUrl = p => (typeof p === 'string' ? p : p.url);
  const prefixOf = t => (t.fineNo ? `違反安全衛生規定罰款項目(${catLabel(t.fineCat)}第${Number(t.fineNo)}項)` : '');

  /** app.js 切到「勸導單」分頁時呼叫（每次 render 都會呼叫，只在第一次建畫面）。 */
  function show(c) {
    ctx = c;
    const root = $('ticket');
    if (!root) return;
    if (ctx.demo) {
      root.innerHTML = '<p class="empty">示範模式不提供勸導單（要用 Google 帳號登入才能讀寫勸導單試算表）。</p>';
      built = false; loaded = false;
      return;
    }
    if (!ctx.apiUrl) {
      root.innerHTML = '<p class="empty">勸導單尚未設定後端網址（web/config.js 的 IMPROVE_API_URL）。</p>';
      built = false; loaded = false;
      return;
    }
    if (!built) build(root);
    if (!val('tk-issuer') && ctx.userName) $('tk-issuer').value = ctx.userName;
    $('tk-date').max = isoToday();
    if (!loaded) loadList();
  }

  /* ---------------------------------------------------------------- 畫面 */

  function fineOptions() {
    const groups = [];
    fines().forEach(f => {
      let g = groups.find(x => x.cat === f.cat);
      if (!g) groups.push(g = { cat: f.cat, items: [] });
      g.items.push(f);
    });
    return '<option value="">請選擇罰款項目（共 ' + fines().length + ' 項）</option>' + groups.map(g =>
      `<optgroup label="${esc(g.cat)}">` + g.items.map(f =>
        `<option value="${esc(f.no)}">${esc(f.no)}　${esc(f.short)}（每${esc(f.unit || '項')} ${money(f.amount)}）</option>`).join('') + '</optgroup>').join('') +
      '<option value="other">其他（不在罰款項目表，自行填寫）</option>';
  }

  function build(root) {
    root.innerHTML = `
    <div class="imp tk">
      <section class="imp-card" id="tk-form-card">
        <h2 id="tk-form-title" tabindex="-1">開立安全衛生勸導罰款單</h2>
        <div id="tk-msg" class="imp-msg" hidden></div>
        <form id="tk-form" novalidate>
          <div class="imp-grid">
            <label class="imp-f">發現日期<input id="tk-date" type="date" required></label>
            <label class="imp-f">廠商<select id="tk-vendor-sel"><option value="">讀取廠商清單中…</option><option value="${OTHER}">其他（手動輸入）</option></select></label>
            <label class="imp-f" id="tk-vendor-wrap" hidden>其他廠商名稱<input id="tk-vendor" maxlength="60" autocomplete="off" placeholder="不在清單上的廠商"></label>
            <label class="imp-f imp-full">罰款項目<select id="tk-fine">${fineOptions()}</select></label>
            <p id="tk-fine-text" class="muted tk-fine-text imp-full" hidden></p>
            <label class="imp-f">罰款金額（元）<input id="tk-amount" type="number" min="0" step="1" inputmode="numeric" required></label>
            <label class="imp-f">缺失事項<input id="tk-title" maxlength="100" required placeholder="例：人員施工中未戴安全帽"></label>
            <label class="imp-f">開單人員<input id="tk-issuer" maxlength="30" required></label>
            <label class="imp-f">改善日期<input id="tk-fix" maxlength="30" value="即日改善"></label>
            <fieldset class="imp-f imp-full tk-side"><legend>發現區域</legend>
              <label><input type="radio" name="tk-side" value="" checked> 不勾</label>
              ${SIDES.map(s => `<label><input type="radio" name="tk-side" value="${s}"> ${s}</label>`).join('')}
              <label class="tk-floor">樓層<input id="tk-floor" maxlength="10" placeholder="例：8、B1"></label>
            </fieldset>
            <label class="imp-f imp-full">缺失概述<span id="tk-prefix" class="muted tk-prefix"></span><textarea id="tk-detail" maxlength="600" rows="3" required></textarea></label>
            <label class="imp-f">文件編號（印在右上角；自動帶下一號，可改）<input id="tk-docno" maxlength="30" placeholder="例：S-19-0171" autocomplete="off"><span id="tk-docno-hint" class="muted tk-prefix"></span></label>
          </div>
          <input id="tk-camera" type="file" accept="image/*" capture="environment" hidden>
          <input id="tk-file" type="file" accept="image/*" multiple hidden>
          <div class="imp-row">
            <button type="button" class="btn pri" data-tk-pick="tk-camera">拍照</button>
            <button type="button" class="btn" data-tk-pick="tk-file">從相簿選擇</button>
            <span class="muted">缺失照片最多 ${MAX_PHOTOS} 張（照片不另壓日期）</span>
          </div>
          <div id="tk-photos" class="tk-photos"></div>
          <div class="imp-row">
            <button type="button" class="btn" id="tk-preview">預覽</button>
            <button type="submit" class="btn pri" id="tk-submit">送出開單</button>
            <button type="button" class="btn" id="tk-cancel" hidden>取消修改</button>
          </div>
          <div id="tk-preview-box" class="tk-preview" hidden></div>
        </form>
      </section>
      <section class="imp-card">
        <h2>已開立勸導單</h2>
        <div class="imp-row">
          <select id="tk-month" aria-label="月份"></select>
          <input id="tk-q" type="search" placeholder="搜尋廠商、事項、編號" aria-label="搜尋">
          <button type="button" class="btn" id="tk-reload">重新整理</button>
        </div>
        <p id="tk-info" class="muted"></p>
        <div class="tk-tablewrap"><table class="tk-table">
          <thead><tr><th><input type="checkbox" id="tk-all" aria-label="全選"></th><th>罰單編號</th><th>發現日期</th><th>廠商</th><th>缺失事項</th><th>金額</th><th>文件編號</th><th>操作</th></tr></thead>
          <tbody id="tk-rows"></tbody>
        </table></div>
        <div class="imp-row">
          <button type="button" class="btn pri" id="tk-export" disabled>合併輸出 PDF</button>
          <button type="button" class="btn tk-void" id="tk-void" disabled>批次撤銷</button>
          <span id="tk-export-msg" class="muted"></span>
        </div>
      </section>
    </div>`;

    $('tk-date').value = isoToday();
    $('tk-fine').addEventListener('change', onFineChange);
    $('tk-vendor-sel').addEventListener('change', onVendorChange);
    $('tk-form').addEventListener('submit', submit);
    $('tk-preview').addEventListener('click', preview);
    $('tk-reload').addEventListener('click', () => loadList(true));
    $('tk-month').addEventListener('change', renderList);
    $('tk-q').addEventListener('input', renderList);
    $('tk-all').addEventListener('change', e => {
      visible().forEach(t => (e.target.checked ? selected.add(t.no) : selected.delete(t.no)));
      renderList();
    });
    $('tk-rows').addEventListener('change', e => {
      const cb = e.target.closest('[data-tk-sel]');
      if (!cb) return;
      cb.checked ? selected.add(cb.dataset.tkSel) : selected.delete(cb.dataset.tkSel);
      updateExport();
    });
    $('tk-rows').addEventListener('click', e => {
      const b = e.target.closest('[data-tk-docsave]');
      if (b) saveDocNo(b.dataset.tkDocsave);
      const ed = e.target.closest('[data-tk-edit]');
      if (ed) startEdit(ed.dataset.tkEdit);
    });
    $('tk-export').addEventListener('click', exportSelected);
    $('tk-void').addEventListener('click', voidSelected);
    $('tk-cancel').addEventListener('click', () => { if (!busy && confirm('放棄這次修改？')) { endEdit(); msg(''); } });
    root.querySelectorAll('[data-tk-pick]').forEach(b => b.addEventListener('click', () => $(b.dataset.tkPick).click()));
    $('tk-camera').addEventListener('change', addPhotos);
    $('tk-file').addEventListener('change', addPhotos);
    $('tk-photos').addEventListener('click', e => {
      const b = e.target.closest('[data-tk-del]');
      if (!b) return;
      formPhotos.splice(+b.dataset.tkDel, 1);
      renderPhotos();
    });
    renderPhotos();
    built = true;
  }

  function msg(text, type) {
    const el = $('tk-msg');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'imp-msg ' + (type || 'info');
    el.hidden = !text;
    if (text && type !== 'info') el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  /** keep：只更新說明文字，不覆蓋金額、事項、概述（修改舊單帶入時用）。 */
  function showFine(keep) {
    const no = val('tk-fine');
    const f = fines().find(x => x.no === no);
    const box = $('tk-fine-text');
    if (f) {
      box.textContent = `${catLabel(f.cat)}第 ${Number(f.no)} 項：${f.text}　扣款標準：每${f.unit || '項'} ${money(f.amount)}（同一案場重複違反者，依次倍數罰款，最高可達 3 倍）`;
      box.hidden = false;
      if (!keep) {
        $('tk-amount').value = f.amount;
        $('tk-title').value = f.short;
        $('tk-detail').value = f.text;
      }
    } else {
      box.hidden = true;
    }
    $('tk-prefix').textContent = f ? '　' + prefixOf({ fineNo: f.no, fineCat: f.cat }) + '＋以下文字' : '';
  }
  const onFineChange = () => showFine(false);

  function formData() {
    const no = val('tk-fine');
    const f = fines().find(x => x.no === no);
    const side = (document.querySelector('input[name="tk-side"]:checked') || {}).value || '';
    return {
      date: val('tk-date'), vendor: vendorValue(), amount: val('tk-amount'),
      fineNo: f ? f.no : '', fineCat: f ? f.cat : '', title: val('tk-title'), detail: val('tk-detail'),
      issuer: val('tk-issuer'), fixDate: val('tk-fix') || '即日改善', side, floor: val('tk-floor'),
      docNo: val('tk-docno').toUpperCase()
    };
  }

  function checkForm(d) {
    if (!d.date) throw new Error('請選擇發現日期。');
    if (d.date > isoToday()) throw new Error('發現日期不能晚於今天。');
    if (!d.vendor) throw new Error(val('tk-vendor-sel') === OTHER ? '請填寫其他廠商名稱。' : '請選擇廠商（不在清單上請選「其他」）。');
    if (!val('tk-fine')) throw new Error('請選擇罰款項目（不在表上請選「其他」）。');
    if (d.amount === '' || !(Number(d.amount) >= 0)) throw new Error('請填寫罰款金額。');
    if (!d.title) throw new Error('請填寫缺失事項。');
    if (!d.detail) throw new Error('請填寫缺失概述。');
    if (!d.issuer) throw new Error('請填寫開單人員。');
    if (d.floor && !d.side) throw new Error('有填樓層時請勾選發現區域（東／西／南／北側）。');
    if (d.docNo && !/^[A-Z0-9][A-Z0-9-]{0,29}$/.test(d.docNo)) throw new Error('文件編號只能有英數字與「-」，例如 S-19-0171。');
  }

  function setBusy(on) {
    busy = on;
    ['tk-submit', 'tk-preview', 'tk-export', 'tk-reload', 'tk-cancel', 'tk-void'].forEach(id => { if ($(id)) $(id).disabled = on; });
    document.querySelectorAll('[data-tk-edit],[data-tk-docsave]').forEach(b => { b.disabled = on || !!(editing && editing.no === (b.dataset.tkEdit || b.dataset.tkDocsave)); });
    if (!on) updateExport();
  }

  /* ---------------------------------------------------------------- 照片 */

  function addPhotos(e) {
    const input = e.target;
    const files = [...(input.files || [])].filter(f => f.type && f.type.indexOf('image/') === 0);
    input.value = '';
    const room = MAX_PHOTOS - formPhotos.length;
    if (room <= 0) { msg(`照片最多 ${MAX_PHOTOS} 張，請先移除一張。`, 'error'); return; }
    if (files.length > room) msg(`照片最多 ${MAX_PHOTOS} 張，只加入前 ${room} 張。`, 'info');
    files.slice(0, room).reduce((p, f) => p.then(() => shrink(f)).then(url => { formPhotos.push(url); renderPhotos(); }), Promise.resolve())
      .catch(err => msg('照片讀取失敗：' + errMsg(err), 'error'));
  }

  /** 讀檔（data URL，CSP 不開 blob:）→ 長邊縮到 1600 → JPEG。 */
  function shrink(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onerror = () => reject(new Error('讀不到檔案'));
      fr.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('不是可讀取的圖片'));
        img.onload = () => {
          const k = Math.min(1, MAX_IMAGE_SIZE / Math.max(img.naturalWidth, img.naturalHeight));
          const c = document.createElement('canvas');
          c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
          const g = c.getContext('2d');
          g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
          g.drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL('image/jpeg', JPEG_QUALITY));
        };
        img.src = fr.result;
      };
      fr.readAsDataURL(file);
    });
  }

  function renderPhotos() {
    $('tk-photos').innerHTML = formPhotos.length
      ? formPhotos.map((p, i) => `<figure><img src="${esc(photoUrl(p))}" alt="缺失照片 ${i + 1}"><button type="button" class="btn" data-tk-del="${i}">移除</button></figure>`).join('')
      : '<p class="muted">尚未加入照片</p>';
  }

  /* ---------------------------------------------------------------- 清單 */

  function loadList(force) {
    if (listing) return listing;
    listing = (async () => {
      $('tk-reload').disabled = true;
      $('tk-info').textContent = '正在讀取勸導單…';
      try {
        const r = await call('ticketList', {});
        tickets = Array.isArray(r.tickets) ? r.tickets : [];
        vendorList = Array.isArray(r.vendors) ? r.vendors : [];
        loaded = true;
        const keep = new Set(tickets.map(t => t.no));
        [...selected].forEach(no => { if (!keep.has(no)) selected.delete(no); });
        fillMonths();
        fillVendors();
        renderList();
        suggestDocNo();
        const nv = tickets.filter(isVoid).length;
        $('tk-info').textContent = `共 ${tickets.length} 張${nv ? `（含已撤銷 ${nv} 張）` : ''}・讀取時間 ${r.fetchedAt || ''}`;
      } catch (e) {
        $('tk-info').textContent = '讀取失敗：' + errMsg(e) + (loaded ? '（下方是上次讀到的資料）' : '');
      } finally {
        $('tk-reload').disabled = busy;
        listing = null;
      }
    })();
    return listing;
  }

  function fillMonths() {
    const sel = $('tk-month'), keep = sel.value;
    const months = [...new Set(tickets.map(t => String(t.date).split('/').slice(0, 2).join('/')).filter(Boolean))].sort().reverse();
    sel.innerHTML = '<option value="">全部月份</option>' + months.map(m => `<option value="${esc(m)}">${esc(m.replace('/', ' 年 '))} 月</option>`).join('');
    if (months.includes(keep)) sel.value = keep;
  }

  /**
   * 文件編號下一號：取已開單中「最後開立且有文件編號」那張的前綴（例 S-19-），
   * 同前綴最大號＋1，位數照舊（S-19-0172 → S-19-0173）。欄位空白或仍是上次自動帶的值才填，使用者改過就不動。
   */
  function nextDocNo(list) {
    const rx = /^(.*?)(\d+)$/;
    const withNo = list.filter(t => rx.test(t.docNo || ''));
    if (!withNo.length) return '';
    const latest = withNo.slice().sort((a, b) => (String(a.createdAt || a.no) < String(b.createdAt || b.no) ? 1 : -1))[0];
    const prefix = rx.exec(latest.docNo)[1];
    let max = -1, width = 0;
    withNo.forEach(t => {
      const m = rx.exec(t.docNo);
      if (m[1] !== prefix) return;
      if (+m[2] > max) max = +m[2];
      width = Math.max(width, m[2].length);
    });
    return prefix + String(max + 1).padStart(width, '0');
  }

  function suggestDocNo() {
    const input = $('tk-docno'), hint = $('tk-docno-hint');
    if (!input || editing) return;   // 修改舊單時不動文件編號
    const cur = String(input.value || '').trim().toUpperCase();
    if (cur && cur !== autoDocNo) { hint.textContent = ''; return; }   // 使用者自己填的，不覆蓋
    const next = nextDocNo(tickets);
    input.value = next; autoDocNo = next;
    hint.textContent = next ? '　已自動帶下一號（已開單最大號＋1）' : '　第一張請手動填寫，之後會自動往下帶';
  }

  /** 廠商：下拉選的值；選「其他」時用手填欄位。 */
  function vendorValue() {
    const v = val('tk-vendor-sel');
    return v === OTHER ? val('tk-vendor') : v;
  }

  function onVendorChange() {
    const other = val('tk-vendor-sel') === OTHER;
    $('tk-vendor-wrap').hidden = !other;
    if (other) $('tk-vendor').focus();
  }

  /**
   * 廠商下拉＝「安全衛生勸導單」data 分頁 A 欄（後端 vendors），最後一項「其他（手動輸入）」。
   * keep：要保留的廠商；不在清單上就切到「其他」並填進手填欄位。
   */
  function fillVendors(keep) {
    const sel = $('tk-vendor-sel');
    if (keep === undefined) keep = vendorValue();
    const vs = [...new Set(vendorList.filter(Boolean))];
    sel.innerHTML = `<option value="">請選擇廠商（${vs.length} 家）</option>` +
      vs.map(v => `<option value="${esc(v)}">${esc(v)}</option>`).join('') +
      `<option value="${OTHER}">其他（手動輸入）</option>`;
    if (keep && vs.includes(keep)) { sel.value = keep; $('tk-vendor').value = ''; }
    else if (keep) { sel.value = OTHER; $('tk-vendor').value = keep; }
    else sel.value = '';
    $('tk-vendor-wrap').hidden = sel.value !== OTHER;
  }

  function visible() {
    const m = val('tk-month'), q = val('tk-q').toLowerCase();
    return tickets.filter(t => (!m || String(t.date).indexOf(m + '/') === 0) &&
      (!q || [t.no, t.vendor, t.title, t.docNo, t.issuer, t.status].join(' ').toLowerCase().includes(q)));
  }

  function renderList() {
    const rows = visible();
    const row = t => {
      const v = isVoid(t), ed = !!(editing && editing.no === t.no), off = busy || ed ? 'disabled' : '';
      return `<tr class="${v ? 'tk-voided' : ed ? 'tk-editing' : ''}">
        <td><input type="checkbox" data-tk-sel="${esc(t.no)}" ${selected.has(t.no) ? 'checked' : ''} aria-label="選取 ${esc(t.no)}"></td>
        <td><span class="tk-x">${esc(t.no)}</span>${v ? ` <span class="imp-badge" title="${esc([t.voidedAt, t.voidedBy].filter(Boolean).join('　'))}">${VOID}</span>` : ''}</td>
        <td class="tk-x">${esc(t.date)}</td><td class="tk-x">${esc(t.vendor)}</td>
        <td class="tk-x">${esc(t.title)}${t.photos ? '' : ' <span class="muted">（無照片）</span>'}</td>
        <td class="num tk-x">${money(t.amount)}</td>
        <td>${v ? esc(t.docNo) : `<span class="tk-doc"><input value="${esc(t.docNo)}" data-tk-doc="${esc(t.no)}" maxlength="30" placeholder="S-19-…" aria-label="${esc(t.no)} 文件編號" ${ed ? 'disabled' : ''}><button type="button" class="btn" data-tk-docsave="${esc(t.no)}" ${off}>存</button></span>`}</td>
        <td>${v ? '' : `<button type="button" class="btn" data-tk-edit="${esc(t.no)}" aria-label="修改 ${esc(t.no)}" ${off}>${ed ? '修改中' : '修改'}</button>`}</td>
      </tr>`;
    };
    $('tk-rows').innerHTML = rows.length ? rows.map(row).join('') : `<tr><td colspan="8" class="muted">${loaded ? '沒有符合的勸導單' : '尚未讀取'}</td></tr>`;
    const all = $('tk-all');
    all.checked = rows.length > 0 && rows.every(t => selected.has(t.no));
    all.indeterminate = !all.checked && rows.some(t => selected.has(t.no));
    updateExport();
  }

  function updateExport() {
    const n = selected.size;
    const b = $('tk-export');
    if (!b) return;
    b.textContent = n ? `合併輸出 PDF（已選 ${n} 張）` : '合併輸出 PDF';
    b.disabled = busy || !n;
    const m = voidable().length, vb = $('tk-void');
    vb.textContent = m ? `批次撤銷（${m} 張）` : '批次撤銷';
    vb.disabled = busy || !m;
  }

  /** 已勾選、還沒撤銷的單（含被月份／搜尋篩掉、畫面上看不到的）。 */
  const voidable = () => tickets.filter(t => selected.has(t.no) && !isVoid(t)).sort((a, b) => (a.no < b.no ? -1 : 1));

  async function voidSelected() {
    const list = voidable();
    if (busy || !list.length) return;
    if (list.length > MAX_VOID) { msg(`一次最多撤銷 ${MAX_VOID} 張，目前勾選 ${list.length} 張。`, 'error'); return; }
    if (editing && list.some(t => t.no === editing.no)) { msg(`${editing.no} 正在修改中，請先儲存或取消修改再撤銷。`, 'error'); return; }
    const lines = list.slice(0, 15).map(t => [t.no, t.docNo, t.vendor, t.title].filter(Boolean).join('｜'));
    if (list.length > 15) lines.push(`…另有 ${list.length - 15} 張`);
    if (!confirm(`確定撤銷以下 ${list.length} 張勸導單？\n${lines.join('\n')}\n\n編號會保留並標示「已撤銷」，撤銷後不能再修改。`)) return;
    setBusy(true);
    try {
      msg('正在撤銷…', 'info');
      const r = await call('ticketVoid', { nos: list.map(t => t.no) });
      const asked = new Set(list.map(t => t.no)), done = new Set(r.voided || []);
      tickets.forEach(t => {
        if (done.has(t.no)) { t.status = VOID; t.voidedAt = r.voidedAt; t.voidedBy = r.voidedBy; }
        if (asked.has(t.no)) selected.delete(t.no);
      });
      msg(`已撤銷 ${done.size} 張，編號保留。` + (r.skipped ? `另有 ${r.skipped} 張先前已被撤銷。` : ''), 'ok');
      loadList();
    } catch (e) {
      msg('撤銷失敗：' + errMsg(e) + (e.ambiguous ? '（可能已撤銷，請先按「重新整理」確認）' : ''), 'error');
    } finally {
      setBusy(false);
      renderList();
    }
  }

  /* ---------------------------------------------------------------- 修改 */

  /** 表單裡有還沒送出的內容（日期、廠商、開單人員是沿用值，不算）。 */
  const formDirty = () => !!(val('tk-fine') || val('tk-title') || val('tk-detail') || val('tk-amount') || formPhotos.length);

  async function startEdit(no) {
    const t = tickets.find(x => x.no === no);
    if (busy || !t || isVoid(t)) return;
    if ((editing || formDirty()) && !confirm('上方表單有尚未送出的內容，要放棄並改為修改 ' + no + ' 嗎？')) return;
    setBusy(true);
    let urls = [];
    try {
      if (t.photos) {
        msg('正在讀取 ' + no + ' 的照片…', 'info');
        const r = await call('ticketPhotos', { nos: [no] });
        urls = (r.photos && r.photos[no]) || [];
        if (urls.length !== t.photos) throw new Error('照片張數跟清單不同，請按「重新整理」後再試。');
      }
    } catch (e) {
      msg('無法開始修改：' + errMsg(e), 'error');
      setBusy(false);
      return;
    }
    editing = Object.assign({}, t);
    $('tk-date').value = rocToIso(t.date);
    fillVendors(t.vendor);
    $('tk-fine').value = fines().some(f => f.no === t.fineNo) ? t.fineNo : 'other';
    showFine(true);
    $('tk-amount').value = t.amount;
    $('tk-title').value = t.title;
    $('tk-detail').value = t.detail;
    $('tk-issuer').value = t.issuer;
    $('tk-fix').value = t.fixDate;
    $('tk-floor').value = t.floor;
    (document.querySelector(`input[name="tk-side"][value="${CSS.escape(t.side || '')}"]`) || document.querySelector('input[name="tk-side"][value=""]')).checked = true;
    $('tk-docno').value = t.docNo; autoDocNo = '';
    $('tk-docno-hint').textContent = '';
    formPhotos = urls.map((url, keep) => ({ keep, url }));
    renderPhotos();
    formMode();
    setBusy(false);
    renderList();
    msg('');
    $('tk-form-card').scrollIntoView({ block: 'start', behavior: 'smooth' });
    $('tk-form-title').focus({ preventScroll: true });
  }

  function formMode() {
    $('tk-form-title').textContent = editing ? '修改勸導單 ' + editing.no : '開立安全衛生勸導罰款單';
    $('tk-submit').textContent = editing ? '儲存修改' : '送出開單';
    $('tk-cancel').hidden = !editing;
    $('tk-form-card').classList.toggle('tk-editing-card', !!editing);
    $('tk-preview-box').hidden = true; $('tk-preview-box').innerHTML = '';
  }

  /** 結束修改，表單回到開新單。 */
  function endEdit() {
    editing = null;
    clearForm();
    $('tk-date').value = isoToday();
    $('tk-fix').value = '即日改善';
    $('tk-issuer').value = ctx.userName || '';
    fillVendors('');
    formMode();
    renderList();
  }

  async function saveEdit(d) {
    const no = editing.no;
    if (!confirm(`確定儲存 ${no} 的修改？\n${d.vendor}｜${d.title}｜${money(d.amount)}`)) return;
    setBusy(true);
    try {
      msg('正在儲存修改，請勿關閉網頁…', 'info');
      const expect = {};
      ['date', 'vendor', 'amount', 'fineNo', 'fineCat', 'title', 'detail', 'issuer', 'fixDate', 'side', 'floor',
        'docNo', 'photos', 'status', 'updatedAt'].forEach(k => { expect[k] = editing[k]; });
      const r = await call('ticketUpdate', Object.assign({}, d, {
        no, amount: Number(d.amount), expect, photos: formPhotos.map(p => (typeof p === 'string' ? p : p.keep))
      }));
      delete photoCache[no];   // 下次輸出 PDF 重新讀
      if (r.ticket) tickets = tickets.map(x => (x.no === no ? r.ticket : x));
      if (r.ticket && !vendorList.includes(r.ticket.vendor)) vendorList = vendorList.concat(r.ticket.vendor).sort((a, b) => a.localeCompare(b, 'zh-Hant'));
      fillMonths();
      endEdit();
      msg(r.changed ? `${no} 已修改。` : `${no} 內容沒有變動。`, 'ok');
    } catch (err) {
      msg('修改失敗：' + errMsg(err) + (err.ambiguous ? '（可能已儲存，請先按「重新整理」確認）' : ''), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function saveDocNo(no) {
    const input = document.querySelector(`[data-tk-doc="${CSS.escape(no)}"]`);
    if (!input || busy) return;
    const docNo = String(input.value || '').trim().toUpperCase();
    if (docNo && !/^[A-Z0-9][A-Z0-9-]{0,29}$/.test(docNo)) { msg('文件編號只能有英數字與「-」，例如 S-19-0171。', 'error'); return; }
    input.disabled = true;
    try {
      const r = await call('ticketSetDocNo', { no, docNo });
      const t = tickets.find(x => x.no === no);
      if (t) t.docNo = r.docNo;
      suggestDocNo();
      input.value = r.docNo;
      msg(`${no} 文件編號已${r.docNo ? '存為 ' + r.docNo : '清除'}。`, 'ok');
    } catch (e) {
      msg('文件編號儲存失敗：' + errMsg(e), 'error');
    } finally {
      input.disabled = false;
    }
  }

  /* ---------------------------------------------------------------- 送出 */

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    let d;
    try { d = formData(); checkForm(d); } catch (err) { msg(errMsg(err), 'error'); return; }
    if (editing) return saveEdit(d);
    if (!confirm(`確定開立勸導單？\n${d.vendor}｜${d.title}｜${money(d.amount)}\n送出後系統自動配罰單編號。`)) return;
    setBusy(true);
    let sent = false;
    try {
      msg('正在上傳照片並開單，請勿關閉網頁…', 'info');
      const photos = formPhotos.slice();
      sent = true;
      const r = await call('ticketCreate', Object.assign({}, d, { amount: Number(d.amount), photos }));
      const t = r.ticket;
      if (t) {
        photoCache[t.no] = photos;
        tickets = [t].concat(tickets.filter(x => x.no !== t.no));
        selected.add(t.no);
        // 手填的新廠商：data 分頁公式下次讀取就會有，這裡先加進選單並選好（常連續開同一家）
        if (t.vendor && !vendorList.includes(t.vendor)) vendorList = vendorList.concat(t.vendor).sort((a, b) => a.localeCompare(b, 'zh-Hant'));
        fillMonths(); fillVendors(t.vendor); renderList();
      }
      // 保留日期、廠商、開單人員（常連續開同一家），其餘清空
      clearForm();
      msg(`已開立 ${t ? t.no : ''}，已在下方清單勾選，可直接按「合併輸出 PDF」。`, 'ok');
    } catch (err) {
      msg('開單失敗：' + errMsg(err) + (sent && err.ambiguous ? '（可能已開立，請先按「重新整理」確認，避免重複開單）' : ''), 'error');
      if (/文件編號 .* 已經用在/.test(errMsg(err))) loadList();   // 別人剛用掉這一號：重讀清單，自動帶的號碼會往後跳
    } finally {
      setBusy(false);
    }
  }

  function clearForm() {
    ['tk-title', 'tk-detail', 'tk-floor', 'tk-docno', 'tk-amount'].forEach(id => { $(id).value = ''; });
    autoDocNo = ''; suggestDocNo();
    $('tk-fine').value = ''; onFineChange();
    document.querySelector('input[name="tk-side"][value=""]').checked = true;
    formPhotos = []; renderPhotos();
    $('tk-preview-box').hidden = true; $('tk-preview-box').innerHTML = '';
  }

  async function call(action, data) {
    const token = ctx.getToken();
    if (!token) { ctx.needLogin(); throw new Error('登入已過期，請重新登入後再試（輸入中的內容會保留）。'); }
    let r;
    const fail = m => { const e = new Error(m); e.ambiguous = true; return e; };
    try {
      r = await fetch(ctx.apiUrl, {
        method: 'POST', redirect: 'follow', credentials: 'omit',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action, token, data: data || {} })
      });
    } catch (e) { throw fail('無法連線到後端，請檢查網路。'); }
    if (!r.ok) throw fail('後端暫時無法回應（' + r.status + '）');
    let j;
    try { j = await r.json(); } catch (e) { throw fail('後端回應格式錯誤（可能是 Apps Script 逾時或尚未部署新版）'); }
    if (!j.ok) {
      if (j.error === 'auth') ctx.needLogin();
      throw new Error(j.message || '操作失敗');
    }
    return j;
  }

  /* ---------------------------------------------------------------- 預覽與輸出 PDF */

  async function preview() {
    if (busy) return;
    let d;
    try { d = formData(); checkForm(d); } catch (err) { msg(errMsg(err), 'error'); return; }
    setBusy(true);
    try {
      const t = Object.assign({}, d, { no: editing ? editing.no : '（送出後編號）', date: isoToRoc(d.date), amount: Number(d.amount) });
      const canvas = await renderTicket(t, await loadImages(formPhotos.map(photoUrl)));
      const box = $('tk-preview-box');
      box.innerHTML = `<p class="muted">${editing ? '預覽（修改尚未儲存）' : '預覽（尚未開單；罰單編號送出後才會配發）'}</p><img alt="勸導單預覽" src="${canvas.toDataURL('image/jpeg', 0.8)}">`;
      box.hidden = false;
      box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } catch (err) {
      msg('預覽失敗：' + errMsg(err), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function exportSelected() {
    if (busy || !selected.size) return;
    const list = tickets.filter(t => selected.has(t.no)).sort((a, b) => (a.no < b.no ? -1 : 1));
    const note = $('tk-export-msg');
    setBusy(true);
    try {
      // 照片分批向後端拿（每批 3 張單，回應不會太大）
      const need = list.filter(t => t.photos && !photoCache[t.no]).map(t => t.no);
      for (let i = 0; i < need.length; i += 3) {
        note.textContent = `下載照片 ${Math.min(i + 3, need.length)}/${need.length} 張單…`;
        const r = await call('ticketPhotos', { nos: need.slice(i, i + 3) });
        Object.keys(r.photos || {}).forEach(no => { photoCache[no] = (r.photos[no] || []).filter(Boolean); });
      }
      const pages = [];
      for (let i = 0; i < list.length; i++) {
        note.textContent = `產生 PDF 第 ${i + 1}/${list.length} 頁…`;
        const canvas = await renderTicket(list[i], await loadImages(photoCache[list[i].no] || []));
        pages.push({ jpeg: dataUrlBytes(canvas.toDataURL('image/jpeg', PDF_JPEG_QUALITY)), w: canvas.width, h: canvas.height });
        await new Promise(r => setTimeout(r, 0));   // 讓畫面有機會更新進度
      }
      const name = list.length === 1 ? fileName(list[0])
        : `${TITLE}--合併${list.length}張--${list[0].date.replace(/\//g, '.')}~${list[list.length - 1].date.replace(/\//g, '.')}.pdf`;
      download(buildPdf(pages), name);
      const missing = list.filter(t => t.photos && !(photoCache[t.no] || []).length).map(t => t.no);
      note.textContent = `已輸出 ${list.length} 張：${name}` + (missing.length ? `（${missing.join('、')} 照片讀不到，PDF 照片欄空白）` : '');
    } catch (err) {
      note.textContent = '';
      msg('輸出 PDF 失敗：' + errMsg(err), 'error');
    } finally {
      setBusy(false);
    }
  }

  function fileName(t) {
    const clean = s => String(s || '').replace(/[\\/:*?"<>|\r\n]+/g, ' ').trim();
    return [TITLE, t.date.replace(/\//g, '.'), t.no, clean(t.vendor), clean(t.title)].join('--') + (isVoid(t) ? '--' + VOID : '') + (t.docNo ? `--（${clean(t.docNo)}）` : '') + '.pdf';
  }

  function download(bytes, name) {
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    const a = document.createElement('a');
    a.href = url; a.download = name; a.rel = 'noopener';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  function loadImage(src) {
    return new Promise(resolve => {
      if (!src) { resolve(null); return; }
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }
  const loadImages = urls => Promise.all((urls || []).slice(0, MAX_PHOTOS).map(loadImage)).then(a => a.filter(Boolean));

  function dataUrlBytes(u) {
    const b = atob(u.slice(u.indexOf(',') + 1));
    const out = new Uint8Array(b.length);
    for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
    return out;
  }

  /* ---------------------------------------------------------------- 單據版面（仿紙本，單位 mm） */

  async function renderTicket(t, photos) {
    if (!logoImg) logoImg = await loadImage('ticket-logo.png');
    const k = DPI / 25.4;
    const c = document.createElement('canvas');
    c.width = Math.round(PAGE_MM[0] * k); c.height = Math.round(PAGE_MM[1] * k);
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.scale(k, k);
    const pt = n => n * 25.4 / 72;    // 字級 pt → mm
    const font = (size, fam, bold) => { g.font = `${bold ? 'bold ' : ''}${pt(size)}px ${fam}`; };
    const text = (s, x, y, o) => {
      o = o || {};
      font(o.size || 12, o.fam || SANS, o.bold);
      g.fillStyle = o.color || '#000';
      g.textAlign = o.align || 'left';
      g.textBaseline = 'middle';
      let str = String(s == null ? '' : s);
      if (o.max) { while (str.length > 1 && g.measureText(str).width > o.max) str = str.slice(0, -1); }
      g.fillText(str, x, y);
      return g.measureText(str).width;
    };
    const box = (x, y, w, h, fill) => {
      if (fill) { g.fillStyle = fill; g.fillRect(x, y, w, h); }
      g.strokeStyle = '#000'; g.lineWidth = 0.3; g.strokeRect(x, y, w, h);
    };
    const check = (x, y, s, on) => {
      g.strokeStyle = '#000'; g.lineWidth = 0.25; g.strokeRect(x, y - s / 2, s, s);
      if (on) {
        g.lineWidth = 0.6; g.beginPath();
        g.moveTo(x + s * 0.18, y); g.lineTo(x + s * 0.42, y + s * 0.3); g.lineTo(x + s * 0.85, y - s * 0.35); g.stroke();
      }
    };
    const YEL = '#fff200', RED = '#e00000';

    // 頁首：logo、工程名稱、標題、右上角文件編號
    if (logoImg) g.drawImage(logoImg, 15, 12, 19, 19 * logoImg.naturalHeight / logoImg.naturalWidth);
    text(PROJECT, 105, 15.5, { size: 13, fam: KAI, bold: true, align: 'center' });
    text(TITLE, 105, 23.5, { size: 17, fam: KAI, bold: true, align: 'center' });
    if (t.docNo) text(t.docNo, 197, 7, { size: 12, align: 'right' });

    // 表格欄位：標籤 14.2–35.4、值 35.4–116.9、標籤 116.9–143.4、值 143.4–197.7
    const X = [14.2, 35.4, 116.9, 143.4, 197.7], W = X[4] - X[0];
    let y = 28.8;
    const RH = 8.4;
    const label = (s, x0, x1, yy, h) => text(s, (x0 + x1) / 2, yy + h / 2, { size: 13, fam: KAI, align: 'center' });
    const pair = (l1, v1, l2, v2, o1) => {
      box(X[0], y, W, RH, YEL);
      [X[1], X[2], X[3]].forEach(x => { g.beginPath(); g.moveTo(x, y); g.lineTo(x, y + RH); g.stroke(); });
      label(l1, X[0], X[1], y, RH);
      text(v1, (X[1] + X[2]) / 2, y + RH / 2, Object.assign({ size: 12, align: 'center', max: X[2] - X[1] - 2 }, o1));
      label(l2, X[2], X[3], y, RH);
      text(v2, (X[3] + X[4]) / 2, y + RH / 2, { size: 12, align: 'center', max: X[4] - X[3] - 2 });
      y += RH;
    };
    pair('廠　　商', t.vendor, '發現日期', t.date);
    pair('罰款金額', money(t.amount), '罰單編號', t.no, { color: RED, size: 13 });
    box(X[0], y, W, RH, YEL);
    g.beginPath(); g.moveTo(X[1], y); g.lineTo(X[1], y + RH); g.stroke();
    label('缺失事項', X[0], X[1], y, RH);
    text(t.title, X[1] + 1, y + RH / 2, { size: 12, max: X[4] - X[1] - 2 });
    y += RH;
    pair('開單人員', t.issuer, '改善日期', t.fixDate || '即日改善', { size: 12 });

    // 發現區域（兩行，每行兩個方位）
    let h = 17.4;
    box(X[0], y, W, h);
    g.beginPath(); g.moveTo(X[1], y); g.lineTo(X[1], y + h); g.stroke();
    label('發現區域', X[0], X[1], y, h);
    SIDES.forEach((s, i) => {
      const cx = i % 2 ? 129 : X[1] + 1.5, cy = y + (i < 2 ? h * 0.27 : h * 0.73);
      const on = t.side === s;
      check(cx, cy, 3.6, on);
      let x = cx + 4.6;
      x += text(s + '/區', x, cy, { size: 13, fam: KAI });
      const fl = on ? t.floor : '';
      g.lineWidth = 0.25; g.beginPath(); g.moveTo(x + 0.5, cy + 2.2); g.lineTo(x + 10.5, cy + 2.2); g.stroke();
      if (fl) text(fl, x + 5.5, cy, { size: 12, align: 'center', max: 10 });
      text('樓', x + 11.5, cy, { size: 13, fam: KAI });
    });
    y += h;

    // 缺失概述：前綴黑字＋內容紅字，自動換行
    h = 33;
    box(X[0], y, W, h);
    g.beginPath(); g.moveTo(X[1], y); g.lineTo(X[1], y + h); g.stroke();
    label('缺失概述', X[0], X[1], y, h);
    wrapRuns(g, [{ s: prefixOf(t), color: '#000' }, { s: t.detail, color: RED }], X[1] + 1.5, y + 5, X[4] - X[1] - 3, 8.2, y + h - 2, pt(13));
    y += h;

    // 缺失照片
    h = 7.3;
    box(X[0], y, W, h);
    text('缺失照片', 105, y + h / 2, { size: 11, fam: KAI, align: 'center' });
    y += h;
    h = 105;
    box(X[0], y, W, h);
    const pad = 3;
    if (photos.length === 1) fit(g, photos[0], X[0] + pad, y + pad, W - pad * 2, h - pad * 2);
    else if (photos.length >= 2) {
      const half = W / 2;
      g.beginPath(); g.moveTo(X[0] + half, y); g.lineTo(X[0] + half, y + h); g.stroke();
      fit(g, photos[0], X[0] + pad, y + pad, half - pad * 2, h - pad * 2);
      fit(g, photos[1], X[0] + half + pad, y + pad, half - pad * 2, h - pad * 2);
    }
    y += h;

    // 意見欄（勾選與用印留白，列印後手寫）
    h = 30;
    box(X[0], y, W, h);
    g.beginPath(); g.moveTo(X[1], y); g.lineTo(X[1], y + h); g.stroke();
    label('意 見 欄', X[0], X[1], y, h);
    g.fillStyle = YEL; g.fillRect(X[1] + 0.15, y + 0.15, X[4] - X[1] - 0.3, 10);
    check(X[1] + 1.5, y + 5, 4.2, false);
    text('罰款由當期工程款扣除。', X[1] + 6.5, y + 5, { size: 18, fam: KAI, color: RED });
    check(X[1] + 1.5, y + 15.5, 3.6, false);
    text('已即時改善，本次不予罰款。', X[1] + 6, y + 15.5, { size: 13, fam: KAI });
    check(X[1] + 1.5, y + 24.5, 3.6, false);
    text('其他：', X[1] + 6, y + 24.5, { size: 13, fam: KAI });
    y += h;

    // 簽名列
    y += 5;
    text('工地主任：', 15, y, { size: 13, fam: KAI });
    text('職安人員：', 76, y, { size: 13, fam: KAI });
    text('廠　　商：', 137, y, { size: 13, fam: KAI });

    // 已撤銷：整頁斜壓半透明紅字（不遮住內容與編號）
    if (isVoid(t)) {
      g.save();
      g.translate(PAGE_MM[0] / 2, PAGE_MM[1] / 2); g.rotate(-Math.PI / 6);
      g.globalAlpha = 0.35; g.strokeStyle = RED; g.lineWidth = 2;
      g.strokeRect(-72, -24, 144, 48);
      text(VOID, 0, 0, { size: 110, fam: KAI, bold: true, align: 'center', color: RED });
      g.restore();
    }
    return c;
  }

  /** 照片等比縮放置中。 */
  function fit(g, img, x, y, w, h) {
    const k = Math.min(w / img.naturalWidth, h / img.naturalHeight);
    const dw = img.naturalWidth * k, dh = img.naturalHeight * k;
    g.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  }

  /** 多色文字逐字換行（中文沒有空白可斷）。超出 maxY 的部分以「…」截斷。 */
  function wrapRuns(g, runs, x0, y0, width, lineH, maxY, size) {
    g.font = `${size}px ${SANS}`;
    g.textAlign = 'left'; g.textBaseline = 'middle';
    let x = x0, y = y0;
    for (const run of runs) {
      g.fillStyle = run.color;
      for (const ch of String(run.s || '').replace(/\s*\n\s*/g, ' ')) {
        const w = g.measureText(ch).width;
        if (x + w > x0 + width) {
          x = x0; y += lineH;
          if (y > maxY - lineH / 2) { g.fillText('…', x, y - lineH); return; }
        }
        g.fillText(ch, x, y);
        x += w;
      }
    }
  }

  /** 最小 PDF：每頁一張全頁 JPEG（DCTDecode）。pages: [{ jpeg: Uint8Array, w, h }]，回傳 Uint8Array。 */
  function buildPdf(pages) {
    const enc = new TextEncoder();
    const parts = [];
    const offsets = [];
    let len = 0;
    const put = x => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; };
    const W = (PAGE_MM[0] / 25.4 * 72).toFixed(2), H = (PAGE_MM[1] / 25.4 * 72).toFixed(2);
    const obj = (n, body) => { offsets[n] = len; put(`${n} 0 obj\n`); body(); put('\nendobj\n'); };
    const count = 2 + pages.length * 3;
    put(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));  // %PDF-1.4 + 二進位註記
    obj(1, () => put('<< /Type /Catalog /Pages 2 0 R >>'));
    obj(2, () => put(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((p, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`));
    pages.forEach((p, i) => {
      const n = 3 + i * 3;
      obj(n, () => put(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${n + 2} 0 R >> >> /Contents ${n + 1} 0 R >>`));
      const cs = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
      obj(n + 1, () => put(`<< /Length ${cs.length} >>\nstream\n${cs}\nendstream`));
      obj(n + 2, () => {
        put(`<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`);
        put(p.jpeg);
        put('\nendstream');
      });
    });
    const xref = len;
    let x = `xref\n0 ${count + 1}\n0000000000 65535 f \n`;
    for (let n = 1; n <= count; n++) x += String(offsets[n]).padStart(10, '0') + ' 00000 n \n';
    put(x + `trailer\n<< /Size ${count + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    const out = new Uint8Array(len);
    let o = 0;
    parts.forEach(b => { out.set(b, o); o += b.length; });
    return out;
  }

  window.Ticket = { show, _buildPdf: buildPdf, _render: renderTicket, _nextDocNo: nextDocNo };
})();
