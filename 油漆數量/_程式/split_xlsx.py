# 油漆：牆面與柱位包覆分開計（2026-12-18）
# 讀 _拆柱牆前備份/ 的兩個 xlsx（W5+W6 合併、W11、B2砂漿、B2批土 的牆＋柱合在一列），
# 把這五項拆成「牆面」「柱位包覆」兩列，重新寫出 油漆_數量計算表.xlsx、油漆_分層數量表.xlsx。
# W4 沒有柱位包覆（地下室壁柱已描成牆面），維持一列；B2砂漿 只有 3F 327 有柱位。
# W5／W6 比例：2026-12-23 依指示改回 W5（刷）97%、W6（噴）3%（2026-12-04～12-22 為 W5 3%、W6 97%；備份來源檔的文字仍是舊比例，這裡換掉）。
# 用法：python split_xlsx.py（任何目錄皆可）；另輸出 _程式/split.json 給出圖程式用。
import copy, json, os, re
from decimal import Decimal, ROUND_HALF_UP
import openpyxl
from openpyxl.utils import get_column_letter as GL
from door_cut import CUT

HERE = os.path.dirname(os.path.abspath(__file__))
BASE = os.path.normpath(os.path.join(HERE, '..'))
SRC = os.path.join(BASE, '_拆柱牆前備份')
FLOORS = ['B3F', 'B2F', 'B1F', '1F', '2F', '3F', '4F', '5F', '6F', '7F', '8F', '9F', '10F', '11F', '屋突層']
FCOL = {f: 5 + i for i, f in enumerate(FLOORS)}  # E..S
W5, W6, W11, B2S, B2P = 'I.甲.壹.六.3.14', 'I.甲.壹.六.3.15', 'I.甲.壹.六.3.20', 'I.甲.壹.六.5.1', 'I.甲.壹.六.5.2'
SPLIT = (W5, W11, B2S, B2P)
KINDS = ('wall', 'col')
KTAG = {'wall': '牆', 'col': '柱'}
KNAME = {'wall': '牆面', 'col': '柱位包覆'}


def r2(x):
    return float(Decimal(repr(round(x, 9))).quantize(Decimal('0.01'), ROUND_HALF_UP))


def snap(ws):
    """每列每格的值與樣式，另記列高。"""
    rows = {}
    for r in range(1, ws.max_row + 1):
        rows[r] = [(ws.cell(r, c).value, copy.copy(ws.cell(r, c)._style)) for c in range(1, ws.max_column + 1)]
    heights = {r: d.height for r, d in ws.row_dimensions.items() if d.height}
    return rows, heights, ws.max_column


def reset(ws):
    for m in list(ws.merged_cells.ranges):
        ws.unmerge_cells(str(m))
    ws.delete_rows(1, ws.max_row + 5)
    for r in list(ws.row_dimensions):
        ws.row_dimensions[r].height = None


class Out:
    def __init__(self, ws, sn):
        self.ws, (self.rows, self.h, self.mc) = ws, sn
        self.r = 0

    def put(self, src, vals=None, styles_from=None, height=True):
        """寫一列：樣式取自舊表第 src 列；vals 為 {欄號: 值}，未給的欄沿用舊值（None 表示沿用 vals 以外全清空）。"""
        self.r += 1
        row = self.rows[src]
        for c, (v, st) in enumerate(row, 1):
            cell = self.ws.cell(self.r, c)
            cell._style = copy.copy(st)
            if vals is None:
                cell.value = v
            else:
                cell.value = vals.get(c)
        if styles_from:
            for c, s in styles_from.items():
                self.ws.cell(self.r, c)._style = copy.copy(self.rows[s[0]][s[1] - 1][1])
        if height and src in self.h:
            self.ws.row_dimensions[self.r].height = self.h[src]
        return self.r

    def merge(self, a, b):
        self.ws.merge_cells(f'{a}{self.r}:{b}{self.r}')


# ---------------------------------------------------------------- 讀舊表
cwb = openpyxl.load_workbook(os.path.join(SRC, '油漆_數量計算表.xlsx'))
qwb = openpyxl.load_workbook(os.path.join(SRC, '油漆_分層數量表.xlsx'))
cs, zs, ss = cwb['計算式'], cwb['總表'], cwb['施工細項表']

# 門扇分界修正（2026-12-29 使用者指定：走廊只到門扇，門內通道屬辦公室）：門內通道的牆面補進辦公室。
# 來源檔不動，讀進來後在這裡加長度；尺寸依 XREF_平面 260825.dwg（m）：西牆＋南牆＋東牆＋門牆內側（門洞直線跨過，不扣除）
DOOR_ADD = {('4F', '420'): (3.33, 2.88, 0.83, 2.40), ('5F', '520'): (3.33, 2.88, 0.83, 2.40), ('8F', '820'): (5.43, 2.83, 2.93, 2.40),
            ('9F', '920'): (5.43, 2.78, 2.93, 2.40), ('10F', '1020'): (5.43, 2.78, 2.93, 2.40)}
