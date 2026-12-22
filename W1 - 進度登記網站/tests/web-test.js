// 網頁共用邏輯測試：node tests/web-test.js
const assert = require('assert');
const { roomOf } = require('../web/rooms.js');
const ok = (c, m) => { assert.ok(c, m); console.log('✓', m); };
const door = { cat: '門窗', code: 'DA', short: 'DA 複壁檢修門 40* 40cm' };

let r = roomOf({ fl: 'B3F', rid: 'B3F-DA01', nm: 'B302 進氣機房', kind: '單樘', room: '門窗|B3F|B302' }, door);
ok(r.key === '門窗|B3F|B302' && r.rid === 'B302' && r.nm === '進氣機房' && r.kind === '房間' && r.door, '門窗已對應房號 → 歸到房間 B302「進氣機房」');

r = roomOf({ fl: '1F', rid: '1F-D1022', nm: '', kind: '單樘', room: '門窗|1F|D10' }, { cat: '門窗', code: 'D10', short: 'D10 鋼板門 70*180cm' });
ok(r.key === '門窗|1F|D10' && r.rid === 'D10' && r.kind === '代號組' && /^未對應房號・/.test(r.nm), '門窗未對應房號（房間ID 第三段＝代號）→ 以代號為組，標未對應房號');

r = roomOf({ fl: '3F', rid: '3F-D2201', nm: '304b 走廊', kind: '單樘', room: '門窗|3F|304b' }, { cat: '門窗', code: 'D22', short: 'D22' });
ok(r.rid === '304b' && r.nm === '走廊', '房號帶英文字母（304b）也能正確拆出空間名稱');

r = roomOf({ fl: '1F', rid: '1F-D1001', nm: '說明不是房號開頭', kind: '單樘', room: '門窗|1F|114' }, { cat: '門窗', code: 'D10', short: 'D10' });
ok(r.rid === '114' && r.nm === '說明不是房號開頭', 'H 欄不是「房號 名稱」格式時，空間名稱保留原文字');

const tags = ['門窗|B1F|B109', '門窗|B1F|B109'].map((room, i) => roomOf({ fl: 'B1F', rid: 'B1F-D0' + i, nm: 'B109 發電機室', kind: '單樘', room }, { cat: '門窗', code: 'D' + i, short: '' }).key);
ok(tags[0] === tags[1], '同一房間不同代號的門窗分在同一組（房間內再依代號排）');

r = roomOf({ fl: '2F', rid: '201', nm: '辦公室', kind: '房間', room: '天花板|2F|201' }, { cat: '天花板', code: 'C6', short: '' });
ok(r.key === '天花板|2F|201' && r.rid === '201' && r.nm === '辦公室' && r.kind === '房間' && !r.door, '非門窗位置照原樣分組');

r = roomOf({ fl: '代號層', rid: 'C3梯背', nm: 'x', kind: '不分樓層', room: '' }, { cat: '油漆', code: 'C3梯背', short: '' });
ok(r.key === '油漆|代號層|C3梯背' && r.nm === '不分樓層', '沒有房間ID 時以「工項|樓層|房號」為鍵，不分樓層顯示「不分樓層」');
// ---------- 離線佇列讀回檢查（web/outbox.js） ----------
const { cleanOutbox } = require('../web/outbox.js');
const goodSubmit = { type: 'submit', created: 1, prev: [['A.1|1F|101', null], ['A.1|1F|102', { p: 50, f: '', s: '', d: '2026-11-19', by: 'x' }]],
  payload: { date: '2026-11-20', level: '房間', label: '101', reason: '', force: false, items: [{ uuid: 'a', id: 'A.1|1F|101', p: 80, old: { p: 0 } }] } };
const goodMat = { type: 'material', created: 2, payload: { uuid: 'b', lv: 'A.1', date: '2026-11-20', qty: 3.5, note: '' } };
let ob = cleanOutbox(JSON.stringify([goodSubmit, goodMat]));
ok(ob.list.length === 2 && ob.dropped === 0, '正常的離線佇列（登記＋進料）全部保留');
ok(cleanOutbox(null).list.length === 0 && cleanOutbox(null).dropped === 0, '沒有離線資料 → 空佇列');
ob = cleanOutbox('{"type":"submit"}');
ok(ob.list.length === 0 && ob.dropped === 1, '佇列被改成非陣列 → 丟掉，不會讓畫面卡住');
ob = cleanOutbox('not json');
ok(ob.list.length === 0 && ob.dropped === 1, '佇列不是 JSON → 丟掉');
ob = cleanOutbox(JSON.stringify([goodSubmit, null, 5, { type: 'submit', payload: { date: '2026-11-20', items: 'x' } },
  { type: 'material', payload: { uuid: 'c', lv: 'A.1', date: '2026-11-20', qty: '3' } },
  Object.assign({}, goodSubmit, { prev: [{ id: 'x' }] }), { type: 'evil', payload: {} }, goodMat]));
