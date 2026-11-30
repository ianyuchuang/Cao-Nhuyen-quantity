"""W3／W3a 牆面磁磚面積統計及 30×60 磚片數（含損耗）。
來源：磁磚數量/貼面磚_數量計算表.xlsx「計算式」工作表 W3a、W3 段（W3 已含 UT 牆頂面）。
輸出：磁磚數量/W3_W3a_磁磚面積及片數.xlsx（全部用公式，參數可改）。
"""
import re, sys, math, openpyxl
from openpyxl.styles import Font, Alignment, PatternFill, Border, Side
from openpyxl.utils import get_column_letter as L

sys.stdout.reconfigure(encoding='utf-8')
SRC = r'D:\分層數量\磁磚數量\貼面磚_數量計算表.xlsx'
OUT = r'D:\分層數量\磁磚數量\W3_W3a_磁磚面積及片數.xlsx'
FLOORS = ['B3F', 'B2F', 'B1F', '1F', '2F', '3F', '4F', '5F', '6F', '7F', '8F', '9F', '10F', '11F', '屋突層']

src = openpyxl.load_workbook(SRC)['計算式']
pat = re.compile(r'^=([\d.]+)\*([\d.]+)-([\d.]+)\*2\.1(?:\+([\d.]+)\*0\.2)?$')
rows = []  # (code, floor, room, name, perim, h, door, ut)
code = None
for r in src.iter_rows(values_only=True):
    a = r[0]
    if isinstance(a, str) and '貼面磚，W3a-' in a: code = 'W3a'; continue
    if isinstance(a, str) and '貼面磚，W3-' in a: code = 'W3'; continue
    if isinstance(a, str) and a.endswith('合計'): code = None; continue
    if code and isinstance(r[4], str) and r[4].startswith('=') and 'SUM' not in r[4]:
        m = pat.match(r[4])
        assert m, r
        p, h, d, ut = m.groups()
        rows.append((code, a, str(r[1]), r[2], float(p), float(h), float(d), float(ut) if ut else None))
print('rows', len(rows), {c: sum(1 for x in rows if x[0] == c) for c in ('W3a', 'W3')})

wb = openpyxl.Workbook()
thin = Side(style='thin', color='999999')
B = Border(left=thin, right=thin, top=thin, bottom=thin)
HF = PatternFill('solid', fgColor='DDEBF7'); SF = PatternFill('solid', fgColor='F2F2F2'); TF = PatternFill('solid', fgColor='FFF2CC')
bold = Font(bold=True)

def hdr(ws, row, vals):
    for i, v in enumerate(vals, 1):
        c = ws.cell(row, i, v); c.font = bold; c.fill = HF; c.border = B
        c.alignment = Alignment(horizontal='center', vertical='center', wrap_text=True)

# ---------- 總表 ----------
S = wb.active; S.title = '總表'
S['A1'] = '高雄軟體園區第二園區第一棟大樓 — W3／W3a 牆面磁磚面積及 30×60 磚片數'; S['A1'].font = Font(bold=True, size=14)
S['A2'] = '面積來源：貼面磚_數量計算表.xlsx「計算式」（W3 含廁所 UT 牆頂面）；片數 = ROUNDUP(面積 ×(1+損耗率) ÷ 單片面積)。'
S['A4'] = '參數'; S['A4'].font = bold
params = [('磚長(m)', 0.6), ('磚寬(m)', 0.3), ('單片面積(m²)', '=B5*B6'), ('損耗率', 0.1)]
for i, (k, v) in enumerate(params, 5):
    S.cell(i, 1, k).border = B
    c = S.cell(i, 2, v); c.border = B; c.fill = TF
S['B8'].number_format = '0%'; S['B7'].number_format = '0.00'
S['C5'] = '← 參數可改，下方及明細自動重算'

# 一、依項目
S['A10'] = '一、依項目合計'; S['A10'].font = bold
hdr(S, 11, ['代號', '品名', '房間數', '面積(m²)', '含損耗面積(m²)', '30×60 片數'])
items = [('W3a', '貼面磚，W3a-內牆1:3水泥砂漿打底+60*30cm拋光石英磚'), ('W3', '貼面磚，W3-輕隔間(綠建材)貼60x30cm拋光石英磚')]
for i, (cd, nm) in enumerate(items, 12):
    S.cell(i, 1, cd); S.cell(i, 2, nm)
    S.cell(i, 3, f'=COUNTIF(明細!$A:$A,A{i})')
    S.cell(i, 4, f'=SUMIF(明細!$A:$A,A{i},明細!$J:$J)')
    S.cell(i, 5, f'=D{i}*(1+$B$8)')
    S.cell(i, 6, f'=ROUNDUP(E{i}/$B$7,0)')
