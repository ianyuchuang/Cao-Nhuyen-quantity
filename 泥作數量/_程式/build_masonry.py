"""泥作數量：1:3 水泥砂漿地坪（F12，與 Epoxy 分開）＋隔音墊 G2 上方砂漿層＋屋突層女兒牆打底 → 泥作_數量計算表.xlsx
用法：python -I build_masonry.py（先跑 build_parapet.py 產生 parapet.json）
地坪房間面積取自 分層數量表_地坪及貼面磚.xlsx「房間明細」（與隔音墊、地坪共用的人工描繪範圍）
"""
import csv, json, os, sys
import openpyxl
from openpyxl.styles import Font, Alignment, PatternFill, Border, Side
from openpyxl.utils import get_column_letter as CL

sys.stdout.reconfigure(encoding='utf-8')
HERE = os.path.dirname(os.path.abspath(__file__))
OD = os.path.dirname(HERE)
ROOT = os.path.dirname(OD)


def ref(name):
    for d in (ROOT, os.path.join(ROOT, 'ZZ - 參考資料')):
        if os.path.exists(os.path.join(d, name)):
            return os.path.join(d, name)
    raise FileNotFoundError(name)


FLOORS = ['B3F', 'B2F', 'B1F', '1F', '2F', '3F', '4F', '5F', '6F', '7F', '8F', '9F', '10F', '11F', '屋突層']
NO_F12 = 'I.甲.壹.六.1.12'
CAT = {  # 裝修表地坪組合 → 泥作分類
    'F12': '粉光完成面', 'F12+G1': '粉光完成面',
    'F2+G1+F12': 'Epoxy 底層砂漿',
    'F12+M3+F18': '屋頂平台底層砂漿', 'F12+M3+F22': '屋頂平台底層砂漿',
}
SUB = [('粉光完成面', '1:3 水泥砂漿粉光為完成面（裝修表 F12、F12+G1）'),
       ('Epoxy 底層砂漿', 'Epoxy 地坪下的砂漿層（裝修表 F2+G1+F12；Epoxy 面層另列 F2）'),
       ('屋頂平台底層砂漿', '屋頂平台磨石子／塑木下的砂漿層（裝修表 F12+M3+F18、F12+M3+F22）')]

KG2 = 'G2 隔音墊上砂漿'  # A13-08 詳圖 07：G2 隔音墊上方水泥砂漿層 35mm，使用位置 317d、333；裝修表沒列 F12，獨立一項、不併入 F12

# ── 資料 ──
wb = openpyxl.load_workbook(ref('分層數量表_地坪及貼面磚.xlsx'), data_only=True)
rooms = [r for r in wb['房間明細'].iter_rows(min_row=2, values_only=True) if r[0]]
f12 = [r for r in rooms if r[6] and 'F12' in str(r[6]).split('、')]
f2 = [r for r in rooms if r[6] and 'F2' in str(r[6]).split('、')]
f3 = sum(r[5] for r in rooms if r[6] and 'F3' in str(r[6]).split('、'))
snd = json.load(open(os.path.join(ROOT, '隔音墊數量', '_程式', 'sound.json'), encoding='utf-8'))
g1 = {(r['floor'], r['room']): r['items']['G1']['qty'] for r in snd['rows'] if 'G1' in r['items']}
g2 = {(r['floor'], r['room']): r['items']['G2']['qty'] for r in snd['rows'] if 'G2' in r['items']}
g2r = [r for r in rooms if (r[0], str(r[2])) in g2]
if len(g2r) != len(g2):
    sys.exit(f'G2 房間對不上地坪主表：{sorted(g2)}')
for r in g2r:
    if 'F12' in str(r[6]).split('、'):
        sys.exit(f'G2 房間已含 F12，會重複計：{r[0]} {r[2]}')
    if abs(g2[(r[0], str(r[2]))] - r[5]) > 0.05:
        sys.exit(f'G2 範圍不一致：{r[0]} {r[2]} 地坪 {r[5]} 隔音墊 {g2[(r[0], str(r[2]))]}')
