/**
 * 工項進度登記 API － 設定與共用工具
 *
 * 綁定試算表「工項進度登記」。
 * 正式版「高軟每日施工內容(正式版)」：只有「回填正式版」（Writeback.gs，每天 02:00 自動或選單手動）會寫入，
 * 而且只寫網站管理層級、上線日～昨天的差額（依施工日期）；同步、網頁 API 都只讀正式版。
 */

var CFG = {
  // 正式版（同步只讀；回填見 Writeback.gs）
  OFFICIAL_ID: '1oO2lMHtFcavM2qS63l1Cpny-SLgWkavh87AVmFcGJQI',
  OFFICIAL_SHEET: '施工-實際進度 (修訂2版)',

  // 本試算表的工作表名稱
  SH: {
    MAIN: '施工-實際進度',   // 正式版鏡像（只從正式版同步）
    DAILY: '網站每日數量',   // 列與主表對齊；J 期初、K 起逐日
    LAYER: '分層進度',
    LOC: '位置',
    CUR: '目前進度',
    LOG: '進度紀錄',
    MAT: '進料',
    PEOPLE: '人員',
    SET: '設定'
  },

  TZ: 'Asia/Taipei',
  HEADER_ROWS: 3,        // 主表與網站每日數量：天氣 2 列＋表頭 1 列
  COL_USED: 7,           // 主表 G 使用數量
  COL_OPENING: 10,       // 網站每日數量 J 期初（主表 J 是「已使用」）
  COL_FIRST_DATE: 11,    // K 起為日期欄
  LOC_TTL: 21600,        // 「位置」快取 6 小時（CacheService 上限）
  BOOT_TTL: 21600,       // 登入彙總（目前進度、每日數量、進料）快取保險期限 6 小時（CacheService 上限）；寫入、onEdit、刪列時另會立即換世代
  SET_TTL: 600,          // 「設定」表快取 10 分鐘（編輯「設定」表時 onEdit 立即清除）
  ACL_TTL: 600,          // 編輯者／共用名單快取 10 分鐘
  PEOPLE_TTL: 30,        // 人員表快取 30 秒（編輯人員表時 onEdit 也會立即清掉）
  PENDING_FULL_TTL: 600, // 待核准名額已滿時，同一帳號 10 分鐘內直接回覆、不再搶鎖
  // 正式版／主表第 HEADER_ROWS 列的表頭：同步與讀「正式版使用數量」前檢查，欄位一變動就停止（避免把複價當成使用數量）
  OFFICIAL_HEADERS: { 1: '層級', 2: '項目', 3: '單位', 4: '單價', 5: '數量', 6: '複價', 7: '使用數量' },
  OPENING_BY: '系統（期初推估）',
  // 每日同步後：正式版使用數量 ≥ 圖面合計 × AUTO_MAT_RATIO → 視為進料完成，自動補進料到圖面合計（只補不減）
  AUTO_MAT_RATIO: 0.5,
  AUTO_MAT_BY: '系統（正式版≥50%）',
  OPENING_LEVEL: '期初',
  MANAGED_BG: '#ddebf7', // 主表中網站管理層級的 A～C 淺藍
  // 完成量＝圖面合計 × MAT_WEIGHT × 進料比例 ＋ Σ(位置圖面數量 × (1−MAT_WEIGHT) × 施作完成%)
  // 進料比例＝min(進料累計 ÷ 圖面合計, 1)；網站上填的完成% 只代表「施作」那一半（2026-11-19 使用者決定進料以 50% 計）
  MAT_WEIGHT: 0.5,
  // 期初時進料一律視為已全部到貨的工項／層級（使用者 2026-11-19：磁磚及 A梯、B梯欄杆進料已完成）
  OPENING_MAT_FULL_CATS: ['貼面磚'],
  OPENING_MAT_FULL_LVS: ['I.甲.壹.八.1', 'I.甲.壹.八.2', 'I.甲.壹.八.6', 'I.甲.壹.八.7']
};

