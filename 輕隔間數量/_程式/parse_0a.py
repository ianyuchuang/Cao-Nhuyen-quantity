"""解析「輕隔間面積.xlsx」（0A 版施工圖面積表，115/7/6）逐房間列 → rooms0a.json"""
import json, re, sys, os, openpyxl
sys.stdout.reconfigure(encoding='utf-8')
SRC = sys.argv[1] if len(sys.argv) > 1 else 'D:/分層數量/磁磚數量/輕隔間面積.xlsx'
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'rooms0a.json')
wf = openpyxl.load_workbook(SRC)
wv = openpyxl.load_workbook(SRC, data_only=True)
rows = []
summary = {}
for name in wf.sheetnames:
    m = re.match(r'\s*(\w+F)\(', name)
    if not m: continue
    fl = m.group(1)
    sf, sv = wf[name], wv[name]
    for hdr in sf.iter_rows():
        for c in hdr:
            if c.value != '空間編號': continue
            r0, c0 = c.row, c.column
            has_open = sf.cell(r0, c0 + 4).value == '門窗開口'
            acol = c0 + 5 if has_open else c0 + 4
            # 樣式名：往上找同欄或 A 欄的「X樣式」
            typ = None
            for rr in range(r0 - 1, 0, -1):
                for cc in (c0, 1):
                    v = sf.cell(rr, cc).value
                    if isinstance(v, str) and re.fullmatch(r'\s*[A-G]\d?樣式\s*', v):
                        typ = v.strip()[:-2]; break
                if typ: break
            rr = r0 + 1
            while True:
                room = sv.cell(rr, c0).value
                dimf = sf.cell(rr, c0 + 2).value
                if room is None or not (isinstance(dimf, str) and dimf.startswith('=')) and not isinstance(dimf, (int, float)):
                    break
                ln = sv.cell(rr, c0 + 2).value
                h = sv.cell(rr, c0 + 3).value
                op = sv.cell(rr, c0 + 4).value if has_open else None
                ar = sv.cell(rr, acol).value
                rows.append({'fl': fl, 'typ': typ, 'room': str(room), 'dims': str(dimf).lstrip('='),
                             'len': ln, 'h': h, 'open': '' if op is None else str(op), 'area': ar,
                             'sheet': name.strip(), 'cell': sf.cell(rr, acol).coordinate})
                rr += 1
# 面積總表上半部（每層每樣式）
st = wv['面積總表 ' if '面積總表 ' in wv.sheetnames else [n for n in wv.sheetnames if n.startswith('面積總表')][0]]
hdr = None
for r in st.iter_rows(values_only=True):
    if r[0] == '項次':
        if hdr is not None: break
        hdr = r; continue
    if hdr and isinstance(r[0], str) and r[0].startswith('I.甲'):
        summary[r[2]] = {hdr[i]: r[i] for i in range(6, len(hdr)) if hdr[i]}
json.dump({'rows': rows, 'summary': summary}, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
# 核對：各層各樣式加總 vs 面積總表
agg = {}
for x in rows:
    agg[(x['fl'], x['typ'])] = agg.get((x['fl'], x['typ']), 0) + (x['area'] or 0)
bad = 0
for typ, d in summary.items():
    for fl, v in d.items():
        a = agg.get((fl, typ), 0)
        if abs((v or 0) - a) > 0.01: print('不符', typ, fl, v, round(a, 4)); bad += 1
print('rows', len(rows), '不符', bad)