S['A14'] = '合計'; S['C14'] = '=SUM(C12:C13)'; S['D14'] = '=SUM(D12:D13)'
S['E14'] = '=D14*(1+$B$8)'; S['F14'] = '=ROUNDUP(E14/$B$7,0)'
for r in range(12, 15):
    for c in range(1, 7):
        S.cell(r, c).border = B
        if r == 14: S.cell(r, c).font = bold; S.cell(r, c).fill = SF

# 二、依樓層
S['A16'] = '二、依樓層'; S['A16'].font = bold
hdr(S, 17, ['樓層', 'W3a 面積(m²)', 'W3 面積(m²)', '面積小計(m²)', '含損耗面積(m²)', '30×60 片數'])
used = [f for f in FLOORS if any(x[1] == f for x in rows)]
r0 = 18
for i, f in enumerate(used, r0):
    S.cell(i, 1, f)
    S.cell(i, 2, f'=SUMIFS(明細!$J:$J,明細!$A:$A,"W3a",明細!$B:$B,A{i})')
    S.cell(i, 3, f'=SUMIFS(明細!$J:$J,明細!$A:$A,"W3",明細!$B:$B,A{i})')
    S.cell(i, 4, f'=B{i}+C{i}')
    S.cell(i, 5, f'=D{i}*(1+$B$8)')
    S.cell(i, 6, f'=ROUNDUP(E{i}/$B$7,0)')
rt = r0 + len(used)
S.cell(rt, 1, '合計')
for c in range(2, 7):
    S.cell(rt, c, f'=SUM({L(c)}{r0}:{L(c)}{rt-1})')
for r in range(r0, rt + 1):
    for c in range(1, 7):
        S.cell(r, c).border = B
        if r == rt: S.cell(r, c).font = bold; S.cell(r, c).fill = SF
note = rt + 2
S.cell(note, 1, '說明').font = bold
notes = [
    '1. 面積 = 房間內周長 × 貼磚高度 − 門寬 × 2.1 m；W3 廁所另加 UT 牆頂面（長 × 0.20 m），與「貼面磚_數量計算表」一致。',
    '2. 片數以「面積 × (1+損耗率) ÷ 單片面積」無條件進位；依項目合計的片數以總面積一次進位（叫料用）。',
    '3. 依樓層、明細的片數逐層／逐間各自進位，加總會比一次進位略多，屬正常進位差。',
    '4. 未換算箱數（每箱片數依廠商規格而定）。',
]
for i, t in enumerate(notes, note + 1): S.cell(i, 1, t)
for r in range(12, rt + 1):
    for c in (4, 5): S.cell(r, c).number_format = '#,##0.00'
    S.cell(r, 6).number_format = '#,##0'
for r in range(r0, rt + 1):
    for c in (2, 3): S.cell(r, c).number_format = '#,##0.00'
for c, w in zip('ABCDEF', [12, 52, 14, 14, 16, 14]): S.column_dimensions[c].width = w
S.column_dimensions['B'].width = 52

# ---------- 明細 ----------
D = wb.create_sheet('明細')
hdr(D, 1, ['代號', '樓層', '房號', '空間名稱', '周長(m)', '貼磚高度(m)', '門寬(m)', 'UT牆頂面長(m)', '計算式',
           '面積(m²)', '含損耗面積(m²)', '30×60 片數'])
for i, (cd, f, rm, nm, p, h, d, ut) in enumerate(rows, 2):
    vals = [cd, f, rm, nm, p, h, d, ut]
    for c, v in enumerate(vals, 1): D.cell(i, c, v)
    txt = f'周長{p:g} × 高{h:g} − 門{d:g}×2.1' + (f' ＋ UT牆頂面{ut:g}×0.2' if ut else '')
    D.cell(i, 9, txt)
    D.cell(i, 10, f'=E{i}*F{i}-G{i}*2.1+IF(H{i}="",0,H{i}*0.2)')
    D.cell(i, 11, f'=J{i}*(1+總表!$B$8)')
    D.cell(i, 12, f'=ROUNDUP(K{i}/總表!$B$7,0)')
    for c in range(1, 13): D.cell(i, c).border = B
    for c in (10, 11): D.cell(i, c).number_format = '#,##0.00'
