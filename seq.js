/**
 * 房間施工順序（房間總覽分頁與測試共用）
 * 依裝修表（finish.js）把每間房分成 地坪、牆面、天花，各部位由底層到面層排順序；鋁窗、防火門各一列，每個型號一格，不分先後；
 * 部位之間不排先後。同一步有多個代號（例：W5＋W6）視為同時施作，全部 100% 才算該步完成。
 * 地坪：隔音墊 G → 砂漿 F12 → 防水 M → 面材；牆面：輕隔間 → 防水 M → 面材 → 踢腳；天花：平頂油漆 → 補強構架 → 天花板。
 * 鋁窗＝鋁窗 W、鋁門窗 DW、百葉窗；防火門＝品名有防火時效（60A、60B、1 小時）的鋼板門與防火捲門。
 * 沒有防火時效的鋼板門（D10、D21 等）、蜂巢推門、複壁檢修門 DA 不列。
 */
var SEQ_PARTS = ['地坪', '牆面', '天花', '鋁窗', '防火門'];
var SEQ_FLAT = { '鋁窗': 1, '防火門': 1 }; // 沒有施工順序的部位

/** 網站沒有登記項目的代號 → 名稱（裝修表 A1-51「02 室內裝修材料編號」）。F17 材料編號表沒有列，只顯示代號。 */
var SEQ_NAMES = {
  W21: '黑鏡', W22: '美耐板', W23: '木紋塗裝板', B3: '不銹鋼踢腳', M2: '防水',
  C1: '同雨遮材料', C4: '平頂油漆', C6: '明架矽酸鈣板天花', C11: '金屬鋁包版', C16: '暗架窗簾盒'
};
function seqName(code) { return SEQ_NAMES[code] ? code + ' ' + SEQ_NAMES[code] : code; }

/** 位置標示的房號 → 裝修表房號（多間合併、分區、從別間面向本間的牆） */
var SEQ_ALIAS = {
  '1F|121+121b+121c': ['121', '121b', '121c'],
  '1F|121面117': ['121'], '1F|121面118': ['121'], '1F|121面122': ['121'],
  '2F|225(東區)': ['225'], '2F|225(西區)': ['225'],
  '4F|423+423a': ['423', '423a'],
  '5F|511+512+513': ['511', '512'], '7F|711+712+713': ['711', '712'], '8F|811+812+813': ['811', '812'],
  '7F|717/718': ['717/718'], '7F|717': ['717/718'], '7F|718': ['717/718'],
  '屋突層|R1F女兒牆': ['RT01'], '屋突層|PRF女兒牆': ['RT02']
};

/**
 * 位置的房號 → 房號陣列；不屬於個別房間（立面、欄杆、閘門、室外平台、比例分配）回 []。
 * 輕隔間一筆可能跨多間：「103~105」「317,317a~317d」「R101~R106」，或逗號遺失的「301306307」。
 * known(rid)：裝修表或其他位置有沒有這個房號（連號展開時略過不存在的房號）。
 */
function seqRooms(fl, rid, known) {
  rid = String(rid).trim();
  var a = SEQ_ALIAS[fl + '|' + rid];
  if (a) return a;
  if (fl === '代號層') return [];
  if (/前室$/.test(rid) || rid === 'B1xx' || rid === '219vB') return [rid]; // 圖上沒有房號的空間，自成一間
  var out = [], add = function (r) { r = (SEQ_ALIAS[fl + '|' + r] || [r])[0]; if (out.indexOf(r) < 0) out.push(r); };
  var one = /^(RT|[BR])?\d{2,4}[a-z]?$/, w = /^\d+F$/.test(fl) && parseInt(fl, 10) >= 10 ? 4 : 3; // 10F、11F 房號四碼
  var ok = rid.split(',').every(function (p) {
    p = p.trim();
    if (/^\d+$/.test(p) && p.length > w && p.length % w === 0) { for (var i = 0; i < p.length; i += w) add(p.substr(i, w)); return true; }
    if (one.test(p)) { add(p); return true; }
    var m = /^([BR]?)(\d+)([a-z]?)~([BR]?)(\d+)([a-z]?)$/.exec(p);
    if (!m || m[1] !== m[4]) return false;
    var r;
    if (m[2] === m[5] && m[3] && m[6]) { for (var c = m[3].charCodeAt(0); c <= m[6].charCodeAt(0); c++) add(m[2] + String.fromCharCode(c)); return true; }
    for (var n = +m[2]; n <= +m[5]; n++) { r = m[1] + n; if (known(r)) add(r); }
    return true;
  });
  return ok ? out : [];
}