par = json.load(open(os.path.join(HERE, 'parapet.json'), encoding='utf-8'))
csvq = {}
for r in csv.reader(open(ref('高軟每日施工內容(正式版) - 施工-實際進度 (修訂2版).csv'), encoding='utf-8')):
    if r and r[0].strip().startswith('I.甲'):
        try:
            csvq[r[0].strip()] = float(r[4].replace(',', ''))
        except (ValueError, IndexError):
            pass

for r in f12:
    if r[4] not in CAT:
        sys.exit(f'未分類的 F12 組合：{r[4]}（{r[0]} {r[2]}）')
    if 'G1' in r[4]:
        q = g1.get((r[0], str(r[2])))
        if q is None or abs(q - r[5]) > 0.05:
            sys.exit(f'G1 範圍不一致：{r[0]} {r[2]} 地坪 {r[5]} 隔音墊 {q}')

# ── Excel ──
th = Side(style='thin', color='999999')
BD = Border(left=th, right=th, top=th, bottom=th)
HF = PatternFill('solid', fgColor='DDEBF7')
SF = PatternFill('solid', fgColor='F2F2F2')
B = Font(bold=True)
CEN = Alignment(horizontal='center', vertical='center', wrap_text=True)
out = openpyxl.Workbook()


def header(ws, hdr, widths):
    ws.append(hdr)
    for c in ws[ws.max_row]:
        c.font = B; c.fill = HF; c.border = BD; c.alignment = CEN
    for i, w in enumerate(widths):
        ws.column_dimensions[CL(i + 1)].width = w


def border_row(ws, fill=None, bold=False, fmt=None, c0=1):
    for c in ws[ws.max_row]:
        c.border = BD
        if fill: c.fill = fill
        if bold: c.font = B
        if fmt and c.column >= c0 and c.column <= c0 + len(FLOORS): c.number_format = fmt


# 地坪明細
wd = out.active; wd.title = '地坪明細'
header(wd, ['樓層', '圖號', '房號', '空間名稱', '裝修表地坪', '泥作分類', '面積 (m²)', '範圍來源', '隔音墊面積 (m²)'],
       [8, 11, 9, 20, 15, 16, 11, 16, 14])
for r in sorted(f12, key=lambda r: (FLOORS.index(r[0]), [s for s, _ in SUB].index(CAT[r[4]]))):
    src = '隔音墊 G1 範圍' if 'G1' in r[4] else '裝修表＋地坪描繪'
    wd.append([r[0], r[1], str(r[2]), r[3], r[4], CAT[r[4]], r[5], src, g1.get((r[0], str(r[2])))])
    border_row(wd)
    wd.cell(wd.max_row, 7).number_format = '0.0'
for r in g2r:
    wd.append([r[0], r[1], str(r[2]), r[3], r[4], KG2, r[5], '隔音墊 G2 範圍', g2[(r[0], str(r[2]))]])
    border_row(wd)
    wd.cell(wd.max_row, 7).number_format = '0.0'
nd = wd.max_row

# 女兒牆明細
wp = out.create_sheet('女兒牆明細')
header(wp, ['樓層', '段號', '線段', '位置', '起點 X (cm)', '起點 Y (cm)', '終點 X, Y (cm)', '長度 (m)', '打底高度 (m)', '打底面積 (m²)'],
       [7, 9, 16, 12, 12, 12, 20, 10, 12, 14])
for s in par['rows']:
    wp.append([s['fl'], s['no'], s['run'], s['side'], round(s['a'][0], 1), round(s['a'][1], 1),
               f"{round(s['b'][0], 1)}, {round(s['b'][1], 1)}", s['L'], par['h'], None])
    i = wp.max_row
    wp[f'J{i}'] = f'=H{i}*I{i}'
    border_row(wp)
    wp[f'H{i}'].number_format = '0.00'; wp[f'J{i}'].number_format = '0.00'
np_ = wp.max_row