DOOR_AREA = {('4F', '420'): 207.6, ('8F', '820'): 213.6, ('9F', '920'): 213.4, ('10F', '1020'): 214.0}  # 淨面積（5F 520 原本就以門扇為界）
DOOR_NOTE = '門內通道牆面計入（門扇分界修正 2026-12-29）'
for _r in range(4, cs.max_row + 1):
    _k = (cs.cell(_r, 1).value, str(cs.cell(_r, 2).value))
    if _k in DOOR_ADD:
        _d, _e = cs.cell(_r, 4).value, cs.cell(_r, 5).value
        _m = re.search(r'牆面描繪 ([\d.]+)', _d)
        _new = f'{float(_m.group(1)) + round(sum(DOOR_ADD[_k]), 2):.2f}'
        assert _e.count(_m.group(1)) == 1, (_k, _e)
        cs.cell(_r, 4).value, cs.cell(_r, 5).value = _d.replace(_m.group(1), _new, 1), _e.replace(_m.group(1), _new)
_qs, _rs = qwb['分層數量表'], qwb['房間明細']
for (_f, _rid), _v in DOOR_ADD.items():
    _L = round(sum(_v), 2)
    _h = 3.2
    for _q in range(5, _qs.max_row + 1):
        _no, _c = _qs.cell(_q, 1).value, _qs.cell(_q, FCOL[_f])
        _add = {W5: _L * _h * 0.03, W6: _L * _h * 0.97, B2P: _L}.get(_no)  # 來源檔 W5／W6 是舊比例（3%／97%）
        if _add and _qs.cell(_q, 4).value != '%':
            _c.value = round(_c.value + _add, 2)
    for _q in range(2, _rs.max_row + 1):
        if (_rs.cell(_q, 1).value, str(_rs.cell(_q, 3).value)) == (_f, _rid):
            if (_f, _rid) in DOOR_AREA:
                _rs.cell(_q, 8).value = DOOR_AREA[(_f, _rid)]
            _rs.cell(_q, 9).value = round(_rs.cell(_q, 9).value + _L, 2)
            _rs.cell(_q, 11).value = f'{_rs.cell(_q, 11).value}；{DOOR_NOTE} +{_L:.2f} m'
            _rs.cell(_q, 18).value = round(_rs.cell(_q, 18).value + _L * _h, 2)
            _rs.cell(_q, 21).value = round(_rs.cell(_q, 21).value + _L, 2)
# 門扇凹口改直線（2026-12-30 使用者指定：牆線不畫到防火門、鋁門的門扇上）：位置與長度見 door_cut.py
CUT_NOTE = '門扇凹口改直線（2026-12-30）'
_ncut = {}
for _r in range(4, cs.max_row + 1):
    _k = (cs.cell(_r, 1).value, str(cs.cell(_r, 2).value))
    if _k in CUT and '牆面描繪' in str(cs.cell(_r, 4).value):
        _d, _e = cs.cell(_r, 4).value, cs.cell(_r, 5).value
        _m = re.search(r'牆面描繪 ([\d.]+)', _d)
        _new = f"{float(_m.group(1)) + CUT[_k] * (0.5 if _k == ('3F', '327') else 1):.3f}".rstrip('0')  # 327 四段都是牆長的一半
        assert _e.count(_m.group(1)) == 1, (_k, _e)
        cs.cell(_r, 4).value, cs.cell(_r, 5).value = _d.replace(_m.group(1), _new, 1), _e.replace(_m.group(1), _new)
        _ncut[_k] = _ncut.get(_k, 0) + 1
