# 房間圖面：共用設定（DWG 格線、房號、各工項圖檔）
import os, pickle, re, json, glob
ROOT = 'D:/分層數量/'
HERE = os.path.dirname(os.path.abspath(__file__))
# 工作資料夾（plan.dxf、中間檔；不進 git）
WORK = os.environ.get('PLAN_WORK', os.path.join(HERE, '_work')) + '/'
FLOORS = ['B3F', 'B2F', 'B1F', '1F', '2F', '3F', '4F', '5F', '6F', '7F', '8F', '9F', '10F', '11F', 'RF1', 'RF2']
WEBFL = lambda f: '屋突層' if f.startswith('RF') else f

def band(y):
    """DWG y 座標 → 樓層（同 門窗房號/common.py）"""
    if y < -25000: return 'B3F' if y > -38000 else None
    if y < -15000: return 'B2F'
    if y < -5000: return 'B1F'
    if 49000 <= y < 59500: return '6F'
    if 59500 <= y < 65000: return '7F'
    n = int((y + 5000) // 10000) + 1
    if n <= 11: return f'{n}F'
    if n == 12: return 'RF1'
    if n == 13: return 'RF2'
    return None

# 各層格線圖塊（DWG 缺圖塊定義的樓層借用同型樓層，再位移）
GRID_SRC = {'B3F': ('GRID-B2F-BF-240818(結構南移12cm)', (-320.0, -33034.286)),
            'B2F': ('GRID-B2F-BF-240818(結構南移12cm)', (-320.0, -23334.286)),
            'B1F': ('GRID-B2F-BF-240818(結構南移12cm)', (-320.0, -13334.286)),
            '1F': ('GRID-1F-240317', None), '2F': ('GRID-2F250124', None), '3F': ('GRID-3F-240205', None),
            '4F': ('GRID-4F-240205', None), '5F': ('GRID-5F-240205', None), '6F': ('GRID-6F-240205', None),
            '7F': ('GRID-3F-240205', (4252.6295, 64254.953)), '8F': ('GRID-3F-240205', (4252.6295, 74254.953)),
            '9F': ('GRID-9-11F-240205', (4252.6295, 84254.953)), '10F': ('GRID-9-11F-240205', (4252.6295, 94254.953)),
            '11F': ('GRID-9-11F-240205', (4252.6295, 104254.953)),
            'RF1': ('GRID-3F-240205', (4252.6295, 114254.953)), 'RF2': ('GRID-3F-240205', (4252.6295, 124254.953))}

def grids():
    """樓層 → {'X': [(標號, x)], 'Y': [(標號, y)]}（DWG cm）"""
    g = pickle.load(open(WORK + 'grid2.pkl', 'rb'))
    out = {}
    for fl, (name, ins) in GRID_SRC.items():
        src = g[name]
        ins0, bub = src[0]
        if ins is None:
            # 該樓層自己的圖塊：取 y 落在本層者
            cand = [s for s in src if band(s[0][1] - 1000) == fl or band(s[0][1]) == fl]
            ins0, bub = (cand or src)[0]; ins = ins0
        dx, dy = ins[0] - ins0[0], ins[1] - ins0[1]
        X = sorted({(l, round(p[0] + dx, 1)) for k, l, p in bub if k == 'X'}, key=lambda t: t[1])
        Y = sorted({(l, round(p[1] + dy, 1)) for k, l, p in bub if k == 'Y'}, key=lambda t: t[1])
        out[fl] = {'X': X, 'Y': Y}
    # 屋突貳層：圖上軸線為 X4～X8、Y4a／Y5／Y6（A2-19；Y4a＝Y5 往南 365）
    y6 = dict((l, v) for l, v in out['RF2']['Y'])['Y6']
    out['RF2'] = {'X': [t for t in out['RF2']['X'] if t[0] in ('X4', 'X5', 'X6', 'X7', 'X8')],
                  'Y': [('Y4a', round(y6 - 950, 1)), ('Y5', round(y6 - 585, 1)), ('Y6', y6)]}
    return out

def rooms():
    """樓層 → [(房號, (x, y))]"""
    d = pickle.load(open(WORK + 'dwg2.pkl', 'rb'))
    out = {}
    for n, p in d['room']:
        if not n: continue
        f = band(p[1])
        if f: out.setdefault(f, []).append((n.strip(), p))
    return out

# 網站工項 → 圖檔（{fl}＝樓層資料夾、{f}＝檔名樓層）
CAT_DIR = {'貼面磚': '磁磚數量', '地坪（EPOXY）': '磁磚數量', '泥作': '磁磚數量', '天然石材（地坪）': '天然石材數量',
           '天然石材（立面）': '天然石材數量', '塑木地板': '塑木地板數量', '高架地板': '高架地板數量',
           '天花板': '天花板數量', '油漆': '油漆數量', '防水': '防水數量', '門窗': '門窗數量',
           '防水閘門': '防水閘門數量', '欄杆': '欄杆數量', '隔音墊': '隔音墊數量', '輕隔間': '輕隔間數量'}

def image_of(cat, fl):
    """工項＋樓層（FLOORS 鍵）→ 圖檔路徑或 None"""
    d = ROOT + CAT_DIR[cat]
    if fl.startswith('RF'):
        cands = [f'{d}/屋突層/{fl}_實際數量.png', f'{d}/屋突層/R{fl[2]}F_實際數量.png']
    elif cat == '天然石材（立面）':
        cands = [f'{d}/{fl}/{fl}_立面石材.png']
    else:
        cands = [f'{d}/{fl}/{fl}_實際數量.png']
    # 油漆 2026-12-18 起拆成「_牆面」「_柱位」兩張圖（同尺寸、同位置）：房間圖面用牆面圖（含天花色塊）
    cands += [c.replace('_實際數量.png', '_實際數量_牆面.png') for c in cands]
    for c in cands:
        if os.path.exists(c): return c
    return None
