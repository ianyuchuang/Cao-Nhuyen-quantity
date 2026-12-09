"""輕隔間（隔間及小室 TYPE A1/A2/B/C1/C2/D/F）分層數量 → lp.json（給 xlsx_gen.py 用）

來源：
- rooms0a.json：parse_0a.py 由「輕隔間面積.xlsx」（0A 版施工圖 A10-14 面積總表，115/7/6）逐房間列解析
- D 樣式（設備牆＝廁所 UT 牆）：依 0A 版 DWG 各段長度重建，高度照 xlsx
修正原則（使用者 2026-11-27 指示「以 0A 面積表為準，按 DWG 修正」）：
- 只修明確錯誤：3F C1 高度誤用 2F 的 482；未扣開口但文字與輔助表一致者補扣；3F C1 311~313 扣除額引用錯格
- 其他與文字不符者保留 0A 數值，列入待確認
"""
import csv, json, os, re, sys
import openpyxl
sys.stdout.reconfigure(encoding='utf-8')
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = 'D:/分層數量'


def ref(name):
    """根目錄找不到就讀「ZZ - 參考資料/」（含單價的資料、用印圖、DWG 移到那裡，不進 git）"""
    p = f'{ROOT}/{name}'
    return p if os.path.exists(p) else f'{ROOT}/ZZ - 參考資料/{name}'

FLOORS = ['1F', '2F', '3F', '4F', '5F', '6F', '7F', '8F', '9F', '10F', '11F', '屋突層']
SHEET = {f'{i}F': f'A10-{i:02d}' for i in range(1, 12)}
SHEET['屋突層'] = 'A10-12/13'
FLMAP = {'R1F': '屋突層', 'R2F': '屋突層'}
STD_H = {'1F': 580, '2F': 482, 'R1F': 492, 'R2F': 212}
for i in range(3, 12): STD_H[f'{i}F'] = 402
ITEMS = [('A1', 'I.甲.壹.六.3.1'), ('A2', 'I.甲.壹.六.3.2'), ('B', 'I.甲.壹.六.3.3'), ('C1', 'I.甲.壹.六.3.4'),
         ('C2', 'I.甲.壹.六.3.5'), ('D', 'I.甲.壹.六.3.6'), ('F', 'I.甲.壹.六.3.7')]

# 合約與品名（每日施工內容 CSV）
CSVQ = {}
for r in csv.reader(open(ref('高軟每日施工內容(正式版) - 施工-實際進度 (修訂2版).csv'), encoding='utf-8-sig')):
    no = r[0].strip()
    if no.startswith('I.甲.壹.六.3.'):
        CSVQ[no] = (r[1].strip(), r[2].strip(), float(r[4].replace(',', '')), r[8].strip())

# 房名（地坪房間明細）
NAMES = {}
wb = openpyxl.load_workbook(ref('分層數量表_地坪及貼面磚.xlsx'), read_only=True, data_only=True)
for r in list(wb['房間明細'].iter_rows(values_only=True))[1:]:
    if r[0] and r[2]:
        for rid in re.split(r'[+/]', str(r[2])):
            NAMES.setdefault((r[0], rid.strip()), str(r[3] or '').strip())


def expand(fl, rid):
    """房號群組 → 個別房號：'111112'、'401404405'、'415~420'、'101,105a'、'R101~R106'"""
    out = []
    for part in re.split(r'[,，、]\s*', rid.strip()):
        part = part.strip()
        m = re.fullmatch(r'(R?)(\d+)([a-z]?)~(R?)(\d+)([a-z]?)', part)
        if m and not m.group(3) and not m.group(6):
            a, b = int(m.group(2)), int(m.group(5))
            out += [f'{m.group(1)}{n}' for n in range(a, b + 1)]
            continue
        m = re.fullmatch(r'(\d+)([a-z])~(\d+)?([a-z])', part)
        if m:
            out += [f'{m.group(1)}{chr(c)}' for c in range(ord(m.group(2)), ord(m.group(4)) + 1)]
            continue
        n = 4 if fl in ('10F', '11F') else 3
        if re.fullmatch(r'\d+', part) and len(part) > n and len(part) % n == 0:
            out += [part[i:i + n] for i in range(0, len(part), n)]
            continue
        out.append(part)
    return out


def room_name(fl, rid):
    if rid == '北側':
        return '北側外牆內側'
    fk = FLMAP.get(fl, fl)
    nm = []
    for x in expand(fl, rid):
        v = NAMES.get((fk, x)) or NAMES.get((fk, x.upper()))
        if v and v not in nm: nm.append(v)
    if not nm and (fk, rid) in EXTRA: return EXTRA[(fk, rid)]
    return '、'.join(nm)


EXTRA = {('2F', '225'): '交誼空間'}


d = json.load(open(os.path.join(HERE, 'rooms0a.json'), encoding='utf-8'))
fix_log, pending = [], []
rows = {}  # (floor, room) -> row


def add(fl0, rid, code, qty, t, fx):
    fl = FLMAP.get(fl0, fl0)
    k = (fl, rid)
    if k not in rows:
        rows[k] = {'floor': fl, 'sheet': SHEET[fl], 'room': rid, 'name': room_name(fl0, rid), 'items': {}, 'src': fl0}
    it = rows[k]['items']
    if code in it:  # 同房同樣式多列：相加
        it[code]['qty'] = round(it[code]['qty'] + qty, 4)
        it[code]['t'] += '；' + t
        it[code]['fx'] = f"{it[code]['fx']}+{fx}"
    else:
        it[code] = {'qty': round(qty, 4), 't': t, 'fx': fx}


def ev(s):
    s = (s or '').replace('×', '*')
    return eval(s) if re.fullmatch(r'[\d.*+()\s]+', s or 'x') else None