assert _ncut == {k: 4 if k == ('3F', '327') else 1 if k == ('7F', '715') else 2 for k in CUT}, _ncut
W4, W4E = 'I.甲.壹.六.3.13', 'I.甲.壹.六.3.9'
_qrow = {n: [_q for _q in range(5, 52) if _qs.cell(_q, 1).value == n and _qs.cell(_q, 4).value != '%'] for n in (W4, W4E, W5, W6, W11, B2S, B2P)}
assert all(len(v) == 2 for v in _qrow.values()), _qrow
for (_f, _rid), _L in CUT.items():
    _q = next(q for q in range(2, _rs.max_row + 1) if (_rs.cell(q, 1).value, str(_rs.cell(q, 3).value)) == (_f, _rid))
    _h, _s = float(_rs.cell(_q, 12).value), 0.5 if _rid == '327' else 1
    _rs.cell(_q, 9).value = round(_rs.cell(_q, 9).value + _L, 2)
    _rs.cell(_q, 11).value = f'{_rs.cell(_q, 11).value}；{CUT_NOTE} {_L:+.2f} m'
    for _c, _no, _v in ((17, W4, _L * _h), (18, None, _L * _h * _s), (19, W11, _L * _h * _s), (20, B2S, _L * _s), (21, B2P, _L * _s)):
        if _rs.cell(_q, _c).value in (None, ''):
            continue
        _rs.cell(_q, _c).value = round(_rs.cell(_q, _c).value + _v, 2)
        for _no2, _v2 in (((_no, _v),) if _no else ((W5, _v * 0.03), (W6, _v * 0.97))):  # 來源檔 W5／W6 是舊比例（3%／97%）
            for _r in _qrow[_no2]:
                _x = _qs.cell(_r, FCOL[_f])
                _x.value = round(_x.value + _v2, 4)
# W4 邊樑：依各層 W4 牆長分配合約數量，牆長改了要重分
_wl = {f: round(sum(_rs.cell(q, 9).value for q in range(2, _rs.max_row + 1) if _rs.cell(q, 1).value == f and _rs.cell(q, 17).value), 2) for f in ('B3F', 'B2F', 'B1F')}
_wt = round(sum(_wl.values()), 2)
_r0 = next(r for r in range(3, cs.max_row + 1) if str(cs.cell(r, 1).value).startswith(W4E + '\u3000'))
assert '1,638.00' in cs.cell(_r0 + 1, 1).value and cs.cell(_r0 + 1, 5).value == 1638
cs.cell(_r0 + 1, 1).value, cs.cell(_r0 + 1, 5).value = cs.cell(_r0 + 1, 1).value.replace('1,638.00', f'{_wt:,.2f}'), _wt
for _i, _f in enumerate(('B3F', 'B2F', 'B1F')):
    _r, _old = _r0 + 3 + 2 * _i, f'{_qs.cell(_qrow[W4E][0], FCOL[_f]).value:.2f}'
    assert cs.cell(_r, 1).value == _f and _old in cs.cell(_r, 4).value and _old in cs.cell(_r, 5).value, (_f, _old)
    for _c in (4, 5):
        cs.cell(_r, _c).value = cs.cell(_r, _c).value.replace(_old, f'{_wl[_f]:.2f}')
    _qs.cell(_qrow[W4E][0], FCOL[_f]).value = _wl[_f]
    _qs.cell(_qrow[W4E][1], FCOL[_f]).value = round(318 * _wl[_f] / _wt, 4)
_x = _qs.cell(_qrow[W4][0], 22)
_x.value = sum(_qs.cell(_qrow[W4][0], c).value for c in FCOL.values()) / _qs.cell(_qrow[W4][0], 21).value
CS, ZS, SS = snap(cs), snap(zs), snap(ss)

# 計算式分段
blocks, cur = [], None
for r in range(3, cs.max_row + 1):
    a = cs.cell(r, 1).value
    if isinstance(a, str) and a.startswith('I.甲'):
        cur = {'no': a.split('\u3000')[0], 'title': a, 'r0': r, 'rows': []}
        blocks.append(cur)
    elif cur is not None:
        if all(x[0] is None for x in CS[0][r]):
            cur['r1'] = r - 1
            cur = None
        else:
            cur['rows'].append(r)
if cur:
    cur['r1'] = cs.max_row

RA = re.compile(r'^\(牆面描繪 ([\d.]+)(?: \+ 柱位包覆 ([\d.]+))?\)(.*?) × 高([\d.]+)(.*)$')
RAF = re.compile(r'^=\(([\d.]+)(?:\+([\d.]+))?\)\*([\d.]+)$')
RB = re.compile(r'^牆面描繪 ([\d.]+)(?: \+ 柱位包覆 ([\d.]+))?$')
RBF = re.compile(r'^=([\d.]+)(?:\+([\d.]+))?$')