ok(ob.list.length === 2 && ob.dropped === 6, '形狀不對的批次（null、數字、items 不是陣列、qty 是字串、prev 不是陣列對、未知類型）逐批丟掉，正常的保留');
const tMat = p => ({ type: 'material', created: 3, payload: Object.assign({ uuid: 'd', lv: 'A.1', date: '2026-11-20', note: '' }, p) });
ob = cleanOutbox(JSON.stringify([tMat({ target: 12.5, base: 3 }), tMat({ target: 0, base: 3 }), tMat({ target: -1, base: 0 }), tMat({ target: 5 }), tMat({ target: '5', base: 0 })]));
ok(ob.list.length === 2 && ob.dropped === 3, '進料新格式（target＋base）保留；目標為負、缺 base、目標是字串的丟掉');

// ---------- CSP 只允許連到本部署 ----------
const fs = require('fs'), path = require('path');
const html = fs.readFileSync(path.join(__dirname, '../web/index.html'), 'utf8');
const cfgSrc = fs.readFileSync(path.join(__dirname, '../web/config.js'), 'utf8');
const apiUrl = /\bAPI_URL:\s*'([^']+)'/.exec(cfgSrc)[1];
// 2026-12-10 加「缺失改善」分頁：第二個部署（IMPROVE_API_URL，留空時不列）。仍要求每個都縮到部署路徑、不多不少。
const impUrl = (/IMPROVE_API_URL:\s*'([^']*)'/.exec(cfgSrc) || [])[1] || '';
const wantUrls = [apiUrl, impUrl].filter(Boolean);
const connect = /connect-src ([^;]+)/.exec(html)[1].split(/\s+/);
const gs = connect.filter(x => x.startsWith('https://script.google.com'));
ok(gs.length === wantUrls.length && gs.every(g => /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/$/.test(g)) && wantUrls.every(u => gs.some(g => u.startsWith(g))),
  'CSP connect-src 的 script.google.com 只列 config.js 的部署（API_URL、有填的 IMPROVE_API_URL），各縮到部署路徑（換部署要一起改）');
