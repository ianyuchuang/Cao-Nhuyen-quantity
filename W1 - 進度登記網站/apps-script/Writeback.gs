/**
 * 回填正式版（手動，只能從試算表選單執行）
 *
 * 使用者 2026-12-09 決定：網站管理的層級，把「網站累計 − 正式版累計」的差額補到正式版「昨天」那一格。
 *   網站累計  ＝「網站每日數量」J 期初 ＋ K 欄起到昨天的逐日數量
 *   正式版累計＝ 正式版 K 欄起到昨天的數值合計（同事手填的格子都不動）
 *   差額 > 0  → 正式版昨天那格 ＝ 原值 ＋ 差額
 *   差額 < 0  → 不寫，列出來由內業處理；|差額| < 0.01 視為一致（避免寫入 0.001 這類捨入誤差）
 *   「設定」表「回填排除層級」列的層級（逗號、頓號、空白或換行分隔）→ 不寫，列出來
 *   昨天那格是公式或文字、層級在正式版找不到或重複 → 不寫，列出來
 *
 * 選單「前日差值回填正式版」（menuWritebackOneStep）：算出計畫、寫預覽分頁、在對話框列出要寫的格子，按「確定」才寫入。
 * 也可分兩步：
 *   1. menuWritebackPreview：讀正式版（即時）算出計畫，寫到「回填正式版預覽」，計畫存快取 30 分鐘；
 *   2. menuWritebackApply：重新讀正式版再算一次，只寫「和預覽完全相同」的格子（期間被別人改過的略過並列出），
 *      寫入記到「回填紀錄」。
 * 寫入用 Sheets API（進階服務）只寫那幾格，值用 RAW。網頁 API（Api.gs）沒有任何路徑會呼叫這裡。
 */

var WB = {
  PREVIEW: '回填正式版預覽',
  LOG: '回填紀錄',
  CACHE_KEY: 'wb_plan',
  TTL: 1800,
  MIN_DIFF: 0.01,   // |差額| 小於這個值視為一致
  EPS: 0.0005,      // 寫入前比對預覽用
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
 * 純計算（可測試）：off＝正式版 values（含表頭列），web＝{dates, rows:{層級:{J, d:[...]}}}，levels＝網站管理層級，
 * target＝'yyyy-MM-dd'，exclude＝{ 層級: 1 }（設定排除，不寫）
 */
function computeWriteback_(offValues, offFormulaCol, web, levels, target, exclude) {
  exclude = exclude || {};
  var hdr = offValues[CFG.HEADER_ROWS - 1] || [];
  var tcol = -1, upto = [];               // 正式版：K 起到 target 的欄（0 起算）
  for (var j = CFG.COL_FIRST_DATE - 1; j < hdr.length; j++) {
    var ds = dateStr_(hdr[j]);
    if (!ds) continue;
    if (ds <= target) upto.push(j);
    if (ds === target) tcol = j;
  }
  if (tcol < 0) return { error: '正式版沒有 ' + target + ' 的日期欄' };
  var webUpto = [];
  web.dates.forEach(function (d, k) { if (d && d <= target) webUpto.push(k); });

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
    webUpto.forEach(function (k) { webCum += num_(w.d[k]); });
    webCum = round_(webCum, 3);
    var base = { lv: lv, name: w.name || '', web: webCum };
    if (dup[lv]) return skipped.push(Object.assign(base, { why: '正式版層級重複' }));
    var r = rowOf[lv];
    if (r == null) return skipped.push(Object.assign(base, { why: '正式版找不到層級' }));
    var row = offValues[r];
    base.name = trim_(row[1]) || base.name;
    var offCum = 0;
    upto.forEach(function (j) { var v = row[j]; if (typeof v === 'number') offCum += v; });
    offCum = round_(offCum, 3);
    var add = round_(webCum - offCum, 3);
    Object.assign(base, { row: r + 1, off: offCum, add: add });
    if (Math.abs(add) < WB.MIN_DIFF) return;
    if (exclude[lv]) return skipped.push(Object.assign(base, { why: '設定排除（' + WB.EXCLUDE_KEY + '）' }));
    if (add < 0) return skipped.push(Object.assign(base, { why: '差額為負（正式版較多）' }));
    var old = row[tcol], f = offFormulaCol ? offFormulaCol[r] : '';
    if (typeof f === 'string' && f.charAt(0) === '=') return skipped.push(Object.assign(base, { why: '目標格是公式' }));
    if (old !== '' && old != null && typeof old !== 'number') return skipped.push(Object.assign(base, { why: '目標格是文字' }));
    var o = old === '' || old == null ? '' : old;
    items.push(Object.assign(base, { old: o, val: round_(num_(o) + add, 3) }));
  });
  return { target: target, col: tcol + 1, items: items, skipped: skipped };
}

