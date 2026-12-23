# 從各工項數量計算表萃取「工項 > 代號 > 樓層 > 房間 > 數量」，輸出 data.json，並把資料與審查意見注入 template.html 產生規劃頁
# 用法：python extract.py（在任何目錄執行皆可）
import csv, json, math, os, re, sys
import openpyxl
from decimal import Decimal, ROUND_HALF_UP
from openpyxl.utils import column_index_from_string as ci

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, '..', '..'))
OUT = os.path.join(HERE, 'data.json')
os.chdir(ROOT)

CATS = [('貼面磚', '磁磚數量/貼面磚_數量計算表.xlsx'),
        ('天然石材（地坪）', '天然石材數量/天然石材_數量計算表.xlsx'),
        ('天然石材（立面）', '天然石材數量/天然石材_立面_數量計算表.xlsx'),
        ('塑木地板', '塑木地板數量/塑木地板_數量計算表.xlsx'),
        ('高架地板', '高架地板數量/高架地板_數量計算表.xlsx'),
        ('天花板', '天花板數量/天花板_數量計算表.xlsx'),
        ('油漆', '油漆數量/油漆_數量計算表.xlsx'),
        ('防水', '防水數量/防水_數量計算表.xlsx'),
        ('門窗', '門窗數量/門窗_數量計算表.xlsx'),
        ('防水閘門', '防水閘門數量/防水閘門_數量計算表.xlsx'),
        ('欄杆', '欄杆數量/欄杆_數量計算表.xlsx'),
        ('隔音墊', '隔音墊數量/隔音墊_數量計算表.xlsx'),
        ('輕隔間', '輕隔間數量/輕隔間_數量計算表.xlsx')]
FL = re.compile(r'^(筏基層|B\dF|\d+F|屋突.*|RF|R\dF)$')


def ref(p):
    """根目錄找不到就改讀「ZZ - 參考資料/」（含單價的檔案移到那裡，不進 git）"""
    return p if os.path.exists(p) else os.path.join('ZZ - 參考資料', p)


# 每日施工內容 CSV：只取合約數量與使用數量（不取單價、複價）
CSVQ = {}
with open(ref('高軟每日施工內容(正式版) - 施工-實際進度 (修訂2版).csv'), encoding='utf-8-sig') as f:
    for r in csv.reader(f):
        no = r[0].strip()
        if no.startswith('I.甲'):
            num = lambda s: float(s.replace(',', '')) if re.match(r'^-?[\d,.]+$', s.strip() or 'x') else None
            CSVQ[no] = (num(r[4]), num(r[6]))


def mkeval(rows):
    """計算式工作表的公式求值：只支援四則、SQRT、^、儲存格參照與 SUM 範圍。"""
    memo = {}

    def cell(c, r):
        row = rows[r - 1] if r - 1 < len(rows) else []
        v = row[ci(c) - 1] if ci(c) - 1 < len(row) else None
        return ev(v, (c, r))

    def ev(v, key=None):
        if key in memo:
            return memo[key]
        if not (isinstance(v, str) and v.startswith('=')):
            res = v if isinstance(v, (int, float)) else 0
        else:
            e = v[1:].replace('$', '')

            def rng(m):
                c1, r1, c2, r2 = m.group(1), int(m.group(2)), m.group(3), int(m.group(4))
                cols = range(ci(c1), ci(c2) + 1)
                from openpyxl.utils import get_column_letter as gl
                return repr(sum(cell(gl(c), r) or 0 for r in range(r1, r2 + 1) for c in cols))
            e = re.sub(r'SUM\(([A-Z]+)(\d+):([A-Z]+)(\d+)\)', rng, e)
            e = re.sub(r'\b([A-Z]{1,2})(\d+)\b', lambda m: repr(cell(m.group(1), int(m.group(2))) or 0), e.replace('SQRT', 'sqrt'))
            res = eval(e.replace('^', '**').replace('sqrt', 'math.sqrt'), {'math': math})
        memo[key] = res
        return res
    return ev