# 總表
ws = out.create_sheet('總表', 0)
ws.append(['泥作數量（分層）：1:3 水泥砂漿地坪＋隔音墊 G2 上方砂漿層＋屋突層女兒牆打底']); ws['A1'].font = Font(bold=True, size=13)
ws.append(['地坪：裝修表含 F12 的房間；G1+F12 房間沿用隔音墊範圍，其餘照裝修表與地坪描繪範圍。Epoxy（F2、F3）面層不在泥作，見「Epoxy 分開對照」。'
           'G2：A13-08 詳圖 07，隔音墊上方水泥砂漿層 35mm（317d、333），裝修表沒有列 F12，所以獨立列、不併入 F12。'
           '女兒牆：R1F、PRF 女兒牆內緣長度 × 0.45 m，契約無此工項。單位 m²，照圖面實際數量。'])
ws.append([''])
FC = 4  # 第一個樓層欄
hdr = ['項目', '項次', '單位'] + FLOORS + ['合計', '合約', '圖面/合約', '說明']
header(ws, hdr, [40, 16, 6] + [9] * len(FLOORS) + [11, 9, 10, 60])
TC = FC + len(FLOORS)  # 合計欄
fl_col = {f: CL(FC + i) for i, f in enumerate(FLOORS)}


def floor_formula(kind, f, key=None):
    if kind == 'sub':
        return f'=SUMIFS(地坪明細!$G$2:$G${nd},地坪明細!$A$2:$A${nd},"{f}",地坪明細!$F$2:$F${nd},"{key}")'
    if kind == 'par':
        pf = {'屋突層': None}.get(f, 'x')
        if pf == 'x':
            return 0
        # 先依樓層加總長度再乘高度、進位（逐段進位加總會差幾分）
        return '=' + '+'.join(f'ROUND(SUMIFS(女兒牆明細!$H$2:$H${np_},女兒牆明細!$A$2:$A${np_},"{k}")*{par["h"]},2)'
                              for k in ('R1F', 'PRF'))


r0 = ws.max_row + 1  # F12 合計列
ws.append(['一、1:3 水泥砂漿地坪（F12）', NO_F12, 'M2'] + [None] * len(FLOORS) + [None, csvq.get(NO_F12), None,
          '水泥砂漿粉光，F12-地坪1:3水泥砂漿粉光；數量＝下列三類合計'])
for k, (key, desc) in enumerate(SUB):
    ws.append([f'　{k + 1}. {key}', '', 'M2'] + [floor_formula('sub', f, key) for f in FLOORS] + [None, None, None, desc])
for i, f in enumerate(FLOORS):
    c = CL(FC + i)
    ws[f'{c}{r0}'] = f'=SUM({c}{r0 + 1}:{c}{r0 + 3})'
rg = r0 + 4
ws.append(['二、隔音墊 G2 上方砂漿層（35mm）', '（裝修表未列 F12）', 'M2'] + [floor_formula('sub', f, KG2) for f in FLOORS] + [None, None, None,
          'A13-08 詳圖 07，使用位置 317d、333。317d 面材 F6 的契約單價已含 0.035 m³/m² 砂漿；333 的 F20、G2 單價都沒有砂漿'])
rs = r0 + 5
ws.append(['砂漿地坪合計（一＋二）', '', 'M2'] + [f'={CL(FC + i)}{r0}+{CL(FC + i)}{rg}' for i in range(len(FLOORS))] + [None, None, None, ''])
rp = r0 + 6
ws.append(['三、女兒牆打底（屋突層）', '（契約無）', 'M2'] + [floor_formula('par', f) for f in FLOORS] + [None, None, None,
          'R1F 屋突壹層、PRF 屋頂頂層女兒牆內緣長度 × 打底高度 0.45 m（見女兒牆明細與屋突層標註圖）'])
for r in range(r0, rp + 1):
    ws[f'{CL(TC)}{r}'] = f'=SUM({CL(FC)}{r}:{CL(TC - 1)}{r})'
    for c in ws[r]:
        c.border = BD
        if FC <= c.column <= TC: c.number_format = '#,##0.00'
    if r in (r0, rg, rs, rp):
        for c in ws[r]: c.font = B; c.fill = SF