/** 正式版表頭中 target 日期的欄號（1 起）；沒有回 0 */
function officialDateCol_(offValues, target) {
  var hdr = offValues[CFG.HEADER_ROWS - 1] || [];
  for (var j = CFG.COL_FIRST_DATE - 1; j < hdr.length; j++) if (dateStr_(hdr[j]) === target) return j + 1;
  return 0;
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

/** 正式版目標欄的公式（FORMULA）：回傳以列 index（0 起）對應的字串陣列 */
function readOfficialFormulaCol_(col) {
  var L = colLetter_(col);
  var res = Sheets.Spreadsheets.Values.get(CFG.OFFICIAL_ID,
    "'" + CFG.OFFICIAL_SHEET.replace(/'/g, "''") + "'!" + L + '1:' + L,
    { valueRenderOption: 'FORMULA', majorDimension: 'COLUMNS' });
  return ((res.values || [])[0]) || [];
}

/** 讀正式版（即時）＋網站每日數量，算出回填計畫 */
function buildWritebackPlan_() {
  var goLive = goLive_();
  if (!goLive) throw new Error('「設定」表沒有上線日');
  var target = addDays_(todayStr_(), -1);
  if (target < goLive) throw new Error('昨天（' + target + '）在上線日 ' + goLive + ' 之前，沒有可回填的日期');
  var off = readOfficial_();
  var col = officialDateCol_(off.values, target);
  if (!col) throw new Error('正式版沒有 ' + target + ' 的日期欄');
  var plan = computeWriteback_(off.values, readOfficialFormulaCol_(col), readWebDaily_(), managedLevels_(), target, writebackExcludes_());
  if (plan.error) throw new Error(plan.error);
  plan.goLive = goLive;
  return plan;
}

function writePreviewSheet_(plan, by) {
  var ss = ss_();
  var sh = ss.getSheetByName(WB.PREVIEW) || ss.insertSheet(WB.PREVIEW);
  sh.clearContents();
  var head = [['回填正式版預覽', '', '', '', '', '', '', '', ''],
    ['目標日期', plan.target, '累計範圍', plan.goLive + ' 前期初＋至 ' + plan.target, '產生', Utilities.formatDate(new Date(), CFG.TZ, 'yyyy-MM-dd HH:mm'), '產生者', by, ''],
    ['層級', '項目', '正式版列', '網站累計', '正式版累計', '差額', '昨天原值', '寫入後', '狀態']];
  var body = plan.items.map(function (x) { return [x.lv, x.name, x.row, x.web, x.off, x.add, x.old, x.val, '待寫入']; })
    .concat(plan.skipped.map(function (x) { return [x.lv, x.name, x.row || '', x.web, x.off == null ? '' : x.off, x.add == null ? '' : x.add, '', '', '略過：' + x.why]; }));
  var all = head.concat(body.length ? body : [['（沒有需要回填的層級）', '', '', '', '', '', '', '', '']]);
  sh.getRange(1, 1, all.length, 9).setValues(protectRows_(all));
  sh.setFrozenRows(3);
  return sh;
}

/** 選單：產生預覽 */
function menuWritebackPreview() {
  var by = '';
  try { by = Session.getActiveUser().getEmail(); } catch (e) { /* 取不到就空白 */ }
  var plan = buildWritebackPlan_();
  CacheService.getUserCache().put(WB.CACHE_KEY, JSON.stringify({ target: plan.target, col: plan.col, items: plan.items }), WB.TTL);
  var sh = writePreviewSheet_(plan, by);
  try { ss_().setActiveSheet(sh); } catch (e) { /* 沒有 UI */ }
  alert_('回填預覽（目標日期 ' + plan.target + '）：\n待寫入 ' + plan.items.length + ' 格，略過 ' + plan.skipped.length + ' 個層級。\n' +
    '請看「' + WB.PREVIEW + '」分頁，確認後在選單按「前日差值回填：依預覽寫入」（30 分鐘內有效）。');
  return plan;
}

/** 對話框文字：要寫的格子與略過原因統計 */
function writebackSummary_(plan) {
  var lines = plan.items.map(function (x) {
    return x.lv + ' ' + String(x.name).slice(0, 14) + '：' + (x.old === '' ? '空白' : x.old) + ' ＋' + x.add + ' → ' + x.val;
  });
  var why = {};
  plan.skipped.forEach(function (x) { why[x.why] = (why[x.why] || 0) + 1; });
  var sk = Object.keys(why).map(function (k) { return k + ' ' + why[k] + ' 個'; });
  return '目標日期 ' + plan.target + '（正式版「' + CFG.OFFICIAL_SHEET + '」' + colLetter_(plan.col) + ' 欄）\n' +
    '待寫入 ' + plan.items.length + ' 格：\n' + lines.join('\n') +
    (sk.length ? '\n\n略過：' + sk.join('；') + '（明細見「' + WB.PREVIEW + '」分頁）' : '');
}

/** 選單：前日差值回填正式版（一步完成：列出清單 → 確定才寫入） */
function menuWritebackOneStep() {
  var by = '';
  try { by = Session.getActiveUser().getEmail(); } catch (e) { /* 取不到就空白 */ }
  var plan = buildWritebackPlan_();
  writePreviewSheet_(plan, by);
  var ui = ui_();
  if (!plan.items.length) return alert_('沒有需要回填的格子（目標日期 ' + plan.target + '）。' + (plan.skipped.length ? '\n略過 ' + plan.skipped.length + ' 個層級，明細見「' + WB.PREVIEW + '」分頁。' : ''));
  if (!ui) { console.log('沒有 UI，不寫入：\n' + writebackSummary_(plan)); return { written: [], changed: [], noUi: true }; }
  if (ui.alert('前日差值回填正式版', writebackSummary_(plan) + '\n\n按「確定」寫入正式版。', ui.ButtonSet.OK_CANCEL) !== ui.Button.OK) {
    toast_('已取消，正式版沒有寫入。');
    return { written: [], changed: [], cancelled: true };
  }
  var r = applyWriteback_({ target: plan.target, col: plan.col, items: plan.items });
  alert_('已寫入正式版 ' + r.written.length + ' 格（' + plan.target + '），記在「' + WB.LOG + '」。' +
    (r.changed.length ? '\n寫入前有人改過、未寫入：' + r.changed.join('、') + '\n請再按一次「前日差值回填正式版」。' : '') +
    '\n本表主表與「網站每日數量」H、I 欄要等下次同步（每天 02:00，或選單「從正式版同步主表」）才會更新。');
  return r;
}

/** 選單：依預覽寫入正式版 */
function menuWritebackApply() {
  var raw = CacheService.getUserCache().get(WB.CACHE_KEY);
  if (!raw) return alert_('沒有有效的預覽（超過 30 分鐘或尚未產生），請先按「前日差值回填：只產生預覽」，或直接按「前日差值回填正式版」。');
  var saved = JSON.parse(raw);
  var ui = ui_();
  if (ui && ui.alert('回填正式版', '將寫入正式版「' + CFG.OFFICIAL_SHEET + '」' + saved.target + ' 這一欄共 ' + saved.items.length +
    ' 格（只寫和預覽相同的格子）。\n要繼續嗎？', ui.ButtonSet.OK_CANCEL) !== ui.Button.OK) return;
  var r = applyWriteback_(saved);
  alert_('已寫入正式版 ' + r.written.length + ' 格（' + saved.target + '）。' +
    (r.changed.length ? '\n預覽後有變動、未寫入：' + r.changed.join('、') + '\n請重新產生預覽。' : '') +
    '\n本表主表與「網站每日數量」H、I 欄要等下次同步（每天 02:00，或選單「從正式版同步主表」）才會更新。');
}

/** 重新讀正式版再算一次，只寫和預覽相同的格子；回傳 { written:[], changed:[] } */
function applyWriteback_(saved) {
  var lock = LockService.getScriptLock();
  lock.waitLock(120000);
  try {
    var fresh = buildWritebackPlan_();
    if (fresh.target !== saved.target || fresh.col !== saved.col) throw new Error('目標日期或欄位已改變（預覽 ' + saved.target + '），請重新產生預覽');
    var byLv = {};
    fresh.items.forEach(function (x) { byLv[x.lv] = x; });
    var same = function (a, b) { return a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < WB.EPS); };
    var data = [], written = [], changed = [];
    var L = colLetter_(saved.col), sheetRef = "'" + CFG.OFFICIAL_SHEET.replace(/'/g, "''") + "'!";
    saved.items.forEach(function (p) {
      var f = byLv[p.lv];
      if (!f || f.row !== p.row || !same(f.old, p.old) || !same(f.add, p.add)) { changed.push(p.lv); return; }
      data.push({ range: sheetRef + L + f.row, values: [[f.val]] });
      written.push(f);
    });
    if (data.length) {
      Sheets.Spreadsheets.Values.batchUpdate({ valueInputOption: 'RAW', data: data }, CFG.OFFICIAL_ID);
      logWriteback_(saved.target, written);
    }
    CacheService.getUserCache().remove(WB.CACHE_KEY);
    var prev = ss_().getSheetByName(WB.PREVIEW);
    if (prev) prev.getRange(1, 1).setValue('回填正式版預覽（已寫入 ' + Utilities.formatDate(new Date(), CFG.TZ, 'yyyy-MM-dd HH:mm') + '，請勿再依此預覽寫入）');
    return { written: written, changed: changed };
  } finally { lock.releaseLock(); }
}

function logWriteback_(target, written) {
  var ss = ss_();
  var sh = ss.getSheetByName(WB.LOG);
  if (!sh) {
    sh = ss.insertSheet(WB.LOG);
    sh.getRange(1, 1, 1, 10).setValues([['時間', '執行者', '目標日期', '層級', '項目', '正式版列', '原值', '補差額', '寫入值', '網站累計']]);
    sh.setFrozenRows(1);
  }
  var by = '';
  try { by = Session.getActiveUser().getEmail(); } catch (e) { /* 取不到就空白 */ }
  var now = new Date();
  var rows = written.map(function (x) { return [now, by, target, x.lv, x.name, x.row, x.old, x.add, x.val, x.web]; });
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, 10).setValues(protectRows_(rows));
}
