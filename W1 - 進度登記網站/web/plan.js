/**
 * 房間圖面：登記畫面下方顯示該房間在「工項分層數量圖」上的位置。
 * - 索引 plans/index.js（window.PLANS，由 W2 - 進度登記網站規劃/_程式/房間圖面/build.py 產生），第一次進房間才載入。
 * - PLANS.rooms[房間ID] = [圖, x0, y0, x1, y1, 格線[[標號, 0=X/1=Y, 像素]], 房間範圍 | null]
 *   裁切範圍＝房間外側最近的 X／Y 軸線再外擴一點；PLANS.floors[工項|樓層] 為整層圖。
 * - 圖檔切成 PLANS.tile 像素的圖塊 plans/<圖>/<列>_<欄>.webp，只載入看得到的幾塊。
 */
(function () {
  var state = 'idle', waiters = [], whole = {}, failAt = 0;
  function load(cb) {
    if (window.PLANS) { cb(); return; }
    if (cb) waiters.push(cb);
    if (state === 'loading') return;
    if (state === 'error') { var old = document.querySelector('script[data-plans]'); if (old) old.remove(); } // 上次失敗（例如地下室沒訊號）：再試一次
    state = 'loading';
    var s = document.createElement('script');
    s.src = 'plans/index.js'; s.async = true; s.setAttribute('data-plans', '1');
    s.onload = function () { state = window.PLANS ? 'done' : 'error'; if (!window.PLANS) failAt = Date.now(); var w = waiters; waiters = []; w.forEach(function (f) { f(); }); };
    s.onerror = function () { state = 'error'; failAt = Date.now(); var w = waiters; waiters = []; w.forEach(function (f) { f(); }); };
    document.head.appendChild(s);
  }
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var demo = function (s) { return String(s).replace(/（示範）/g, ''); };
  function find(key, cat, fl) {
    var P = window.PLANS;
    var room = P.rooms[key] || P.rooms[demo(key)] || null;
    var floor = P.floors[cat + '|' + fl] || P.floors[demo(cat) + '|' + fl] || null;
    return { room: room, floor: floor };
  }
  function svg(e) {
    var P = window.PLANS, T = P.tile, id = e[0], WH = P.imgs[id];
    var x0 = e[1], y0 = e[2], x1 = e[3], y1 = e[4], w = x1 - x0, h = y1 - y0, g = e[5] || [], hl = e[6];
    var m = g.length ? Math.max(w, h) * 0.075 : 0;        // 上、左留白放軸線圓圈
    var sw = Math.max(w, h) / 450, r = m * 0.36;
    var hasX = g.some(function (a) { return a[1] === 0; }), hasY = g.some(function (a) { return a[1] === 1; });
    var vx = x0 - (hasY ? m : 0), vy = y0 - (hasX ? m : 0);
    var o = '<svg class="plan-svg" viewBox="' + [vx, vy, x1 - vx, y1 - vy].join(' ') + '" preserveAspectRatio="xMidYMid meet" role="img" aria-label="房間位置圖">';
    var cid = 'pc' + Math.random().toString(36).slice(2, 8);
    o += '<defs><clipPath id="' + cid + '"><rect x="' + x0 + '" y="' + y0 + '" width="' + w + '" height="' + h + '"/></clipPath></defs>';
    o += '<rect x="' + x0 + '" y="' + y0 + '" width="' + w + '" height="' + h + '" fill="#fff"/><g clip-path="url(#' + cid + ')">';
    for (var ty = Math.floor(y0 / T); ty <= Math.floor((y1 - 1) / T); ty++) {
      for (var tx = Math.floor(x0 / T); tx <= Math.floor((x1 - 1) / T); tx++) {
        var tw = Math.min(T, WH[0] - tx * T), th = Math.min(T, WH[1] - ty * T);
        o += '<image href="plans/' + id + '/' + ty + '_' + tx + '.webp" x="' + tx * T + '" y="' + ty * T + '" width="' + tw + '" height="' + th + '"/>';
      }
    }
    if (hl) o += '<rect class="plan-hl" x="' + hl[0] + '" y="' + hl[1] + '" width="' + (hl[2] - hl[0]) + '" height="' + (hl[3] - hl[1]) + '" stroke-width="' + sw * 2.2 + '" stroke-dasharray="' + sw * 7 + ' ' + sw * 5 + '"/>';
    o += '</g>';
    g.forEach(function (a) {
      var lab = esc(a[0]), p = a[2], fs = r * (a[0].length > 2 ? 0.82 : 1);
      if (a[1] === 0) {
        o += '<line class="plan-grid" x1="' + p + '" y1="' + (y0 - m + 2 * r) + '" x2="' + p + '" y2="' + y1 + '" stroke-width="' + sw + '" stroke-dasharray="' + sw * 10 + ' ' + sw * 4 + ' ' + sw * 2 + ' ' + sw * 4 + '"/>' +
          '<circle class="plan-bub" cx="' + p + '" cy="' + (y0 - m / 2) + '" r="' + r + '" stroke-width="' + sw * 1.2 + '"/>' +
          '<text class="plan-lab" x="' + p + '" y="' + (y0 - m / 2) + '" font-size="' + fs + '">' + lab + '</text>';
      } else {
        o += '<line class="plan-grid" x1="' + (x0 - m + 2 * r) + '" y1="' + p + '" x2="' + x1 + '" y2="' + p + '" stroke-width="' + sw + '" stroke-dasharray="' + sw * 10 + ' ' + sw * 4 + ' ' + sw * 2 + ' ' + sw * 4 + '"/>' +
          '<circle class="plan-bub" cx="' + (x0 - m / 2) + '" cy="' + p + '" r="' + r + '" stroke-width="' + sw * 1.2 + '"/>' +
          '<text class="plan-lab" x="' + (x0 - m / 2) + '" y="' + p + '" font-size="' + fs + '">' + lab + '</text>';
      }
    });
    return o + '</svg>';
  }
  /** 房間圖面 HTML；索引尚未載入時先回「載入中」，載入後呼叫 onReady（重新繪製） */
  function html(key, cat, fl, onReady) {
    if (!window.PLANS) {
      // 失敗後 10 秒內顯示訊息；之後再畫這個畫面（例如重新進房間）就重試
      if (state === 'error' && Date.now() - failAt < 10000) return '<div class="plan"><p class="muted plan-msg">圖面載入失敗（可能沒有網路），稍後重新進入這個房間會再試。</p></div>';
      load(onReady);
      return '<div class="plan"><p class="muted plan-msg">圖面載入中…</p></div>';
    }
    var f = find(key, cat, fl);
    if (!f.room && !f.floor) return '<div class="plan"><p class="muted plan-msg">此位置沒有分層數量圖。</p></div>';
    var showWhole = !f.room || (whole[key] && f.floor);
    var e = showWhole ? f.floor : f.room;
    var axes = function (k) { return (e[5] || []).filter(function (a) { return a[1] === k; }).map(function (a) { return a[0]; }); };
    var ax = axes(0), ay = axes(1);
    var rng = function (a) { return a.length ? (a.length > 1 ? a[0] + '～' + a[a.length - 1] : a[0]) : ''; };
    var cap = showWhole ? (f.room ? '整層' : '整層（此位置無房號範圍）') : [rng(ax), rng(ay)].filter(Boolean).join('、');
    var tog = f.room && f.floor ? '<button type="button" class="plan-tog" data-plan-whole="' + esc(key) + '">' + (showWhole ? '回到房間' : '看整層') + '</button>' : '';
    return '<div class="plan"><div class="plan-h"><span>分層數量圖・' + esc(cap) + '</span>' + tog + '</div>' + svg(e) + '</div>';
  }
  function toggle(key) { whole[key] = !whole[key]; }
  /** 房間總覽的彈窗用：這個位置在圖上的範圍（沒有就 null）；索引要先載入 */
  function roomOnPlan(key) { return window.PLANS.rooms[key] || window.PLANS.rooms[demo(key)] || null; }
  function reset(key) { delete whole[key]; }
  window.Plan = { html: html, toggle: toggle, load: load, roomOnPlan: roomOnPlan, reset: reset };
})();