for x in d['rows']:
    if x['typ'] == 'D':
        continue
    fl, typ, rid = x['fl'], x['typ'], x['room']
    L, H, A = x['len'], x['h'], x['area'] or 0
    ded = round(L * H - A * 1e4, 2)
    tx = ev(x['open'])
    note = ''
    if fl == '3F' and typ == 'C1' and H == 482:
        H = STD_H['3F']
        note = f'高度原誤用 2F 的 482，改 3F 的 402'
        if rid == '311~313':
            ded = tx; note += f'；扣除額原引用錯格（{(L * 482 - A * 1e4) / 1e4:.2f} m²），改照開口文字 {x["open"]}'
        fix_log.append(f'{fl} {typ} {rid}：{note}')
    elif ded == 0 and tx:
        note = f'0A 未扣開口，依開口文字 {x["open"]} 補扣'
        ded = tx
        fix_log.append(f'{fl} {typ} {rid}：{note}（−{tx / 1e4:.2f} m²）')
    elif tx is not None and abs(tx - ded) > 1:
        pending.append(f'{fl} {typ} {rid}：0A 扣除 {ded / 1e4:.4f} m²，開口文字「{x["open"]}」= {tx / 1e4:.4f} m²，保留 0A')
    elif tx is None and ded > 1 and not x['open']:
        pending.append(f'{fl} {typ} {rid}：0A 扣除 {ded / 1e4:.4f} m² 但未寫開口，保留 0A')
    q = (L * H - ded) / 1e4
    dims = x['dims']
    op = f' − 開口 {ded / 1e4:g}' if ded else ''
    t = f'長 {dims} = {L:g} cm × 高 {H:g} cm{op}' + (f'（{note}）' if note else '')
    fx = f'({L:g}*{H:g}-{ded:g})/10000' if ded else f'{L:g}*{H:g}/10000'
    add(fl, rid, typ, q, t, fx)

# D 樣式：DWG 各段長度（cm）、高度照 0A xlsx（cm）
DSEG = {('1F', '103'): [(185, 140), (215, 140)], ('1F', '104'): [(90, 140), (105, 140)],
        ('1F', '111'): [(498, 120), (298, 120)], ('1F', '112'): [(298, 140), (321, 140)],
        ('2F', '204'): [(180, 140), (200, 140)], ('2F', '205'): [(206, 140)],
        ('2F', '211'): [(498, 120), (301, 120)], ('2F', '212'): [(301, 120), (324, 140)],
        ('2F', '218'): [(168, 140)], ('2F', '224a'): [(394, 140), (118, 140)], ('2F', '224b'): [(141, 140), (70, 50)]}
for i in range(3, 12):
    DSEG[(f'{i}F', f'{i}11')] = [(498, 120), (301, 120)]
    DSEG[(f'{i}F', f'{i}12')] = [(301, 120), (324, 140)]
for f in ('4F', '7F', '11F'): DSEG[(f, f'{f[:-1]}14')] = [(168, 140)]
for f in ('5F', '8F', '9F'): DSEG[(f, f'{f[:-1]}14')] = [(100, 140)]
for (fl, rid), segs in DSEG.items():
    q = sum(a * b for a, b in segs) / 1e4
    t = '設備牆（UT 牆）' + ' ＋ '.join(f'{a:g}×{b:g}' for a, b in segs) + ' cm'
    fx = '(' + '+'.join(f'{a:g}*{b:g}' for a, b in segs) + ')/10000'
    add(fl, rid, 'D', q, t, fx)
    if re.fullmatch(r'\d{1,2}1[12]', rid):  # x11 女廁、x12 男廁（5F/7F/8F 地坪表合列「女廁+男廁」）
        rows[(fl, rid)]['name'] = '女廁' if rid.endswith('11') else '男廁'
old_d = {}
for x in d['rows']:
    if x['typ'] == 'D': old_d[x['fl']] = old_d.get(x['fl'], 0) + (x['area'] or 0)

# 組 items
items = []
for code, key in ITEMS:
    name, unit, contract, rate = CSVQ[key]
    base = {f: 0.0 for f in FLOORS}
    for r in rows.values():
        if code in r['items']: base[r['floor']] += r['items'][code]['qty']
    base = {f: round(v, 4) for f, v in base.items()}
    tot = round(sum(base.values()), 4)
    items.append({'code': code, 'key': key, 'name': name, 'unit': unit, 'contract': contract, 'rate': rate,
                  'basis': 'net', 'desc': '', 'base': base, 'net_total': tot, 'owner': dict(base),
                  'ratio': tot / contract if contract else None})
order = {f: i for i, f in enumerate(FLOORS)}
rl = sorted(rows.values(), key=lambda r: (order[r['floor']], r['src'], r['room']))
for r in rl:
    r['types'] = '、'.join(c for c, _ in ITEMS if c in r['items'])
    if not r['name']:
        r['name'] = '管道間' if set(r['items']) <= {'C1', 'C2'} else '（無地坪裝修編號）'
json.dump({'floors': FLOORS, 'items': items, 'rows': rl, 'pending': pending, 'fixes': fix_log,
           'old_d': old_d, 'summary0a': d['summary']}, open(os.path.join(HERE, 'lp.json'), 'w', encoding='utf-8'),
          ensure_ascii=False, indent=1)
for it in items:
    print(it['code'], round(it['net_total'], 2), '合約', it['contract'], f"{it['ratio']:.1%}", {f: round(v, 2) for f, v in it['base'].items() if v})
print('rows', len(rl), 'fixes', len(fix_log), 'pending', len(pending))
for f in fix_log: print('FIX', f)
noname = [(r['floor'], r['room']) for r in rl if not r['name']]
print('無房名', noname)