/** 工項、代號 → [[部位, 步驟序, 顯示代號, 名稱]…]；wallM＝裝修表牆面有列防水；full＝工項全名（分辨防火時效） */
function seqSteps(cat, code, wallM, full) {
  cat = String(cat).replace(/（示範）$/, '');
  var F = '地坪', W = '牆面', C = '天花';
  if (cat === '隔音墊') return [[F, 1, code, '隔音墊']];
  if (cat === '泥作') return [[F, 2, code, code === 'F12' ? '砂漿粉光' : '']];
  if (cat === '防水') {
    if (code === '車道牆面') return [[W, 2, code, '防水']];
    var s = [[F, 3, code, /泛水$/.test(code) ? '' : '防水']];
    if (wallM && /^M\d$/.test(code)) s.push([W, 2, code, '防水']);
    return s;
  }
  if (cat === '輕隔間') return [[W, 1, code, '輕隔間']];
  if (cat === '貼面磚') return [/^W/.test(code) ? [W, 3, code, '貼面磚'] : [F, 4, code, /^F/.test(code) ? '貼面磚' : '']];
  if (/^地坪/.test(cat)) return [[F, 4, code, 'EPOXY地坪']];
  if (cat === '塑木地板') return [[F, 4, 'F22', '塑木地板']];
  if (cat === '高架地板') return [[F, 4, code, '高架地板']];
  if (cat === '天然石材（地坪）') return [[F, 4, code, '石材']];
  if (cat === '天然石材（立面）') return [[W, 3, code, '石材']];
  if (cat === '油漆') {
    if (/^C/.test(code)) return [[C, 1, code.replace(/版$/, ''), '平頂油漆']];
    if (/^B/.test(code)) return [[W, 4, 'B2', '踢腳']];
    return [[W, 3, code, '油漆']];
  }
  if (cat === '天花板') return [code === '補強' ? [C, 2, code, '構架'] : [C, 3, code, code === 'C15' ? '砂漿粉光' : '天花板']];
  if (cat === '門窗') {
    if (/^D?W/.test(code)) return [['鋁窗', 1, code, '']];
    if (/^S?D\d/.test(code) && /60[AB]|1小時防火|防火電動捲門/.test(full || '')) return [['防火門', 1, code, '']];
  }
  return [];
}

/** 裝修表代號 → 網站登記用的顯示代號（W5 含 W5、W6 任一） */
function seqHas(code, have) { return !!have[code] || (code === 'W5' && !!have.W6); }

/**
 * 建立房間清單。locs：[{ fl, rid, nm, cat, code, full 工項全名, ref }]（ref 原樣帶回）
 * 回傳 { rooms, skipped }；rooms：[{ fl, rid, nm, inTable, finish, parts: [{ part, steps: [{ n, items: [{ code, name, refs }] }], none: [代號] }] }]
 * none＝裝修表有列、但網站沒有登記項目的代號（只顯示，不列入順序）。
 */
function seqBuild(finish, locs) {
  var map = {}, order = [], skipped = [], ids = {};
  var get = function (fl, rid) {
    var k = fl + '|' + rid;
    if (!map[k]) { map[k] = { fl: fl, rid: rid, nm: '', inTable: false, finish: null, P: {} }; order.push(map[k]); }
    return map[k];
  };
  finish.forEach(function (f) { var r = get(f[0], f[1]); r.nm = f[2]; r.inTable = true; r.finish = f.slice(3); ids[f[0] + '|' + f[1]] = 1; });
  locs.forEach(function (l) { ids[l.fl + '|' + l.rid] = 1; });
  locs.forEach(function (l) {
    var probe = seqSteps(l.cat, l.code, false, l.full);
    var rs = probe.length ? seqRooms(l.fl, l.rid, function (r) { return !!ids[l.fl + '|' + r]; }) : [];
    if (!rs.length) { skipped.push(l); return; }
    rs.forEach(function (rid) {
      var r = get(l.fl, rid);
      // 裝修表沒有的空間：名稱取自位置說明（輕隔間的說明常是相鄰房間，最後才用）
      if (!r.inTable && rs.length === 1 && (!r.nm || (r.weak && l.cat !== '輕隔間'))) {
        r.nm = String(l.nm || '').replace(/（(柱位包覆|無地坪裝修編號)）$/, '').replace(/（推定.*$/, '（推定）').split(' (')[0];
        r.weak = l.cat === '輕隔間';
      }
      seqSteps(l.cat, l.code, !!r.finish && /M/.test(r.finish[1]), l.full).forEach(function (s) {
        var P = r.P[s[0]] = r.P[s[0]] || {}, S = P[s[1]] = P[s[1]] || [];
        var it = S.filter(function (x) { return x.code === s[2]; })[0];
        if (!it) S.push(it = { code: s[2], name: s[3], refs: [] });
        it.refs.push(l.ref);
      });
    });
  });
  order.forEach(function (r) {
    var f = r.finish || ['', '', '', ''], want = { '地坪': f[0], '牆面': f[1] + (f[3] ? '+' + f[3] : ''), '天花': f[2] };
    r.parts = SEQ_PARTS.map(function (p) {
      var P = r.P[p] || {}, have = {};
      var steps = Object.keys(P).sort().map(function (n) {
        P[n].forEach(function (x) { have[x.code] = 1; });
        return { n: +n, items: P[n].sort(function (a, b) { return a.code.localeCompare(b.code, 'zh-Hant', { numeric: true }); }) };
      });
      var none = String(want[p] || '').split('+').filter(function (c) { return c && c !== 'W1' && c !== 'B1' && !seqHas(c, have); }); // W1 同外牆、B1 同牆面材：不是另外的工項
      return { part: p, steps: steps, none: none };
    }).filter(function (p) { return p.steps.length || p.none.length; });
    delete r.P; delete r.weak;
  });
  return { rooms: order, skipped: skipped };
}

/**
 * 部位狀態。pctOf(item)＝該代號在本房間的施作完成 %。
 * 回傳 { done, started, next }；next＝第一個還沒 100% 的步驟裡未完成的項目（同一步可能多項），全部完成時為 []。
 */
function seqStatus(part, pctOf) {
  var next = [], started = false;
  part.steps.forEach(function (s) {
    var left = s.items.filter(function (i) { var p = pctOf(i); if (p > 0) started = true; return p < 99.995; });
    if (!next.length && left.length) next = left;
  });
  return { done: part.steps.length > 0 && !next.length, started: started, next: next };
}
if (typeof module !== 'undefined' && module.exports) module.exports = { SEQ_FLAT: SEQ_FLAT, seqName: seqName, seqRooms: seqRooms, seqSteps: seqSteps, seqBuild: seqBuild, seqStatus: seqStatus };
