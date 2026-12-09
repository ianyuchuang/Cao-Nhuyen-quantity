"""磁磚 W3 加計廁所 UT 牆（輕隔間 D 樣式設備牆）頂面。
依據：輕隔間施工圖 0A 版（11221204-SWD-13-001-0A版-輕隔間施工圖_地上層.dwg）D 樣式各段長度；
UT 牆深度取平面圖 D 牆寬 0.20 m；兩端頂到外牆或管道間，無外露端面。
UT 正面取代被遮住的原牆面，W3 原「周長×高」已含，不重算。
"""
import os, re, sys, openpyxl
sys.stdout.reconfigure(encoding='utf-8')
DEPTH = 0.20
# 房號 -> (UT 各段長度 m)
UT = {'103': [1.85, 2.15], '104': [0.90, 1.05], '111': [4.98, 2.98], '112': [2.98, 3.21],
      '204': [1.80, 2.00], '205': [2.06], '211': [4.98, 3.01], '212': [3.01, 3.24], '218': [1.68]}
for f in range(3, 12):
    UT[f'{f}11'] = [4.98, 3.01]; UT[f'{f}12'] = [3.01, 3.24]
for r in ('414', '714', '1114'): UT[r] = [1.68]
for r in ('514', '814', '914'): UT[r] = [1.00]

def add(room):
    L = round(sum(UT[room]), 2)
    return L, round(L * DEPTH, 4)

# 1) 數量計算表：計算式 W3 段
p1 = '磁磚數量/貼面磚_數量計算表.xlsx'
wb = openpyxl.load_workbook(p1)
ws = wb['計算式']
on = False; done = {}
for r in ws.iter_rows():
    v = r[0].value
    if isinstance(v, str) and 'W3-輕隔間' in v: on = True; continue
    if on and isinstance(v, str) and v.startswith('W3 合計'): break
    room = str(r[1].value) if r[1].value is not None else ''
    if on and room in UT and 'UT' not in str(r[3].value):
        L, a = add(room)
        r[3].value = f'{r[3].value} ＋ UT牆頂面{L:g}×{DEPTH:g}'
        r[4].value = f'{r[4].value}+{L:g}*{DEPTH:g}'
        done[room] = a
missing = set(UT) - set(done)
print('計算式 updated', len(done), 'missing', sorted(missing))
wb.save(p1)

# 2) 分層數量表：牆面貼磚明細 + W3 列
p2 = '分層數量表_地坪及貼面磚.xlsx'
if not os.path.exists(p2):  # 根目錄找不到就讀「ZZ - 參考資料/」（含單價的資料、用印圖、DWG 移到那裡，不進 git）
    p2 = os.path.join('ZZ - 參考資料', p2)
wb = openpyxl.load_workbook(p2)
m = wb['牆面貼磚明細']
hdr = [c.value for c in m[1]]
fl_add = {}
for r in m.iter_rows(min_row=2):
    room = str(r[2].value); code = r[4].value
    if code == 'W3' and room in UT and 'UT牆頂面' not in str(r[9].value):
        L, a = add(room)
        r[8].value = round(r[8].value + a, 2)
        r[9].value = f'{r[9].value}；＋UT牆頂面 {L:g}m×{DEPTH:g}m={a:g}m²（輕隔間0A D樣式）'
        fl_add[r[0].value] = fl_add.get(r[0].value, 0) + a
print('明細 updated floors', {k: round(v, 3) for k, v in fl_add.items()})
s = wb['分層數量表']
cols = {}
for c in s[4]:
    if isinstance(c.value, str): cols[c.value.split('\n')[0]] = c.column
for r in s.iter_rows(min_row=5, max_row=40):
    if r[1].value == 'W3':
        for fl, a in fl_add.items():
            cell = s.cell(row=r[0].row, column=cols[fl])
            cell.value = round(cell.value + a, 1)
        print('W3 row', [c.value for c in r[5:22]])
        break
wb.save(p2)
print('total add', round(sum(fl_add.values()), 3))
