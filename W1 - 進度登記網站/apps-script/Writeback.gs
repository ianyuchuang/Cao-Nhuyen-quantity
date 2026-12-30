/**
 * 回填正式版（每天 02:00 自動執行，也可從試算表選單手動執行）
 *
 * 使用者 2026-12-29 決定：依工程師填的「施工日期」逐日填回正式版，並在每日半夜同步時自動執行
 * （2026-12-09～12-28 的舊規則是差額一次補到昨天）。
 *   網站累計(D)  ＝「網站每日數量」J 期初 ＋ K 欄起到 D 的逐日數量
 *   正式版累計(D)＝ 正式版 K 欄起到 D 的數值合計（同事手填的數量都算進去，不會減少）
 *   總差額 ＝ 昨天的 網站累計 − 正式版累計；> 0 才補，而且補的合計一定等於總差額，不會重複計算
 *   分到哪一天：累計補量(D) ＝ D 到昨天之間「網站累計 − 正式版累計」的最小值（不小於 0），
 *     當日補量 ＝ 累計補量(D) − 累計補量(前一天)，寫入值 ＝ 原值 ＋ 當日補量。
 *     → 正式版沒人填時，每天補的就是網站當天的量；同事已填（同一天、早幾天或晚幾天）的量會先扣掉。
 *   上線日之前就有的差額沒有對應的施工日期 → 補到昨天。只寫上線日～昨天的格子。
 *   總差額 < 0（正式版較多）→ 不寫，列出來由內業處理；< 0.01 視為一致；當日補量 < 0.01 併到下一個有補量的日期
 *   單位是樘、扇、株等論件計的（WB.INT_UNITS）：網站累計只取整數（未滿 1 的部分不補），滿整數才回填，回填後正式版累計是整數；
 *     正式版原本就有小數時（例如 4.24），會補到整數（0.76 → 5）
 *   「設定」表「回填排除層級」列的層級、層級在正式版找不到或重複 → 不寫，列出來
 *   某一天那格是公式或文字 → 只略過那一天，列出來
 *
 * 自動：nightlyJob → nightlyWriteback_（不經對話框直接寫入，記到「回填紀錄」）。
 * 選單「依施工日期回填正式版」（menuWritebackOneStep）：算出計畫、寫預覽分頁、在對話框列出要寫的格子，按「確定」才寫入。
 * 也可分兩步：
 *   1. menuWritebackPreview：讀正式版（即時）算出計畫，寫到「回填正式版預覽」，計畫存快取 30 分鐘；
 *   2. menuWritebackApply：重新讀正式版再算一次，只寫「和預覽完全相同」的格子（期間被別人改過的略過並列出）。
 * 寫入用 Sheets API（進階服務）只寫那幾格，值用 RAW。網頁 API（Api.gs）沒有任何路徑會呼叫這裡。
 */

var WB = {
  PREVIEW: '回填正式版預覽',
  LOG: '回填紀錄',
  CACHE_KEY: 'wb_plan',
  TTL: 1800,
  MIN_DIFF: 0.01,   // |差額| 小於這個值視為一致
  EPS: 0.0005,      // 寫入前比對預覽用
  MAX_LINES: 40,    // 對話框最多列幾格（其餘看預覽分頁）
  // 論件計的單位：累計滿整數才回填（「式」常以比例計，不列入）
  INT_UNITS: ['樘', '扇', '株', '座', '組', '支', '只', '台', '部', '柱', '次', '個', '片', '塊', '套', '盞', '具'],
  INT_TOL: 0.005,    // 1.999 這類捨入誤差視為滿整數
  EXCLUDE_KEY: '回填排除層級'
};