// 「位置」欄（1 起算）
var LOC_COL = { LV: 1, NAME: 2, UNIT: 3, CAT: 4, CODE: 5, FL: 6, RID: 7, NM: 8, KIND: 9, QTY: 10, ID: 11, ROOM: 12, VER: 13, STATE: 14 };
// 「目前進度」欄
var CUR_COL = { LV: 1, NAME: 2, UNIT: 3, FL: 4, RID: 5, ID: 6, PCT: 7, FRAME: 8, LEAF: 9, QTY: 10, DATE: 11, BY: 12, TS: 13 };
// 「進度紀錄」欄
var LOG_COL = { LV: 1, NAME: 2, UNIT: 3, FL: 4, RID: 5, ID: 6, DETAIL: 7, PCT: 8, OLD: 9, QTY: 10, DATE: 11, LEVEL: 12, BY: 13, TS: 14, UUID: 15, REASON: 16, NOTE: 17 };
var LOG_WIDTH = 17;
// 「進料」欄
var MAT_COL = { LV: 1, NAME: 2, UNIT: 3, DATE: 4, QTY: 5, BY: 6, TS: 7, UUID: 8, NOTE: 9 };
var MAT_WIDTH = 9;

// 門窗逐樘的兩個施作細項與權重（依「項目」文字判斷類別）
var TAG_STEPS = {
  '門': [['門框', 0.6], ['門扇及五金', 0.4]],
  '窗': [['窗框', 0.6], ['玻璃／百葉及五金', 0.4]],
  '捲門': [['導軌及捲軸箱', 0.6], ['門片及電動機', 0.4]]
};
function tagStepsFor_(itemName) {
  var s = String(itemName || '');
  if (s.indexOf('捲門') >= 0) return TAG_STEPS['捲門'];
  if (s.indexOf('鋁') >= 0) return TAG_STEPS['窗'];   // 鋁窗、鋁百葉窗、鋁門窗、鋁玻璃門
  return TAG_STEPS['門'];
}

// ---------- 共用工具 ----------
/**
 * 本試算表。2026-12-09 起權限範圍改為 spreadsheets（可寫其他試算表），以便「回填正式版」寫入正式版；
 * 除 Writeback.gs 外，程式只用 Sheets API 的讀取方法存取正式版。
 */
function ss_() {
  return SpreadsheetApp.getActiveSpreadsheet();
}
function sheet_(name) {
  var sh = ss_().getSheetByName(name);
  if (!sh) throw apiError_('config', '找不到工作表「' + name + '」');
  return sh;
}
function apiError_(code, message) {
  var e = new Error(message);
  e.code = code;
  return e;
}
function trim_(v) { return String(v == null ? '' : v).replace(/^\s+|\s+$/g, ''); }
/** 公式開頭字元：半形 = + - @ 與全形 ＝＋－＠（全形也擋，避免試算表把它當公式） */
var FORMULA_START = /^[=+\-@＝＋－＠]/;
/** 使用者輸入的文字：限制長度，開頭是公式字元時加 ' 讓試算表當文字（防公式注入） */
function safeText_(v, max) {
  var s = trim_(v).replace(/[\u0000-\u001f]/g, ' ').slice(0, max || 200);
  return FORMULA_START.test(s) ? "'" + s : s;
}
/**
 * 寫入試算表前的保護：開頭是 = + - @（含全形 ＝＋－＠）的字串前面加 '，讓試算表一律當文字。
 * 試算表讀回時會吃掉這個 '，所以「讀出再寫回」的地方都要再套一次（否則文字會變成公式）。
 * 已經以 ' 開頭的字串不再加。
 */
function protect_(v) { return typeof v === 'string' && FORMULA_START.test(v) ? "'" + v : v; }
/** 前端產生的 UUID（crypto.randomUUID）：8-4-4-4-12 十六進位，轉小寫；格式不符回傳 ''（避免寫進試算表被轉成數字或日期，去重失效） */
function uuidOf_(v) {
  var s = trim_(v).toLowerCase();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s) ? s : '';
}
function protectRows_(rows) { return rows.map(function (r) { return r.map(protect_); }); }
/** 表頭（第 HEADER_ROWS 列的值陣列）是否符合 CFG.OFFICIAL_HEADERS，且日期欄起是日期；不符回傳說明文字 */
function officialHeaderProblem_(row) {
  var bad = [];
  Object.keys(CFG.OFFICIAL_HEADERS).forEach(function (c) {
    var v = trim_(row[Number(c) - 1]);
    if (v !== CFG.OFFICIAL_HEADERS[c]) bad.push(colLetter_(Number(c)) + ' 欄是「' + v + '」（應為「' + CFG.OFFICIAL_HEADERS[c] + '」）');
  });
  if (!dateStr_(row[CFG.COL_FIRST_DATE - 1])) bad.push(colLetter_(CFG.COL_FIRST_DATE) + ' 欄不是日期');
  return bad.join('；');
}
function num_(v) { var n = Number(v); return isFinite(n) ? n : 0; }
function round_(x, d) { var k = Math.pow(10, d); return Math.round((x + (x >= 0 ? 1e-12 : -1e-12)) * k) / k; }
/** 試算表的完成% 欄是百分比格式：存 0～1 的小數；程式內部與 API 一律用 0～100 */
function toFrac_(p) { return p === '' || p == null ? '' : round_(Number(p) / 100, 6); }
function fromFrac_(v) { return v === '' || v == null ? '' : round_(num_(v) * 100, 4); }
function clampPct_(v) { var n = Number(v); if (!isFinite(n)) n = 0; return round_(Math.max(0, Math.min(100, n)), 2); }