ws[f'{CL(TC + 2)}{r0}'] = f'=IF({CL(TC + 1)}{r0}>0,{CL(TC)}{r0}/{CL(TC + 1)}{r0},"")'
ws[f'{CL(TC + 2)}{r0}'].number_format = '0.0%'
ws[f'{CL(TC + 1)}{r0}'].number_format = '#,##0'
for r in range(r0, rp + 1):
    ws.cell(r, len(hdr)).alignment = Alignment(wrap_text=True, vertical='top')

ws.append([''])
ws.append(['占該項百分比（各層數量 ÷ 該項合計）']); ws.cell(ws.max_row, 1).font = B
header(ws, ['項目', '', ''] + FLOORS + ['合計'], [])
for src in (r0, rg, rp):
    rr = ws.max_row + 1
    ws.append([ws.cell(src, 1).value, '', ''] + [f'=IF(${CL(TC)}${src}>0,{CL(FC + i)}{src}/${CL(TC)}${src},0)'
                                                 for i in range(len(FLOORS))] + [f'=SUM({CL(FC)}{rr}:{CL(TC - 1)}{rr})'])
    for c in ws[rr]:
        c.border = BD
        if FC <= c.column <= TC: c.number_format = '0.0%'
ws.freeze_panes = ws.cell(5, FC)

# Epoxy 分開對照
we = out.create_sheet('Epoxy 分開對照')
we.append(['Epoxy 地坪與砂漿地坪分開：F2+G1+F12 房間同一面積有兩層，Epoxy 面層計入 F2（地坪 EPOXY），下方砂漿層計入泥作 F12；F2 單獨、F3 不含砂漿地坪。'])
we['A1'].font = B
we.append([''])
header(we, ['樓層', '房號', '空間名稱', '裝修表地坪', '面積 (m²)', 'Epoxy F2 計入 (m²)', '泥作 F12 計入 (m²)'], [8, 9, 20, 15, 11, 16, 16])
for r in sorted(f2, key=lambda r: FLOORS.index(r[0])):
    has = 'F12' in str(r[6]).split('、')
    we.append([r[0], str(r[2]), r[3], r[4], r[5], r[5], r[5] if has else 0])
    border_row(we)
ne = we.max_row
we.append(['合計', '', '', '', f'=SUM(E4:E{ne})', f'=SUM(F4:F{ne})', f'=SUM(G4:G{ne})'])
border_row(we, SF, True)
we.append([''])
we.append(['F3（5mm 環氧樹脂砂漿＋金鋼砂耐磨地坪，B3F～B1F 停車場等）', '', '', 'F3', round(f3, 1), '（F3 另列）', 0])
border_row(we)
for row in we.iter_rows(min_row=4):
    for c in row[4:7]:
        c.number_format = '#,##0.0'

out.save(os.path.join(OD, '泥作_數量計算表.xlsx'))

# ── 摘要 ──
tot = {key: {f: 0.0 for f in FLOORS} for key, _ in SUB}
for r in f12:
    tot[CAT[r[4]]][r[0]] += r[5]
for key, _ in SUB:
    print(key, round(sum(tot[key].values()), 1), {f: round(v, 1) for f, v in tot[key].items() if v})
print('F12 合計', round(sum(r[5] for r in f12), 1), '間數', len(f12), '合約', csvq.get(NO_F12))
print('G2 砂漿', {(r[0], str(r[2])): r[5] for r in g2r}, round(sum(r[5] for r in g2r), 1))
pp = sum(s['L'] for s in par['rows'])
print('女兒牆打底', round(pp, 2), 'm', round(pp * par['h'], 2), 'm2')
print('F2 合計', round(sum(r[5] for r in f2), 1), '其中含 F12', round(sum(r[5] for r in f2 if 'F12' in str(r[6])), 1), 'F3', round(f3, 1))