def item_steps(wb):
    """施工細項表：每個項次各自的細項名稱與權重。門窗、防水閘門依類別，回傳類別表。"""
    steps, cur = {}, None
    for r in wb['施工細項表'].iter_rows(values_only=True):
        a = r[0]
        if isinstance(a, str) and a.startswith('I.甲'):
            cur = a.split('　')[0].strip()
        elif a == '樓層' and '本層合計' in r and cur and cur not in steps:
            st = [str(c) for c in r[r.index('本層合計') + 1:] if c]
            steps[cur] = None if any(x.startswith('=') for x in st) else st  # 門窗、閘門的表頭是公式，依類別另定
    return steps


def merge(rows):
    """同一代號、同一樓層、同一房號的多列（如踏面＋踢面）合併成一筆，名稱不重複地串起來。"""
    mg = {}
    for fl, rid, nm, q in rows:
        k = (fl, rid)
        if k in mg:
            mg[k][3] += q
            if nm and nm not in mg[k][2].split('；'):
                mg[k][2] += '；' + nm
            mg[k][4] += 1
        else:
            mg[k] = [fl, rid, nm, q, 1]
    return [[v[0], v[1], v[2], round(v[3], 4)] + ([v[4]] if v[4] > 1 else []) for v in mg.values()]


DOOR_STEPS = {  # 施工細項表類別權重：進料 0.5 改在代號層登記，其餘兩項依 0.3：0.2 換成 60%／40%
    '門': [['門框', 0.6], ['門扇及五金', 0.4]],
    '窗': [['窗框', 0.6], ['玻璃／百葉及五金', 0.4]],
    '捲門': [['導軌及捲軸箱', 0.6], ['門片及電動機', 0.4]]}
CLASS_OF = {'鋼板門': '門', '複壁檢修門': '門', '蜂巢推門': '門', '鋁窗': '窗', '鋁百葉窗': '窗', '鋁門窗': '窗', '電動捲門': '捲門'}


def expand_tags(wb, items):
    """門窗展開到每一樘：依標籤明細逐樘列出，並核對每層樘數與計算式一致。"""
    tags = {}
    for r in list(wb['標籤明細'].iter_rows(values_only=True))[1:]:
        if r[3] and r[4] in CLASS_OF:
            fl = '屋突層' if str(r[0]).startswith('屋突') else r[0]
            tags.setdefault(r[3], []).append([fl, r[2], (r[7] or '').strip(), 1, CLASS_OF[r[4]]])
    for it in items:
        tl = tags.get(it['code'], [])
        calc = {}
        for row in it['rows']:
            calc[row[0]] = calc.get(row[0], 0) + row[3]
        got = {}
        for t in tl:
            got[t[0]] = got.get(t[0], 0) + 1
        if calc != got:
            raise SystemExit(f"門窗 {it['code']} 標籤樘數與計算式不符：{calc} vs {got}")
        cls = {t[4] for t in tl}
        if len(cls) != 1:
            raise SystemExit(f"門窗 {it['code']} 類別不一：{cls}")
        it['tagSteps'] = DOOR_STEPS[cls.pop()]
        it['rows'] = [t[:4] for t in tl]


W5_NO, W6_NO, W6_RATIO = 'I.甲.壹.六.3.14', 'I.甲.壹.六.3.15', 0.03   # 2026-12-23 改回 W5 97%、W6 3%（12/4～12/22 相反）
# 油漆牆面／柱位包覆分開（2026-12-18）：計算式同一項次有【牆面】【柱位包覆】兩段，柱位那段的房號加 COL_SUF，
# build_sheet.py 依此產生獨立的位置（位置ID、房間ID 後加「|柱」，類型「柱位包覆」），網站上與牆面分開登記
COL_SUF = '|柱'