# 拆分項目的房間資料：{no: [ {fl, rid, nm, a, b, h, mid, hn, af, bf, hf} ]}
SP = {}
for b in blocks:
    if b['no'] not in SPLIT:
        continue
    lst = []
    for r in b['rows']:
        fl, rid, nm, d, e = [cs.cell(r, c).value for c in range(1, 6)]
        if fl not in FLOORS or not rid or '小計' in str(rid):
            continue
        if b['no'] in (B2S, B2P):
            m, mf = RB.match(d), RBF.match(e)
            assert m and mf, (r, d, e)
            lst.append(dict(fl=fl, rid=str(rid), nm=nm, a=m.group(1), b=m.group(2), af=mf.group(1), bf=mf.group(2), h=None))
        else:
            m, mf = RA.match(d), RAF.match(e)
            assert m and mf, (r, d, e)
            lst.append(dict(fl=fl, rid=str(rid), nm=nm, a=m.group(1), b=m.group(2), mid=m.group(3), h=m.group(4), hn=m.group(5),
                            af=mf.group(1), bf=mf.group(2), hf=mf.group(3)))
            assert float(m.group(4)) == float(mf.group(3))
        assert float(lst[-1]['a']) == float(lst[-1]['af']) and float(lst[-1]['b'] or 0) == float(lst[-1]['bf'] or 0)
    SP[b['no']] = lst


def qty(it, kind):
    v = float(it['af'] if kind == 'wall' else (it['bf'] or 0))
    return v * float(it['hf']) if it['h'] else v


# 各層數量（數值）：與總表公式一致
FLQ = {}
for no in SPLIT:
    for k in KINDS:
        FLQ[(no, k)] = {f: sum(qty(it, k) for it in SP[no] if it['fl'] == f) for f in FLOORS}
FV = {}  # (no, kind) -> {floor: 填報值}
for k in KINDS:
    FV[(W6, k)] = {f: r2(FLQ[(W5, k)][f] * 0.03) for f in FLOORS}
    FV[(W5, k)] = {f: r2(FLQ[(W5, k)][f]) - FV[(W6, k)][f] for f in FLOORS}
    FV[(W11, k)] = dict(FLQ[(W11, k)])
    FV[(B2P, k)] = dict(FLQ[(B2P, k)])
    FV[(B2S, k)] = dict(FLQ[(B2S, k)])

# ---------------------------------------------------------------- 計算式
reset(cs)
o = Out(cs, CS)
cmap = {}  # 舊列 -> 新列（照抄的段落）
sub = {}   # (no, kind) -> {floor: 新小計列}；('tot', no, kind) -> 合計列
intro = CS[0][2][0][0]
intro = intro.replace('W5（刷）與 W6（噴）合併計算，各層再依牆面 3% 刷（W5）、97% 噴（W6）拆分；',
                      'W5（刷）與 W6（噴）合併計算，各層再依 97% 刷（W5）、3% 噴（W6）拆分；W5、W6、W11、B2砂漿、B2批土 牆面與柱位包覆分開計（牆面＝描繪牆面長，柱位＝柱位包覆長），各分兩段；')
assert intro != CS[0][2][0][0]
for r in (1, 2, 3):
    cmap[r] = o.put(r, None if r != 2 else {1: intro})
    if r == 2:
        o.merge('A', 'E')


def ref_remap(v):
    if not (isinstance(v, str) and v.startswith('=')):
        return v
    return re.sub(r'(\$?)E(\$?)(\d+)', lambda m: f'{m.group(1)}E{m.group(2)}{cmap[int(m.group(3))]}', v)


for b in blocks:
    no = b['no']
    if no in SPLIT:
        hdr_row, data_src = b['r0'] + 1, b['rows'][1]
        subsrc = next(r for r in b['rows'] if '小計' in str(CS[0][r][1][0] or ''))
        totsrc = b['r1']
        for k in KINDS:
            t = b['title'].replace('總表依 3% 刷／97% 噴拆分', '總表依 97% 刷／3% 噴拆分')
            assert no != W5 or '97% 刷' in t
            i = t.index('\u3000（')
            t = t[:i] + f'\u3000【{KNAME[k]}】' + t[i:]
            o.put(b['r0'], {1: t}); o.merge('A', 'E')
            o.put(hdr_row)
            subs, fsub = {}, []
            for f in FLOORS:
                its = [it for it in SP[no] if it['fl'] == f and (k == 'wall' or it['bf'])]
                if not its:
                    continue
                first = o.r + 1
                for it in its:
                    if it['h']:
                        num, numf = (it['a'], it['af']) if k == 'wall' else (it['b'], it['bf'])
                        d = f"({'牆面描繪' if k == 'wall' else '柱位包覆'} {num}){it['mid']} × 高{it['h']}{it['hn']}"
                        e = f"=({numf})*{it['hf']}"
                    else:
                        num, numf = (it['a'], it['af']) if k == 'wall' else (it['b'], it['bf'])
                        d = f"{'牆面描繪' if k == 'wall' else '柱位包覆'} {num}"
                        e = f'={numf}'
                    o.put(data_src, {1: f, 2: it['rid'], 3: it['nm'], 4: d, 5: e})
                o.put(subsrc, {1: f, 2: f'{f} 小計', 5: f'=SUM(E{first}:E{o.r})'}); o.merge('B', 'D')
                subs[f] = o.r
            lab = {W5: 'W5+W6 合併', W11: 'W11', B2S: 'B2砂漿', B2P: 'B2批土'}[no]
            o.put(totsrc, {1: f'{lab}（{KNAME[k]}）合計', 5: '=' + '+'.join(f'E{x}' for x in subs.values())}); o.merge('A', 'D')
            sub[(no, k)] = subs
            sub[('tot', no, k)] = o.r
            o.put(3, {})  # 空白列
    elif no == W6:
        o.put(b['r0'], None); o.merge('A', 'E')
        o.put(b['r0'] + 1, {1: 'W6 噴乳化塑膠漆與 W5 合併計算（見上方 W5+W6 合併【牆面】、【柱位包覆】兩段），牆面與柱位分開：各層 W6 噴 = 本層合併量 × 3%，W5 刷 = 本層合併量 − 本層 W6（約 97%）。'}); o.merge('A', 'E')
        for k in KINDS:
            o.put(b['r1'], {1: f'W6（{KNAME[k]}）合計', 5: None}); o.merge('A', 'D')
            sub[('w6tot', k)] = o.r
        o.put(3, {})
    else:
        for r in range(b['r0'], b['r1'] + 2):
            if r not in CS[0]:
                break
            cmap[r] = o.r + 1
            o.put(r, None)