const sIdx = f => html.indexOf('<script src="' + f + '?v=');
ok(require('./stamp.js').stamp(html) === html && /style\.css\?v=\w{8}"/.test(html) && !/src="[\w-]+\.js"/.test(html), 'index.html 的 js、css 版本號與檔案內容一致（不一致時執行 node tests/stamp.js）');
ok(sIdx('outbox.js') > 0 && sIdx('plan.js') > 0 && sIdx('outbox.js') < sIdx('app.js') && sIdx('plan.js') < sIdx('app.js'), 'index.html 在 app.js 之前載入 outbox.js、plan.js');
ok(sIdx('improve.js') > 0 && sIdx('improve.js') < sIdx('app.js') && /data-tab="D"/.test(html) && /id="improve"/.test(html), 'index.html 有「缺失改善」分頁、#improve 面板，並在 app.js 之前載入 improve.js');
// 2026-12-10 加「勸導單」分頁：ticket-fines.js 要在 ticket.js 之前（ticket.js 建選單時讀 window.TICKET_FINES）
ok(sIdx('ticket-fines.js') > 0 && sIdx('ticket-fines.js') < sIdx('ticket.js') && sIdx('ticket.js') < sIdx('app.js') &&
  /data-tab="F"/.test(html) && /id="ticket"/.test(html) && fs.existsSync(path.join(__dirname, '../web/ticket-logo.png')),
  'index.html 有「勸導單」分頁、#ticket 面板，依序載入 ticket-fines.js → ticket.js → app.js，且有 ticket-logo.png');
// 2026-12-10 勸導單文件編號自動帶下一號（S-19 只有勸導單在用）
{
  const vm = require('vm');
  const win = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../web/ticket.js'), 'utf8'), { window: win, document: {}, Intl, TextEncoder });
  const next = win.Ticket._nextDocNo;
  const t = (docNo, createdAt) => ({ docNo, createdAt, no: 'JHO' + createdAt });
  ok(next([]) === '' && next([t('', '1')]) === '', '文件編號：還沒有任何編號時不自動帶（第一張手填）');
  ok(next([t('S-19-0171', '1'), t('S-19-0172', '2'), t('', '3')]) === 'S-19-0173', '文件編號：同前綴最大號＋1，位數照舊');
  ok(next([t('S-19-0172', '2'), t('S-19-0171', '1')]) === 'S-19-0173', '文件編號：補填舊單（較小號）不會讓下一號倒退');
  ok(next([t('S-19-0999', '1')]) === 'S-19-1000', '文件編號：進位多一位');
  ok(next([t('S-19-0180', '1'), t('S-20-0001', '2')]) === 'S-20-0002', '文件編號：換新前綴（最後開的那張）後從新前綴往下');
}

// ---------- 房間總覽：施工順序（web/seq.js、web/finish.js，2026-12-22） ----------
{
  const { seqRooms, seqBuild, seqStatus, seqName } = require('../web/seq.js');
  const { FINISH } = require('../web/finish.js');
  const L = (fl, rid, cat, code, ref) => ({ fl, rid, nm: '', cat, code, ref });
  const locs = [L('B1F', 'B107', '貼面磚', 'F7', 'f7'), L('B1F', 'B107', '貼面磚', 'W3a', 'w3a'), L('B1F', 'B107', '防水', 'M2', 'm2'), L('B1F', 'B107', '天花板', 'C6', 'c6'),
    L('B2F', 'B202', '地坪（EPOXY）', 'F2', 'f2'), L('B2F', 'B202', '泥作', 'F12', 'f12'), L('B2F', 'B202', '隔音墊', 'G1', 'g1'),
    Object.assign(L('B2F', 'B202', '門窗', 'D7', 'd7'), { full: 'D7 鋼板門60A 180*220cm' }), Object.assign(L('B2F', 'B202', '門窗', 'D7', 'd7b'), { full: 'D7 鋼板門60A 180*220cm' }), Object.assign(L('B2F', 'B202', '門窗', 'SD3', 'sd3'), { full: '鐵捲門，SD3 防火電動捲門-60B' }), Object.assign(L('B2F', 'B202', '門窗', 'D10', 'd10'), { full: 'D10 鋼板門 70*180cm' }), Object.assign(L('B2F', 'B202', '門窗', 'D54', 'd54'), { full: 'D54 蜂巢推門 90*220cm' }), Object.assign(L('B2F', 'B202', '門窗', 'W50', 'w50'), { full: 'W50 鋁百葉窗(附防火閘門及防蟲網) 65*65' }),
    L('屋突層', 'R103', '油漆', 'C3版', 'c3'), L('1F', '122', '天花板', 'C6', 'c6b'), L('1F', '122', '天花板', '補強', 'bq'), L('屋突層', 'RT01', '泥作', 'F12', 'a'), L('屋突層', 'RT01', '防水', 'M3', 'b'), L('屋突層', 'RT01', '貼面磚', 'F18', 'c'),
    L('5F', '515', '油漆', 'W5', 'w5'), L('5F', '515', '油漆', 'W6', 'w6'), L('5F', '515', '油漆', 'W6', 'w6柱'), L('1F', '南向立面', '天然石材（立面）', '外牆石材', 'x')];
  const O = seqBuild(FINISH, locs), room = r => O.rooms.find(x => x.rid === r);
  const chain = (r, p) => room(r).parts.find(x => x.part === p).steps.map(s => s.items.map(i => i.code).join('+')).join('>');
  ok(chain('B107', '地坪') === 'M2>F7' && chain('B107', '牆面') === 'M2>W3a', 'B107：地坪 M2 防水 → F7 貼面磚；牆面 M2 → W3a');
  ok(chain('B202', '地坪') === 'G1>F12>F2', 'B202：G1 隔音墊 → F12 砂漿 → F2 EPOXY');
  ok(chain('RT01', '地坪') === 'F12>M3>F18', '屋頂平台：F12 砂漿 → M3 防水 → F18');
  ok(chain('B107', '天花') === 'C6' && chain('122', '天花') === '補強>C6' && chain('R103', '天花') === 'C3', '天花：平頂油漆 → 補強 → 天花板');
  ok(chain('B202', '防火門') === 'D7+SD3' && room('B202').parts.find(x => x.part === '防火門').steps[0].items[0].refs.length === 2 && chain('B202', '鋁窗') === 'W50', '鋁窗、防火門各一列，每個型號一格、同型號合併樘數；百葉窗歸鋁窗');
  ok(seqName('W22') === 'W22 美耐板' && seqName('B3') === 'B3 不銹鋼踢腳' && seqName('F17') === 'F17', '無登記項目顯示裝修表名稱；材料編號表沒有的只顯示代號');
  const w = room('515').parts.find(x => x.part === '牆面');
  ok(chain('515', '牆面') === 'W5+W6' && w.steps[0].items[1].refs.length === 2, 'W5、W6 同一步；同代號的牆面與柱位合併');
  ok(O.skipped.map(l => l.ref).join() === 'd10,d54,x', '無防火時效的鋼板門、蜂巢推門、立面不列');
  const fp = room('B202').parts[0], st = v => { const t = seqStatus(fp, i => v[i.code] || 0); return [t.done, t.started, t.next.map(i => i.code).join()].join('|'); };
  ok(st({}) === 'false|false|G1' && st({ G1: 100 }) === 'false|true|F12' && st({ G1: 100, F12: 100, F2: 40 }) === 'false|true|F2' && st({ G1: 100, F12: 100, F2: 100 }) === 'true|true|', '接續項目＝第一個還沒 100% 的步驟；全部 100% 才算完成');
  const all = () => true, no = () => false;
  ok(seqRooms('3F', '301306307', all).join() === '301,306,307' && seqRooms('10F', '1003,1006', all).join() === '1003,1006' && seqRooms('11F', '11011104', all).join() === '1101,1104', '輕隔間跨房：逗號遺失也能拆開（10F、11F 四碼）');
  ok(seqRooms('3F', '317,            317a~317d', all).join() === '317,317a,317b,317c,317d' && seqRooms('1F', '103~105', r => r !== '104').join() === '103,105', '連號展開，略過不存在的房號');
  ok(seqRooms('1F', '北側', all).length === 0 && seqRooms('代號層', 'F2', no).length === 0 && seqRooms('7F', '718', no).join() === '717/718', '北側外牆、代號層不列；717、718 併為 717/718');
  ok(new Set(FINISH.map(f => f[0] + '|' + f[1])).size === FINISH.length && FINISH.length === 345, '裝修表 345 間，房號不重複');
  ok(sIdx('finish.js') > 0 && sIdx('finish.js') < sIdx('app.js') && sIdx('seq.js') > 0 && sIdx('seq.js') < sIdx('app.js') && /data-tab="G"/.test(html), 'index.html 有「房間總覽」分頁，並在 app.js 之前載入 finish.js、seq.js');
  // 色彩計畫型號（web/color.js）
  const { colorOf, COLOR_RULES } = require('../web/color.js');
  const c = (fl, rid, code) => { const f = FINISH.find(x => x[0] === fl && x[1] === rid), r = colorOf(fl, rid, f[2], code); return r ? r.m + r.f : ''; };
  ok(c('B1F', 'B107', 'F7') === 'Y86F3' && c('B1F', 'B107', 'W3a') === 'SY3373、Y36R1' && c('4F', '415', 'F6') === 'Y680A2' && c('4F', '415', 'W6') === '55048 豪灰', '型號：B107、4F 辦公室（W6 同 W5）');
  ok(c('1F', '120', 'F13') === '松柏灰（亮面）' && c('5F', '508', 'F6') === 'PP8010' && c('5F', '522', 'W10') === '行雲流水（亮面）、松柏灰（亮面）', '型號：石材與梯廳、走廊');
  ok(c('3F', '313', 'F9') === 'Y299F2' && c('B1F', 'B105', 'W4') === '55048 豪灰' && c('1F', '121', 'W8') === '松柏灰（亮面）' && c('3F', '328', 'F6') === 'Y680A2推定' && c('1F', '119', 'F16') === '' && c('1F', '102', 'B2') === '', '型號：已確認的拿掉標記、未回覆的仍標推定；色彩計畫沒有的留空');
  const has = f => (f[3] + '+' + f[4] + '+' + f[6]).split('+'), orphan = [];
  COLOR_RULES.forEach(r => Object.keys(r[2]).forEach(k => { if (!FINISH.some(f => has(f).includes(k) && (colorOf(f[0], f[1], f[2], k) || {}).p === r[3])) orphan.push(r[0] + r[1] + k); }));
  // 例外：大廳 121 的 W5 在油漆計算表有、裝修表沒列
  ok(orphan.join() === '1F121W5', '每條型號規則、每個代號都對得到裝修表房間（例外只有 121 的 W5）');
  ok(sIdx('color.js') > 0 && sIdx('color.js') < sIdx('app.js'), 'index.html 在 app.js 之前載入 color.js');
}

console.log('\n全部通過');