def split_w5_w6(items, meta):
    """油漆 W5（刷）／W6（噴）：計算式只有合併的 W5 區塊，總表各層 W6 ＝ ROUND(該層合併量 × 3%, 2)、W5 ＝ 合併量 − W6。
    房間依該層 W6 比例分配（四捨五入到 0.01，尾差放在該層數量最大的房間），W5 ＝ 房間合併量 − W6，兩者相加仍等於原合併量。"""
    w5 = next((i for i in items if i['no'] == W5_NO), None)
    old6 = next((i for i in items if i['no'] == W6_NO), None)
    if w5 is None or (old6 and old6['rows']):
        return
    if old6:  # 計算式裡 W6 只有標題、沒有房間列
        items.remove(old6)
    m = meta[W6_NO]
    w6 = {'no': W6_NO, 'code': m[0], 'name': m[1], 'unit': m[2], 'steps': (old6 or {}).get('steps') or w5['steps'],
          'contract': CSVQ.get(W6_NO, (None, None))[0], 'used': CSVQ.get(W6_NO, (None, None))[1], 'rows': []}
    grp = lambda r: (r[0], r[1].endswith(COL_SUF))   # 2026-12-18 起牆面、柱位包覆各自依 97%／3% 拆（同總表）
    comb = {}
    for r in w5['rows']:
        comb[grp(r)] = comb.get(grp(r), 0) + r[3]
    r6 = {id(r): round(r[3] * round(comb[grp(r)] * W6_RATIO, 2) / comb[grp(r)], 2) if comb[grp(r)] else 0 for r in w5['rows']}
    for g, tot in comb.items():
        rs = [r for r in w5['rows'] if grp(r) == g]
        big = max(rs, key=lambda r: r[3])  # max 取第一個最大值，與線上試算表拆分方式一致
        r6[id(big)] = round(r6[id(big)] + round(round(tot * W6_RATIO, 2) - sum(r6[id(r)] for r in rs), 2), 2)
    new5 = []
    for r in w5['rows']:
        q6 = r6[id(r)]
        new5.append([r[0], r[1], r[2], round(r[3] - q6, 4)] + r[4:])
        w6['rows'].append([r[0], r[1], r[2], q6] + r[4:])
    w5['rows'] = new5
    items.insert(items.index(w5) + 1, w6)


out = []
for cat, f in CATS:
    wb = openpyxl.load_workbook(f, read_only=True)
    meta = {}
    for r in wb['總表'].iter_rows(values_only=True):
        if isinstance(r[0], str) and r[0].startswith('I.甲') and r[0] not in meta:
            meta[r[0]] = (re.sub(r'（牆）$', '', str(r[1])), re.sub(r'－牆面$', '', str(r[2])), r[3])  # 油漆牆柱拆分後總表第一列是「（牆）」
    steps = item_steps(wb)
    rows = [list(r) for r in wb['計算式'].iter_rows(values_only=True)]
    ev = mkeval(rows)
    items, cur, qi = [], None, None
    for n, r in enumerate(rows, 1):
        a = r[0]
        if isinstance(a, str) and a.startswith('I.甲'):
            no = a.split('　')[0].strip()
            if '【柱位包覆】' in a:   # 同項次的柱位段：接在牆面段的項目後面
                cur = next(i for i in items if i['no'] == no)
                cur['col'] = True
                qi = None
                continue
            m = meta.get(no, (None, a, None))
            cur = {'no': no, 'code': m[0], 'name': m[1], 'unit': m[2], 'steps': steps.get(no),
                   'contract': CSVQ.get(no, (None, None))[0], 'used': CSVQ.get(no, (None, None))[1], 'rows': []}
            items.append(cur)
            qi = None
            continue
        if cur is None:
            continue
        if a == '樓層':
            qi = max(i for i, c in enumerate(r) if c and '數量' in str(c))
            continue
        if isinstance(a, str) and FL.match(a.strip()) and r[1] and '小計' not in str(r[1]) and qi is not None:
            q = ev(r[qi], ('X', n))  # 求值失敗直接中止，避免漏列
            rid, nm = str(r[1]).strip(), str(r[2] or '').strip()
            if cat == '門窗':
                rid = re.sub(r'（.*', '', rid)
            if cur.get('col'):
                rid += COL_SUF
            cur['rows'].append([a.strip(), rid, nm, q])
    for it in items:
        it['rows'] = merge(it['rows'])
        it.pop('col', None)
    if cat == '油漆':
        split_w5_w6(items, meta)
    if cat == '門窗':
        expand_tags(wb, items)
    out.append({'cat': cat, 'items': [i for i in items if i['rows']]})