# 照抄段落：公式換算＋合併儲存格
old_merges = [str(m) for m in openpyxl.load_workbook(os.path.join(SRC, '油漆_數量計算表.xlsx'))['計算式'].merged_cells.ranges]
for m in old_merges:
    a, b_ = m.split(':')
    ra, rb = int(re.sub(r'\D', '', a)), int(re.sub(r'\D', '', b_))
    if ra in cmap and ra > 3:
        cs.merge_cells(f"{re.sub(r'[0-9]', '', a)}{cmap[ra]}:{re.sub(r'[0-9]', '', b_)}{cmap[rb]}")
for old, new in cmap.items():
    c = cs.cell(new, 5)
    if not isinstance(c, openpyxl.cell.cell.MergedCell):
        c.value = ref_remap(c.value)
CALC_ROWS = o.r

# ---------------------------------------------------------------- 總表
ZOLD = {}  # no -> 舊列
for r in range(5, 18):
    ZOLD[zs.cell(r, 1).value] = r
ITEMS = []  # (no, kind or None, old_row)
for r in range(5, 18):
    no = zs.cell(r, 1).value
    if no in SPLIT or no == W6:
        for k in KINDS:
            ITEMS.append((no, k, r))
    else:
        ITEMS.append((no, None, r))
N = len(ITEMS)
ZROW = {(no, k): 5 + i for i, (no, k, _) in enumerate(ITEMS)}

reset(zs)
o = Out(zs, ZS)
o.put(1)
o.put(2, {1: '數量連結自「計算式」工作表；單位 m²（踢腳 m）。各項照圖面實際數量填寫，合約數量僅供對照；W5（刷）、W6（噴）於「計算式」合併計算，各層再依 97% 刷、3% 噴拆分。W5、W6、W11、B2砂漿、B2批土 的牆面與柱位包覆分開登記（代號後註「牆」「柱」），合約數量列在「牆」列，為牆＋柱合計。'})
o.put(3); o.put(4)
for i, (no, k, src) in enumerate(ITEMS):
    R = 5 + i
    vals = {1: no, 2: ZS[0][src][1][0], 3: ZS[0][src][2][0], 4: ZS[0][src][3][0]}
    if k:
        vals[2] = f"{vals[2]}（{KTAG[k]}）"
        vals[3] = f"{vals[3]}－{KNAME[k]}"
    for f in FLOORS:
        c = FCOL[f]
        L = GL(c)
        if k is None:
            v = ZS[0][src][c - 1][0]
            vals[c] = re.sub(r"'計算式'!E(\d+)", lambda m: f"'計算式'!E{cmap[int(m.group(1))]}", v) if isinstance(v, str) else v
        else:
            srow = sub.get((W5 if no == W6 else no, k), {}).get(f)
            if srow is None:
                vals[c] = 0
            elif no == W5:
                vals[c] = f"=ROUND('計算式'!E{srow},2)-{L}{ZROW[(W6, k)]}"
            elif no == W6:
                vals[c] = f"=ROUND('計算式'!E{srow}*0.03,2)"
            else:
                vals[c] = f"='計算式'!E{srow}"
    vals[20] = f'=SUM(E{R}:S{R})'
    vals[21] = ZS[0][src][20][0] if k in (None, 'wall') else None
    o.put(src, vals)
