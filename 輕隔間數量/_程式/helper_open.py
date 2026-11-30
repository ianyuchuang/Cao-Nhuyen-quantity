"""從 0A 面積表右側輔助表（表頭＝房號，其下門窗編號→開口表面積）取每間房應扣開口。"""
import json, re, sys, os, openpyxl
sys.stdout.reconfigure(encoding='utf-8')
SRC = sys.argv[1]
HERE = os.path.dirname(os.path.abspath(__file__))
d = json.load(open(os.path.join(HERE, 'rooms0a.json'), encoding='utf-8'))
wv = openpyxl.load_workbook(SRC, data_only=True)
op = {}
for r in wv['開口'].iter_rows(min_row=2, values_only=True):
    if r[0]: op[str(r[0]).strip()] = (r[1], r[2])
res = {}
for sheet in sorted(set(x['sheet'] for x in d['rows'])):
    ws = [wv[n] for n in wv.sheetnames if n.strip() == sheet][0]
    rooms = {x['room'] for x in d['rows'] if x['sheet'] == sheet}
    # 表格範圍：主表 A~F 以外的欄
    for col in range(7, ws.max_column + 1):
        cur = None
        for row in range(1, ws.max_row + 1):
            v = ws.cell(row, col).value
            if v is None: continue
            s = str(v).strip()
            if s in rooms and ws.cell(row, col + 1).value is None:
                cur = (s, row, col); res.setdefault((sheet, s, row), {'codes': [], 'sum': 0}); continue
            if cur and s in op:
                val = ws.cell(row, col + 2).value
                if not isinstance(val, (int, float)): val = op[s][1]
                b = res[(sheet, cur[0], cur[1])]; b['codes'].append(f'{s}({op[s][0]})'); b['sum'] += val
            elif cur and isinstance(v, str) and s not in op and not s.startswith('='):
                cur = None
out = {}
for (sheet, room, row), b in res.items():
    out.setdefault(f'{sheet}|{room}', []).append({'row': row, 'codes': b['codes'], 'sum': b['sum']})
json.dump(out, open(os.path.join(HERE, 'helper_open.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
# 比對
n = agree = 0
for x in d['rows']:
    if x['typ'] == 'D': continue
    k = f"{x['sheet']}|{x['room']}"
    ded = x['len'] * x['h'] - (x['area'] or 0) * 1e4
    o = x['open']
    tx = eval(o) if re.fullmatch(r'[\d.*+()\s]+', o or 'x') else None
    bl = [b['sum'] for b in out.get(k, [])]
    hs = bl[0] if len(bl) == 1 else (None if not bl else bl)
    n += 1
    ok = hs is not None and not isinstance(hs, list) and abs(hs - ded) < 1
    agree += ok
    if not ok or (tx is not None and abs(tx - ded) > 1):
        print(x['fl'], x['typ'], x['room'], 'ded', round(ded), 'text', tx, 'helper', hs, out.get(k, [{}])[0].get('codes') if len(bl) == 1 else '')
print('rows', n, 'helper==ded', agree)