/** 日期值（Date 或文字）→ 'yyyy-MM-dd'；空白回 '' */
function dateStr_(v) {
  if (v === '' || v == null) return '';
  if (Object.prototype.toString.call(v) === '[object Date]') {
    if (isNaN(v.getTime())) return '';
    return Utilities.formatDate(v, CFG.TZ, 'yyyy-MM-dd');
  }
  if (typeof v === 'number') { // 試算表序號
    var d = new Date(Math.round((v - 25569) * 86400000));
    return Utilities.formatDate(d, 'UTC', 'yyyy-MM-dd');
  }
  var m = String(v).trim().match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})$/);
  if (!m) return '';
  var t = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (t.getUTCFullYear() !== +m[1] || t.getUTCMonth() !== +m[2] - 1 || t.getUTCDate() !== +m[3]) return ''; // 例如 2026-02-31
  return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
}
function todayStr_() { return Utilities.formatDate(new Date(), CFG.TZ, 'yyyy-MM-dd'); }
function addDays_(ds, n) {
  var p = ds.split('-');
  var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] + n));
  return Utilities.formatDate(d, 'UTC', 'yyyy-MM-dd');
}
/** 欄號 → 字母 */
function colLetter_(n) {
  var s = '';
  while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}
function lastDataRow_(sh) { return Math.max(sh.getLastRow(), 1); }

// ---------- 「設定」表 ----------
var SETTINGS_MEMO_ = null;   // 同一次執行（一個請求）只讀一次「設定」表
/**
 * 「設定」表 { 項目: 值 }：同一請求記在 SETTINGS_MEMO_，跨請求快取 SET_TTL 秒（編輯「設定」表時 onEdit 清除）。
 * 快取存 JSON，日期值先轉成 'yyyy-MM-dd' 文字（dateStr_ 讀得懂），否則會變成 ISO 時間字串。
 */
function settings_() {
  if (SETTINGS_MEMO_) return SETTINGS_MEMO_;
  // 世代鍵：先取世代再讀表；讀表途中「設定」被編輯（onEdit 刪掉世代）時，舊值存在舊世代的鍵，不會被讀到
  var c = null, key = '';
  try {
    c = CacheService.getScriptCache();
    var g = c.get('gen_settings');
    if (!g) { g = Utilities.getUuid(); c.put('gen_settings', g, 21600); }
    key = 'settings_' + g;
    var hit = c.get(key); if (hit) return (SETTINGS_MEMO_ = JSON.parse(hit));
  } catch (e) { c = null; }
  var sh = sheet_(CFG.SH.SET);
  var v = sh.getRange(1, 1, Math.max(sh.getLastRow(), 1), 2).getValues();
  var out = {};
  for (var i = 1; i < v.length; i++) {
    var k = trim_(v[i][0]);
    if (!k) continue;
    var x = v[i][1];
    out[k] = Object.prototype.toString.call(x) === '[object Date]' ? dateStr_(x) : x;
  }
  SETTINGS_MEMO_ = out;
  try { if (c && key) c.put(key, JSON.stringify(out), CFG.SET_TTL); } catch (e) { /* 快取失敗不影響功能 */ }
  return out;
}
function getSetting_(key) { var s = settings_(); return s[key] == null ? '' : s[key]; }
function goLive_() { return dateStr_(getSetting_('上線日')); }