o.put(18, {}); o.put(19, {})
o.put(20); o.put(21)
P0 = o.r + 1
for i, (no, k, src) in enumerate(ITEMS):
    R = 5 + i
    vals = {1: no, 2: zs.cell(R, 2).value, 3: zs.cell(R, 3).value, 4: '%'}
    for c in range(5, 20):
        L = GL(c)
        vals[c] = f'=IF($T{R}=0,"",{L}{R}/$T{R})'
    vals[20] = f'=SUM(E{o.r + 1}:S{o.r + 1})'
    o.put(src + 17, vals)
# W6 合計列回填
for k in KINDS:
    cs.cell(sub[('w6tot', k)], 5).value = f"=SUM('總表'!E{ZROW[(W6, k)]}:S{ZROW[(W6, k)]})"

# ---------------------------------------------------------------- 各項各層數值（給分層數量表、施工細項表）
QW = qwb  # 已加門扇分界修正
qs, rs, ns = QW['分層數量表'], QW['房間明細'], QW['計算說明']
QS, RS = snap(qs), snap(rs)
QOLD = {qs.cell(r, 1).value: r for r in range(5, 18)}
VAL, REP = {}, {}  # (no,k) -> {floor: 圖面值}, 填報值
for no, k, src in ITEMS:
    qr = QOLD[no]
    if k is None:
        VAL[(no, k)] = {f: qs.cell(qr, FCOL[f]).value for f in FLOORS}
        REP[(no, k)] = {f: qs.cell(qr + 34, FCOL[f]).value for f in FLOORS}
    else:
        VAL[(no, k)] = {f: r2(FV[(no, k)][f]) if no in (W5, W6) else round(FV[(no, k)][f], 4) for f in FLOORS}
        REP[(no, k)] = dict(VAL[(no, k)])
# 牆＋柱 合計須等於舊表（W5／W6 各層拆分的尾差另報）
CHECK = {}
for no in (W5, W6, W11, B2S, B2P):
    qr = QOLD[{W5: W6, W6: W5}.get(no, no)]   # 來源表的 W5／W6 是舊比例（W5 3%），對調後核對
    for f in FLOORS:
        old = qs.cell(qr, FCOL[f]).value or 0
        new = VAL[(no, 'wall')][f] + VAL[(no, 'col')][f]
        if abs(old - new) > 0.0051:
            CHECK.setdefault(no, []).append((f, old, round(new, 4)))
        assert abs(old - new) < 0.5, (no, f, old, new)

# ---------------------------------------------------------------- 施工細項表
reset(ss)
o = Out(ss, SS)
o.put(1)
o.put(2, {1: SS[0][2][0][0] + ' W5、W6、W11、B2砂漿、B2批土 牆面與柱位包覆分開列。'})
o.put(3, {})
# 舊表樣式來源：標題 4、表頭 5、數量 6、百分比 7、合計 12/13
for no, k, src in ITEMS:
    R = ZROW[(no, k)]
    code, name = zs.cell(R, 2).value, zs.cell(R, 3).value
    unit = '數量(m)' if zs.cell(R, 4).value == 'M' else '數量(m²)'
    o.put(4, {1: f'{no}\u3000{code}\u3000{name}'}); o.merge('A', 'F')
    o.put(5)
    qrows = []
    for f in FLOORS:
        if not VAL[(no, k)][f]:
            continue
        L = GL(FCOL[f])
        r = o.put(6, {1: f, 2: unit, 3: f"='總表'!{L}{R}", 4: f'=C{o.r + 1}', 5: f'=C{o.r + 1}', 6: f'=C{o.r + 1}'})
        o.put(7, {2: '百分比', **{c: f"={GL(c)}{r}/'總表'!T{R}" for c in range(3, 7)}})
        ss.merge_cells(f'A{r}:A{r + 1}')
        qrows.append(r)
    r = o.put(12, {1: '合計', 2: unit, **{c: '=' + '+'.join(f'{GL(c)}{x}' for x in qrows) for c in range(3, 7)}})
    o.put(13, {2: '百分比', **{c: '=' + '+'.join(f'{GL(c)}{x + 1}' for x in qrows) for c in range(3, 7)}})
    ss.merge_cells(f'A{r}:A{r + 1}')
    o.put(14, {})
for m in ('A2:F2',):
    ss.merge_cells(m)

cwb.save(os.path.join(BASE, '油漆_數量計算表.xlsx'))

# ---------------------------------------------------------------- 分層數量表
desc = QS[0][2][0][0]
desc2 = desc.replace('W5（刷）、W6（噴）先合併計算，再依各層牆面 3% 刷、97% 噴拆分。',
                     'W5（刷）、W6（噴）先合併計算，再依各層 97% 刷、3% 噴拆分；W5、W6、W11、B2砂漿、B2批土 牆面與柱位包覆分開列（代號註「牆」「柱」），合約數量與圖面/合約列在「牆」列，以牆＋柱合計比對。')