/** 「設定」表「回填排除層級」→ { 層級: 1 }。直接讀表、不經設定快取（剛改完排除清單就要生效；用 API 改「設定」表不會觸發 onEdit 清快取） */
function writebackExcludes_() {
  var out = {}, raw = '';
  var sh = sheet_(CFG.SH.SET);
  sh.getRange(1, 1, Math.max(sh.getLastRow(), 1), 2).getValues().forEach(function (r) { if (trim_(r[0]) === WB.EXCLUDE_KEY) raw = r[1]; });
  String(raw || '').split(/[,，、;；\s]+/).forEach(function (x) { x = trim_(x); if (x) out[x] = 1; });
  return out;
}

/**
 * 純計算（可測試）：offValues＝正式版 values（含表頭列），offFormulas＝{ c0: 起始欄 index, rows: [[公式或值]] }，
 * web＝{dates, rows:{層級:{J, d:[...]}}}，levels＝網站管理層級，goLive／target＝'yyyy-MM-dd'（只寫這段日期），
 * exclude＝{ 層級: 1 }（設定排除，不寫）。
 * 回傳 { goLive, target, items: [一格一筆，含 date、col], skipped }
 */
function computeWriteback_(offValues, offFormulas, web, levels, goLive, target, exclude) {
  exclude = exclude || {};
  var range = officialDateRange_(offValues, goLive, target);
  if (!range.hasTarget) return { error: '正式版沒有 ' + target + ' 的日期欄' };
  var before = range.before, days = range.days;   // before：上線日前的欄；days：[{d, j}] 上線日～target，依日期排序
  var webDates = [];
  web.dates.forEach(function (d, k) { if (d && d <= target) webDates.push({ d: d, k: k }); });
  webDates.sort(function (a, b) { return a.d < b.d ? -1 : a.d > b.d ? 1 : a.k - b.k; });

  var rowOf = {}, dup = {};
  for (var i = CFG.HEADER_ROWS; i < offValues.length; i++) {
    var lv = trim_(offValues[i][0]);
    if (!lv) continue;
    if (rowOf[lv] != null) dup[lv] = 1; else rowOf[lv] = i;
  }

  var items = [], skipped = [], seen = {};
  levels.forEach(function (lv) {
    if (!lv || seen[lv]) return;
    seen[lv] = 1;
    var w = web.rows[lv];
    if (!w) return;                        // 網站每日數量沒有這個層級（沒有期初也沒有登記）
    var webCum = num_(w.J);
    webDates.forEach(function (x) { webCum += num_(w.d[x.k]); });
    webCum = round_(webCum, 3);
    var base = { lv: lv, name: w.name || '', web: webCum };
    if (dup[lv]) return skipped.push(Object.assign(base, { why: '正式版層級重複' }));
    var r = rowOf[lv];
    if (r == null) return skipped.push(Object.assign(base, { why: '正式版找不到層級' }));
    var row = offValues[r];
    var cell = function (j) { return typeof row[j] === 'number' ? row[j] : 0; };
    base.name = trim_(row[1]) || base.name;
    var unit = trim_(row[2]), isInt = WB.INT_UNITS.indexOf(unit) >= 0;
    var whole = function (v) { return isInt ? Math.floor(v + WB.INT_TOL) : v; };   // 論件計：網站累計只取整數

    // 每一天的累計差額 gap(D)；gap0＝上線日前一天
    var wc = num_(w.J), oc = 0, p = 0;
    before.forEach(function (j) { oc += cell(j); });
    while (p < webDates.length && webDates[p].d < goLive) wc += num_(w.d[webDates[p++].k]);
    var gap0 = whole(wc) - oc;
    var gaps = days.map(function (x) {
      while (p < webDates.length && webDates[p].d <= x.d) wc += num_(w.d[webDates[p++].k]);
      oc += cell(x.j);
      return whole(wc) - oc;
    });
    var offCum = round_(oc, 3), total = round_(webCum - offCum, 3);
    Object.assign(base, { row: r + 1, off: offCum });
    if (Math.abs(total) < WB.MIN_DIFF) return;
    if (exclude[lv]) return skipped.push(Object.assign(base, { add: total, why: '設定排除（' + WB.EXCLUDE_KEY + '）' }));
    if (total < 0) return skipped.push(Object.assign(base, { add: total, why: '差額為負（正式版較多）' }));
    if (isInt) {
      var part = total;
      total = round_(whole(webCum) - offCum, 3);
      if (total < WB.MIN_DIFF) return skipped.push(Object.assign(base, { add: part, why: '未滿整數（單位：' + unit + '）' }));
    }

    // 累計補量 A(D)＝D 之後（含）gap 的最小值：不遞減，任何一天補完都不會讓之後的正式版累計超過網站
    var A = new Array(days.length), m = Infinity;
    for (var q = days.length - 1; q >= 0; q--) { m = Math.min(m, gaps[q]); A[q] = round_(Math.max(0, m), 3); }
    A[days.length - 1] = total;
    var a0 = Math.min(A[0], round_(Math.max(0, gap0), 3));   // 上線日之前就有的差額 → 補到最後一天
    var adds = A.map(function (a, k) { return round_(a - (k ? A[k - 1] : a0), 3); });
    adds[adds.length - 1] = round_(adds[adds.length - 1] + a0, 3);
    var carry = 0, last = -1;
    adds.forEach(function (a, k) {
      var v = round_(a + carry, 3);
      if (v < WB.MIN_DIFF) { carry = v; adds[k] = 0; } else { carry = 0; adds[k] = v; last = k; }
    });
    if (carry > 0 && last >= 0) adds[last] = round_(adds[last] + carry, 3);

    adds.forEach(function (add, k) {
      if (!(add > 0)) return;
      var j = days[k].j, old = row[j];
      var x = Object.assign({}, base, { date: days[k].d, col: j + 1, add: add });
      var f = ((offFormulas && offFormulas.rows[r]) || [])[j - (offFormulas ? offFormulas.c0 : 0)];
      if (typeof f === 'string' && f.charAt(0) === '=') return skipped.push(Object.assign(x, { why: '目標格是公式' }));
      if (old !== '' && old != null && typeof old !== 'number') return skipped.push(Object.assign(x, { why: '目標格是文字' }));
      x.old = old === '' || old == null ? '' : old;
      x.val = round_(num_(x.old) + add, 3);
      items.push(x);
    });
  });
  return { goLive: goLive, target: target, items: items, skipped: skipped };
}

