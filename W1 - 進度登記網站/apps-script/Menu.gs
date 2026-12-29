/**
 * 試算表選單與定時觸發
 */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('進度登記')
    .addItem('全部重算（網站每日數量）', 'menuRecalcAll')
    .addItem('從正式版同步主表', 'menuSync')
    .addItem('設定期初', 'menuSetOpening')
    .addItem('從進度紀錄重建目前進度', 'menuRebuildCurrent')
    .addSeparator()
    .addItem('依施工日期回填正式版', 'menuWritebackOneStep')
    .addItem('回填正式版：只產生預覽', 'menuWritebackPreview')
    .addItem('回填正式版：依預覽寫入', 'menuWritebackApply')
    .addSeparator()
    .addItem('安裝每日同步觸發（每天 02:00）', 'installTriggers')
    .addItem('移除每日同步觸發', 'removeTriggers')
    .addItem('清除權限快取', 'clearAclCache')
    .addItem('清除位置快取（改了「位置」後）', 'menuClearLocCache')
    .addItem('清除登入快取（刪列、還原版本後）', 'menuClearBootCache')
    .addToUi();
}

/**
 * 簡單觸發：在試算表編輯「人員」或「設定」表時清除權限與設定快取，核准（勾選）立即生效；編輯「位置」時清除位置快取；
 * 編輯「目前進度」「進料」「網站每日數量」「施工-實際進度」「分層進度」時，登入快取的對應彙總換世代。
 * 只在試算表介面手動編輯時觸發；用 API 或程式改寫不會觸發（權限最慢 PEOPLE_TTL 秒、登入彙總最慢 BOOT_TTL 秒生效）。
 */
function onEdit(e) {
  try {
    var name = e && e.range ? e.range.getSheet().getName() : '';
    if (name === CFG.SH.LOC) { clearLocCache_(); console.log('「位置」已編輯，清除位置快取'); return; }
    var part = name === CFG.SH.CUR ? 'cur' : name === CFG.SH.MAT ? 'mats'
      : (name === CFG.SH.DAILY || name === CFG.SH.MAIN || name === CFG.SH.LAYER) ? 'daily' : '';
    if (part) { bumpBoot_([part]); console.log('「' + name + '」已編輯，登入快取（' + part + '）換世代'); return; }
    if (name !== CFG.SH.PEOPLE && name !== CFG.SH.SET) return;
    clearAclCache_();
    console.log('「' + name + '」已編輯，清除權限快取');
  } catch (err) { console.error(err); }
}

function menuSync() {
  var ui = ui_();
  if (ui && ui.alert('從正式版同步主表',
    '會以正式版「' + CFG.OFFICIAL_SHEET + '」覆蓋本表「' + CFG.SH.MAIN + '」（同步只讀取正式版、不會修改它）。\n約需 1～2 分鐘，要繼續嗎？',
    ui.ButtonSet.OK_CANCEL) !== ui.Button.OK) return;
  var r = syncFromOfficial();
  var a = r.autoMat || { added: [] };
  alert_('同步完成。' + (r.realigned ? '\n正式版的列或日期欄有變動，「網站每日數量」已依層級重排。' : '') +
    (a.skipped ? '\n未自動補進料：' + a.skipped :
      a.added.length ? '\n正式版 ≥ 50% 自動補進料：\n' + a.added.map(function (x) { return x.code + ' 補 ' + x.qty + '（正式版 ' + x.ratio + '%）'; }).join('\n') : '\n沒有需要自動補進料的代號。'));
}

function menuClearLocCache() {
  clearLocCache_();
  toast_('已清除位置快取。');
}

function menuClearBootCache() {
  bumpBoot_();
  toast_('已清除登入快取（目前進度、每日數量、進料），下一個登入的人會重新讀表。');
}

/**
 * 可安裝的「變更」觸發（installTriggers 安裝）：刪除／插入列、還原版本等結構變更不會觸發 onEdit，
 * 一律讓登入快取與位置快取失效。
 */
function onSheetChange(e) {
  try {
    var t = e && e.changeType;
    if (t === 'EDIT' || t === 'FORMAT') return; // 一般編輯由 onEdit 處理
    bumpBoot_();
    clearLocCache_();
    console.log('試算表結構變更（' + t + '），清除登入與位置快取');
  } catch (err) { console.error(err); }
}

/** 每天 02:00 執行 nightlyJob：依施工日期回填正式版 → 從正式版同步（含正式版 ≥ 50% 自動補進料）→ 全部重算 */
function installTriggers() {
  removeTriggers(true);
  ScriptApp.newTrigger('nightlyJob').timeBased().everyDays(1).atHour(2).inTimezone(CFG.TZ).create();
  ScriptApp.newTrigger('onSheetChange').forSpreadsheet(ss_()).onChange().create();
  alert_('已安裝：每天 02:00 依施工日期回填正式版、從正式版同步主表並全部重算；刪列等結構變更時清除快取。');
}

function removeTriggers(silent) {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    var h = t.getHandlerFunction();
    if (h === 'nightlyJob' || h === 'syncFromOfficial' || h === 'onSheetChange') ScriptApp.deleteTrigger(t);
  });
  if (silent !== true) alert_('已移除每日同步觸發。');
}

/**
 * 每日工作：先重算（人工改過紀錄、位置時，不把舊的數字寫進正式版；正式版的負差額不會自動扣回），
 * 再回填正式版，最後同步主表，主表當天就包含剛回填的數量。
 * 重算或回填失敗時照樣同步，最後再丟出錯誤，讓觸發器寄失敗通知。
 */
function nightlyJob() {
  var err = null;
  try {
    recalcAll_();
    nightlyWriteback_();
  } catch (e) { err = e; console.error('每日回填正式版失敗：' + (e && e.message)); }
  syncFromOfficial();
  recalcAll_();
  if (err) throw err;
}

// ---------- UI 小工具（觸發器或編輯器執行時沒有 UI，改寫到記錄） ----------
function ui_() {
  try { return SpreadsheetApp.getUi(); } catch (e) { return null; }
}
function alert_(msg) {
  var ui = ui_();
  if (ui) ui.alert(msg); else console.log(msg);
}
function toast_(msg) {
  try { ss_().toast(msg, '進度登記', 5); } catch (e) { console.log(msg); }
}