assert desc2 != desc
reset(qs)
o = Out(qs, QS)
o.put(1); o.put(2, {1: desc2}); o.merge('A', 'V'); o.put(3); o.put(4)
NOFILL = (16, 22)  # B2砂漿 圖面/合約 格：無底色
for i, (no, k, src) in enumerate(ITEMS):
    qr = QOLD[no]
    R = 5 + i
    vals = {c: QS[0][qr][c - 1][0] for c in range(1, 24)}
    vals[2], vals[3] = zs.cell(ZROW[(no, k)], 2).value, zs.cell(ZROW[(no, k)], 3).value
    for f in FLOORS:
        vals[FCOL[f]] = VAL[(no, k)][f]
    vals[20] = f'=SUM(E{R}:S{R})'
    st = None
    if k:
        tw = sum(VAL[(no, 'wall')].values())
        tc = sum(VAL[(no, 'col')].values())
        unit = 'm' if no in (B2S, B2P) else 'm²'
        extra = {W5: '刷 97%', W6: '噴 3%'}.get(no)
        if k == 'wall':
            vals[22] = (tw + tc) / vals[21]
            vals[23] = f"牆面 {tw:,.2f} {unit}＋柱位 {tc:,.2f} {unit}＝{tw + tc:,.2f} {unit}，與合約比對{'（多於合約）' if vals[22] > 1 else '（少於合約）'}" + (f'；各層{extra}' if extra else '') + '，照實際數量填報'
        else:
            vals[21] = vals[22] = None
            vals[23] = '柱位輕隔間包覆外露面；合約數量與比對併上列（牆）' + (f'；各層{extra}' if extra else '')
            st = {22: NOFILL}
    o.put(qr, vals, styles_from=st)
o.put(18, {}); o.put(19, {}); o.put(20); o.put(21)
S2 = o.r + 1
for i, (no, k, src) in enumerate(ITEMS):
    qr = QOLD[no] + 17
    vals = {c: QS[0][qr][c - 1][0] for c in range(1, 24)}
    vals[2], vals[3] = zs.cell(ZROW[(no, k)], 2).value, zs.cell(ZROW[(no, k)], 3).value
    tot = sum(VAL[(no, k)].values())
    for f in FLOORS:
        vals[FCOL[f]] = (VAL[(no, k)][f] / tot) if tot else 0
    vals[20] = f'=SUM(E{o.r + 1}:S{o.r + 1})'
    o.put(qr, vals)
o.put(35, {}); o.put(36, {}); o.put(37); o.put(38)
for i, (no, k, src) in enumerate(ITEMS):
    qr = QOLD[no] + 34
    vals = {c: QS[0][qr][c - 1][0] for c in range(1, 24)}
    vals[2], vals[3] = zs.cell(ZROW[(no, k)], 2).value, zs.cell(ZROW[(no, k)], 3).value
    for f in FLOORS:
        vals[FCOL[f]] = REP[(no, k)][f]
    vals[20] = f'=SUM(E{o.r + 1}:S{o.r + 1})'
    if k == 'col':
        vals[21] = None
    o.put(qr, vals)

# 房間明細：W5+W6合併、W11、B2砂漿、B2批土 各拆牆／柱兩欄
idx = {}
for no in SPLIT:
    for it in SP[no]:
        idx[(no, it['fl'], it['rid'])] = it