/** 正式版表頭：上線日前的欄 before（0 起算）、上線日～target 的 days [{d, j}]（依日期排序）、是否有 target 那一欄 */
function officialDateRange_(offValues, goLive, target) {
  var hdr = offValues[CFG.HEADER_ROWS - 1] || [], before = [], days = [], hasTarget = false;
  for (var j = CFG.COL_FIRST_DATE - 1; j < hdr.length; j++) {
    var ds = dateStr_(hdr[j]);
    if (!ds || ds > target) continue;
    if (ds === target) hasTarget = true;
    if (ds < goLive) before.push(j); else days.push({ d: ds, j: j });
  }
  days.sort(function (a, b) { return a.d < b.d ? -1 : a.d > b.d ? 1 : a.j - b.j; });
  return { before: before, days: days, hasTarget: hasTarget };
}

/** 讀「網站每日數量」：{ dates, rows:{層級:{J, name, d:[逐日]}} } */
function readWebDaily_() {
  var sh = sheet_(CFG.SH.DAILY);
  var lastRow = sh.getLastRow(), lastCol = sh.getLastColumn();
  var dates = sh.getRange(CFG.HEADER_ROWS, CFG.COL_FIRST_DATE, 1, lastCol - CFG.COL_FIRST_DATE + 1).getValues()[0].map(dateStr_);
  var rows = {};
  if (lastRow > CFG.HEADER_ROWS) {
    var v = sh.getRange(CFG.HEADER_ROWS + 1, 1, lastRow - CFG.HEADER_ROWS, lastCol).getValues();
    v.forEach(function (r) {
      var lv = trim_(r[0]);
      if (!lv || rows[lv]) return;
      rows[lv] = { J: r[CFG.COL_OPENING - 1], name: trim_(r[1]), d: r.slice(CFG.COL_FIRST_DATE - 1) };
    });
  }
  return { dates: dates, rows: rows };
}