# 地坪 F2、F3、F12（EPOXY、粉光）與 F13（天然石材）只在根目錄分層數量表的房間明細
wb = openpyxl.load_workbook(ref('分層數量表_地坪及貼面磚.xlsx'), read_only=True, data_only=True)
meta = {}
for r in wb['分層數量表'].iter_rows(values_only=True, max_row=32):
    if isinstance(r[0], str) and r[0].startswith('I.甲'):
        meta[r[1]] = (r[0], r[2])
its = {c: {'no': meta[c][0], 'code': c, 'name': meta[c][1], 'unit': 'M2', 'steps': None,
           'contract': CSVQ.get(meta[c][0], (None, None))[0], 'used': CSVQ.get(meta[c][0], (None, None))[1], 'rows': []}
       for c in ['F2', 'F3', 'F12', 'F13']}
for r in list(wb['房間明細'].iter_rows(values_only=True))[1:]:
    if not r[0] or not r[6]:
        continue
    for c in str(r[6]).split('、'):
        c = c.strip()
        if c in its and isinstance(r[5], (int, float)):
            its[c]['rows'].append([r[0], str(r[2]), str(r[3] or ''), r[5]])
for it in its.values():
    it['rows'] = merge(it['rows'])
out.insert(1, {'cat': '地坪（EPOXY）', 'items': [its['F2'], its['F3']]})
out[2]['items'].insert(0, its['F13'])  # 天然石材（地坪）

# 泥作（2026-12-18 從「地坪（EPOXY／粉光）」拆出）：F12 1:3 水泥砂漿地坪＋屋突層女兒牆打底（泥作數量/_程式/parapet.json）
# 女兒牆打底沒有合約項次：層級用自訂代碼 PARAPET_LV（正式版、網站每日數量都沒有這列，只在網站登記進度）
PARAPET_LV = '泥作.女兒牆打底'
pj = json.load(open('泥作數量/_程式/parapet.json', encoding='utf-8'))
pp = {'no': PARAPET_LV, 'code': '女兒牆打底', 'name': '泥作，屋突層女兒牆內側1:3水泥砂漿打底（H=45cm，無合約項次）',
      'unit': 'M2', 'steps': None, 'contract': None, 'used': None, 'after': its['F12']['no'], 'rows': []}
for fk in ['R1F', 'PRF']:
    L = sum(r['L'] for r in pj['rows'] if r['fl'] == fk)
    pp['rows'].append(['屋突層', f'{fk}女兒牆', f'{"屋突壹層" if fk == "R1F" else "屋頂頂層"}女兒牆內側（長 {L:.2f} m × {pj["h"]} m）', float(Decimal(str(round(L * pj['h'], 6))).quantize(Decimal('0.01'), ROUND_HALF_UP))])  # 與計算表 ROUND 一致（79.875→79.88）
out.insert(2, {'cat': '泥作', 'items': [its['F12'], pp]})

for c in out:
    print(c['cat'], len(c['items']), sum(len(i['rows']) for i in c['items']), file=sys.stderr)
json.dump(out, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))

tpl = open(os.path.join(HERE, '..', 'template.html'), encoding='utf-8').read()
rv = os.path.join(HERE, '..', 'review.html')
html = tpl.replace('/*DATA*/', json.dumps(out, ensure_ascii=False, separators=(',', ':')))
html = html.replace('<!--REVIEW-->', open(rv, encoding='utf-8').read() if os.path.exists(rv) else '<p class="muted">審查中。</p>')
open(os.path.join(HERE, '..', '進度登記網站規劃.html'), 'w', encoding='utf-8').write(html)
print('ok', len(html), file=sys.stderr)