n = len(rows) + 2
D.cell(n, 1, '合計')
for c in (10, 11, 12): D.cell(n, c, f'=SUM({L(c)}2:{L(c)}{n-1})')
for c in range(1, 13):
    D.cell(n, c).border = B; D.cell(n, c).font = bold; D.cell(n, c).fill = SF
for c in (10, 11): D.cell(n, c).number_format = '#,##0.00'
for c, w in zip('ABCDEFGHIJKL', [7, 7, 8, 20, 9, 11, 8, 13, 44, 11, 14, 11]): D.column_dimensions[c].width = w
D.freeze_panes = 'A2'
S.freeze_panes = None

# ---------- 垃圾儲藏室 ----------
G = wb.create_sheet('垃圾儲藏室')
G['A1'] = 'W3／W3a 磁磚 — 垃圾儲藏室統計'; G['A1'].font = Font(bold=True, size=14)
G['A2'] = '由「明細」篩出空間名稱含「垃圾」的房間；磚尺寸與損耗率取「總表」參數。'
hdr(G, 4, ['樓層', '房號', '空間名稱', '代號', '面積(m²)', '含損耗面積(m²)', '30×60 片數'])
gr = [i for i, x in enumerate(rows, 2) if '垃圾' in str(x[3])]
for k, i in enumerate(gr, 5):
    G.cell(k, 1, f'=明細!B{i}'); G.cell(k, 2, f'=明細!C{i}'); G.cell(k, 3, f'=明細!D{i}'); G.cell(k, 4, f'=明細!A{i}')
    G.cell(k, 5, f'=明細!J{i}'); G.cell(k, 6, f'=E{k}*(1+總表!$B$8)'); G.cell(k, 7, f'=ROUNDUP(F{k}/總表!$B$7,0)')
gt = 5 + len(gr)
G.cell(gt, 1, '合計（一次進位）'); G.cell(gt, 3, f'{len(gr)} 間')
G.cell(gt, 5, f'=SUM(E5:E{gt-1})'); G.cell(gt, 6, f'=E{gt}*(1+總表!$B$8)'); G.cell(gt, 7, f'=ROUNDUP(F{gt}/總表!$B$7,0)')
G.cell(gt + 1, 1, '逐間片數加總'); G.cell(gt + 1, 7, f'=SUM(G5:G{gt-1})')
for r in range(5, gt + 2):
    for c in range(1, 8):
        G.cell(r, c).border = B
        if r >= gt: G.cell(r, c).font = bold; G.cell(r, c).fill = SF
    for c in (5, 6): G.cell(r, c).number_format = '#,##0.00'
    G.cell(r, 7).number_format = '#,##0'
G.cell(gt + 3, 1, '說明').font = bold
G.cell(gt + 4, 1, '1. 叫料以「合計（一次進位）」片數為準；逐間各自進位加總會略多，為進位差。')
G.cell(gt + 5, 1, '2. B1F B107 為 W3a（內牆水泥砂漿打底），其餘各層垃圾儲藏間為 W3（輕隔間）。')
for c, w in zip('ABCDEFG', [16, 8, 22, 7, 11, 15, 12]): G.column_dimensions[c].width = w
G.freeze_panes = 'A5'
print('垃圾儲藏室', [(rows[i - 2][1], rows[i - 2][2]) for i in gr])
ga = sum(rows[i - 2][4] * rows[i - 2][5] - rows[i - 2][6] * 2.1 + (rows[i - 2][7] or 0) * 0.2 for i in gr)
print('垃圾 面積', round(ga, 3), '含損耗', round(ga * 1.1, 3), '片數', math.ceil(round(ga * 1.1 / 0.18, 9)))

wb.calculation.fullCalcOnLoad = True
wb.save(OUT)

# ---- Python 驗算 ----
tile = 0.6 * 0.3; loss = 0.1
area = {c: sum(p * h - d * 2.1 + (ut or 0) * 0.2 for cd, _, _, _, p, h, d, ut in rows if cd == c) for c in ('W3a', 'W3')}
tot = sum(area.values())
print({k: round(v, 3) for k, v in area.items()}, 'total', round(tot, 3))
for k, v in list(area.items()) + [('合計', tot)]:
    print(k, '含損耗', round(v * (1 + loss), 3), '片數', math.ceil(round(v * (1 + loss) / tile, 9)))
print('saved', OUT)