/** 正式版 days 涵蓋欄位的公式（FORMULA）：{ c0: 起始欄 index（0 起）, rows: 以列 index（0 起）對應的二維陣列 } */
function readOfficialFormulas_(days) {
  var js = days.map(function (x) { return x.j; });
  var c0 = Math.min.apply(null, js), c1 = Math.max.apply(null, js);
  var res = Sheets.Spreadsheets.Values.get(CFG.OFFICIAL_ID,
    "'" + CFG.OFFICIAL_SHEET.replace(/'/g, "''") + "'!" + colLetter_(c0 + 1) + '1:' + colLetter_(c1 + 1),
    { valueRenderOption: 'FORMULA', majorDimension: 'ROWS' });
  return { c0: c0, rows: res.values || [] };
}

/** 讀正式版（即時）＋網站每日數量，算出回填計畫 */
function buildWritebackPlan_() {
  var goLive = goLive_();
  if (!goLive) throw new Error('「設定」表沒有上線日');
  var target = addDays_(todayStr_(), -1);
  if (target < goLive) throw new Error('昨天（' + target + '）在上線日 ' + goLive + ' 之前，沒有可回填的日期');
  var off = readOfficial_();
  var range = officialDateRange_(off.values, goLive, target);
  if (!range.hasTarget) throw new Error('正式版沒有 ' + target + ' 的日期欄');
  var plan = computeWriteback_(off.values, readOfficialFormulas_(range.days), readWebDaily_(), managedLevels_(), goLive, target, writebackExcludes_());
  if (plan.error) throw new Error(plan.error);
  return plan;
}

function writePreviewSheet_(plan, by) {
  var ss = ss_();
  var sh = ss.getSheetByName(WB.PREVIEW) || ss.insertSheet(WB.PREVIEW);
  sh.clearContents();
  var head = [['回填正式版預覽', '', '', '', '', '', '', '', '', ''],
    ['日期範圍', plan.goLive + ' ～ ' + plan.target, '累計範圍', '期初＋至 ' + plan.target, '產生', Utilities.formatDate(new Date(), CFG.TZ, 'yyyy-MM-dd HH:mm'), '產生者', by, '', ''],
    ['層級', '項目', '正式版列', '網站累計', '正式版累計', '補量', '原值', '寫入後', '狀態', '施工日期']];
  var body = plan.items.map(function (x) { return [x.lv, x.name, x.row, x.web, x.off, x.add, x.old, x.val, '待寫入', x.date]; })
    .concat(plan.skipped.map(function (x) { return [x.lv, x.name, x.row || '', x.web, x.off == null ? '' : x.off, x.add == null ? '' : x.add, '', '', '略過：' + x.why, x.date || '']; }));
  var all = head.concat(body.length ? body : [['（沒有需要回填的層級）', '', '', '', '', '', '', '', '', '']]);
  sh.getRange(1, 1, all.length, 10).setValues(protectRows_(all));
  sh.setFrozenRows(3);
  return sh;
}

/** 計畫只留寫入前比對需要的欄位（快取單筆上限 100 KB） */
function slimPlan_(plan) {
  return { target: plan.target, items: plan.items.map(function (x) { return { lv: x.lv, date: x.date, col: x.col, row: x.row, old: x.old, add: x.add }; }) };
}

/** 選單：產生預覽 */
function menuWritebackPreview() {
  var by = '';
  try { by = Session.getActiveUser().getEmail(); } catch (e) { /* 取不到就空白 */ }
  var plan = buildWritebackPlan_();
  CacheService.getUserCache().put(WB.CACHE_KEY, JSON.stringify(slimPlan_(plan)), WB.TTL);
  var sh = writePreviewSheet_(plan, by);
  try { ss_().setActiveSheet(sh); } catch (e) { /* 沒有 UI */ }
  alert_('回填預覽（' + plan.goLive + ' ～ ' + plan.target + '）：\n待寫入 ' + plan.items.length + ' 格，略過 ' + plan.skipped.length + ' 項。\n' +
    '請看「' + WB.PREVIEW + '」分頁，確認後在選單按「回填正式版：依預覽寫入」（30 分鐘內有效）。');
  return plan;
}

/** 對話框文字：要寫的格子與略過原因統計 */
function writebackSummary_(plan) {
  var lines = plan.items.slice(0, WB.MAX_LINES).map(function (x) {
    return x.date.slice(5) + ' ' + x.lv + ' ' + String(x.name).slice(0, 14) + '：' + (x.old === '' ? '空白' : x.old) + ' ＋' + x.add + ' → ' + x.val;
  });
  if (plan.items.length > WB.MAX_LINES) lines.push('…其餘 ' + (plan.items.length - WB.MAX_LINES) + ' 格見「' + WB.PREVIEW + '」分頁');
  var why = {};
  plan.skipped.forEach(function (x) { why[x.why] = (why[x.why] || 0) + 1; });
  var sk = Object.keys(why).map(function (k) { return k + ' ' + why[k] + ' 個'; });
  return '施工日期 ' + plan.goLive + ' ～ ' + plan.target + '（正式版「' + CFG.OFFICIAL_SHEET + '」）\n' +
    '待寫入 ' + plan.items.length + ' 格：\n' + lines.join('\n') +
    (sk.length ? '\n\n略過：' + sk.join('；') + '（明細見「' + WB.PREVIEW + '」分頁）' : '');
}

/** 選單：依施工日期回填正式版（一步完成：列出清單 → 確定才寫入） */
function menuWritebackOneStep() {
  var by = '';
  try { by = Session.getActiveUser().getEmail(); } catch (e) { /* 取不到就空白 */ }
  var plan = buildWritebackPlan_();
  writePreviewSheet_(plan, by);
  var ui = ui_();
  if (!plan.items.length) return alert_('沒有需要回填的格子（算到 ' + plan.target + '）。' + (plan.skipped.length ? '\n略過 ' + plan.skipped.length + ' 項，明細見「' + WB.PREVIEW + '」分頁。' : ''));
  if (!ui) { console.log('沒有 UI，不寫入：\n' + writebackSummary_(plan)); return { written: [], changed: [], noUi: true }; }
  if (ui.alert('依施工日期回填正式版', writebackSummary_(plan) + '\n\n按「確定」寫入正式版。', ui.ButtonSet.OK_CANCEL) !== ui.Button.OK) {
    toast_('已取消，正式版沒有寫入。');
    return { written: [], changed: [], cancelled: true };
  }
  var r = applyWriteback_(slimPlan_(plan));
  alert_('已寫入正式版 ' + r.written.length + ' 格，記在「' + WB.LOG + '」。' +
    (r.changed.length ? '\n寫入前有人改過、未寫入：' + r.changed.join('、') + '\n請再按一次「依施工日期回填正式版」。' : '') +
    '\n本表主表與「網站每日數量」H、I 欄要等下次同步（每天 02:00，或選單「從正式版同步主表」）才會更新。');
  return r;
}

/** 選單：依預覽寫入正式版 */
function menuWritebackApply() {
  var raw = CacheService.getUserCache().get(WB.CACHE_KEY);
  if (!raw) return alert_('沒有有效的預覽（超過 30 分鐘或尚未產生），請先按「回填正式版：只產生預覽」，或直接按「依施工日期回填正式版」。');
  var saved = JSON.parse(raw);
  var ui = ui_();
  if (ui && ui.alert('回填正式版', '將寫入正式版「' + CFG.OFFICIAL_SHEET + '」共 ' + saved.items.length +
    ' 格（只寫和預覽相同的格子）。\n要繼續嗎？', ui.ButtonSet.OK_CANCEL) !== ui.Button.OK) return;
  var r = applyWriteback_(saved);
  alert_('已寫入正式版 ' + r.written.length + ' 格。' +
    (r.changed.length ? '\n預覽後有變動、未寫入：' + r.changed.join('、') + '\n請重新產生預覽。' : '') +
    '\n本表主表與「網站每日數量」H、I 欄要等下次同步（每天 02:00，或選單「從正式版同步主表」）才會更新。');
}

/** 每日自動回填（nightlyJob 呼叫）：不經對話框，算完直接寫入；預覽分頁留下當次計畫與略過原因 */
function nightlyWriteback_() {
  var by = '';
  try { by = Session.getActiveUser().getEmail(); } catch (e) { /* 取不到就空白 */ }
  by = '每日自動' + (by ? '（' + by + '）' : '');
  var plan = buildWritebackPlan_();
  writePreviewSheet_(plan, by);
  var r = plan.items.length ? applyWriteback_(slimPlan_(plan), by) : { written: [], changed: [] };
  console.log('每日回填正式版：寫入 ' + r.written.length + ' 格，寫入前有變動未寫 ' + r.changed.length + ' 格，略過 ' + plan.skipped.length + ' 項');
  return r;
}

/** 重新讀正式版再算一次，只寫和預覽相同的格子；回傳 { written:[], changed:[] }。by＝執行者（不給就用目前帳號） */
function applyWriteback_(saved, by) {
  var lock = LockService.getScriptLock();
  lock.waitLock(120000);
  try {
    var fresh = buildWritebackPlan_();
    if (fresh.target !== saved.target) throw new Error('日期已改變（預覽算到 ' + saved.target + '），請重新產生預覽');
    var byKey = {};
    fresh.items.forEach(function (x) { byKey[x.lv + '|' + x.col] = x; });
    var same = function (a, b) { return a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < WB.EPS); };
    var data = [], written = [], changed = [];
    var sheetRef = "'" + CFG.OFFICIAL_SHEET.replace(/'/g, "''") + "'!";
    saved.items.forEach(function (p) {
      var f = byKey[p.lv + '|' + p.col];
      if (!f || f.date !== p.date || f.row !== p.row || !same(f.old, p.old) || !same(f.add, p.add)) { changed.push(p.lv + ' ' + p.date.slice(5)); return; }
      data.push({ range: sheetRef + colLetter_(f.col) + f.row, values: [[f.val]] });
      written.push(f);
    });
    if (data.length) {
      Sheets.Spreadsheets.Values.batchUpdate({ valueInputOption: 'RAW', data: data }, CFG.OFFICIAL_ID);
      logWriteback_(written, by);
    }
    CacheService.getUserCache().remove(WB.CACHE_KEY);
    var prev = ss_().getSheetByName(WB.PREVIEW);
    if (prev) prev.getRange(1, 1).setValue('回填正式版預覽（已寫入 ' + Utilities.formatDate(new Date(), CFG.TZ, 'yyyy-MM-dd HH:mm') + '，請勿再依此預覽寫入）');
    return { written: written, changed: changed };
  } finally { lock.releaseLock(); }
}

function logWriteback_(written, by) {
  var ss = ss_();
  var sh = ss.getSheetByName(WB.LOG);
  if (!sh) {
    sh = ss.insertSheet(WB.LOG);
    sh.getRange(1, 1, 1, 10).setValues([['時間', '執行者', '目標日期', '層級', '項目', '正式版列', '原值', '補差額', '寫入值', '網站累計']]);
    sh.setFrozenRows(1);
  }
  if (!by) { try { by = Session.getActiveUser().getEmail(); } catch (e) { by = ''; } }
  var now = new Date();
  var rows = written.map(function (x) { return [now, by, x.date, x.lv, x.name, x.row, x.old, x.add, x.val, x.web]; });
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, 10).setValues(protectRows_(rows));
}