rows = RS[0]
OLDW = [c for c in range(1, RS[2] + 1)]
hdr = [v for v, _ in rows[1]]
cq, cr, cs_, ct = hdr.index('W5+W6合併(m²)') + 1, hdr.index('W11(m²)') + 1, hdr.index('B2砂漿(m)') + 1, hdr.index('B2批土(m)') + 1
assert (cq, cr, cs_, ct) == (18, 19, 20, 21)
widths = {GL(c): rs.column_dimensions[GL(c)].width for c in range(1, 22)}
reset(rs)
# 新欄位：1..17 照舊、18 W5+W6牆、19 W5+W6柱、20 W11牆、21 W11柱、22 B2砂漿、23 B2批土牆、24 B2批土柱
NEWCOLS = list(range(1, 18)) + [cq, cq, cr, cr, cs_, cs_, ct, ct]
NEWHDR = {18: 'W5+W6合併-牆(m²)', 19: 'W5+W6合併-柱(m²)', 20: 'W11-牆(m²)', 21: 'W11-柱(m²)', 22: 'B2砂漿-牆(m)', 23: 'B2砂漿-柱(m)', 24: 'B2批土-牆(m)', 25: 'B2批土-柱(m)'}
miss = []
for r in range(1, len(rows) + 1):
    for nc, oc in enumerate(NEWCOLS, 1):
        v, st = rows[r][oc - 1]
        cell = rs.cell(r, nc)
        cell._style = copy.copy(st)
        cell.value = v
    if r == 1:
        for c, t in NEWHDR.items():
            rs.cell(1, c).value = t
        continue
    fl, rid = rows[r][0][0], str(rows[r][2][0])
    for no, oc, c1 in ((W5, cq, 18), (W11, cr, 20), (B2S, cs_, 22), (B2P, ct, 24)):
        old = rows[r][oc - 1][0]
        it = idx.get((no, fl, rid))
        if old in (None, ''):
            rs.cell(r, c1).value = rs.cell(r, c1 + 1).value = None
            assert it is None, (no, fl, rid)
            continue
        assert it is not None, (no, fl, rid, old)
        w, c = round(qty(it, 'wall'), 2), round(qty(it, 'col'), 2)
        assert abs(w + c - old) < 0.06, (no, fl, rid, old, w, c)
        if abs(w + c - old) > 0.005:
            miss.append((no, fl, rid, old, round(w + c, 2)))
        rs.cell(r, c1).value, rs.cell(r, c1 + 1).value = w, (c if it['bf'] else 0)
for c in range(1, 26):
    oc = NEWCOLS[c - 1]
    rs.column_dimensions[GL(c)].width = widths[GL(oc)]
rs.freeze_panes = 'E2'
rs.auto_filter.ref = f'A1:Y{rs.max_row}'

# 計算說明
lines = [ns.cell(r, 1).value for r in range(1, ns.max_row + 1)]
OLDR, NEWR = '再依指示各層牆面約 3% 為刷（W5）、97% 為噴（W6）拆分', '再依指示（2026-12-23）各層約 97% 為刷（W5）、3% 為噴（W6）拆分'
assert sum(OLDR in str(x) for x in lines) == 1
lines = [x.replace(OLDR, NEWR) if isinstance(x, str) else x for x in lines]
add = ('牆面與柱位分開計（2026-12-18 依指示）：W5、W6、W11、B2砂漿、B2批土 各分「牆面」與「柱位包覆」兩列登記，牆面 = 描繪牆面長 × 油漆高度（踢腳為描繪牆面長），'
       '柱位 = 柱位包覆長 × 油漆高度（踢腳為柱位包覆長）；W5 刷 97%／W6 噴 3% 在牆面、柱位各自拆分。W4 沒有柱位包覆（地下室嵌牆壁柱已沿凸出面描成牆面、停車場獨立柱不計），維持一列；B2砂漿 只有 3F 327 會議廳有柱位（3.95 m）。'
       '合約數量只有一個項次，列在「牆」列並以牆＋柱合計比對。房間明細 W5+W6合併、W11、B2砂漿、B2批土 各拆牆／柱兩欄。')
lines.insert(4, add)
lines = [x for x in lines if x is not None]
for r in range(1, ns.max_row + 2):
    ns.cell(r, 1).value = None
st0 = copy.copy(ns.cell(1, 1)._style)
for i, t in enumerate(lines, 1):
    ns.cell(i, 1).value = t
    ns.cell(i, 1)._style = copy.copy(st0)
QW.save(os.path.join(BASE, '油漆_分層數量表.xlsx'))

# ---------------------------------------------------------------- 給圖面用
out = {'items': [], 'rooms': {}}
for no, k, src in ITEMS:
    R = ZROW[(no, k)]
    out['items'].append({'no': no, 'kind': k, 'code': zs.cell(R, 2).value, 'base': ZS[0][src][1][0], 'name': zs.cell(R, 3).value,
                         'unit': zs.cell(R, 4).value, 'val': VAL[(no, k)]})
for no in SPLIT:
    for it in SP[no]:
        out['rooms'].setdefault(it['fl'], {}).setdefault(it['rid'], {})[no] = {'wall': round(qty(it, 'wall'), 2), 'col': round(qty(it, 'col'), 2)}
json.dump(out, open(os.path.join(HERE, 'split.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('items', N, 'calc rows', CALC_ROWS)
for no, v in CHECK.items():
    print('舊分層數量表與計算式差異', no, v)
print('房間明細差異', miss)
for no in SPLIT + (W6,):
    tw, tc = sum(VAL[(no, 'wall')].values()), sum(VAL[(no, 'col')].values())
    print(no, 'wall', round(tw, 2), 'col', round(tc, 2), 'sum', round(tw + tc, 2))
