# 房間圖面：各網站房間 → 工項分層數量圖的裁切範圍（外擴到房間外側的 X／Y 軸線再留一點）＋格線
# 產出 W1 - 進度登記網站/web/plans/index.js（window.PLANS）與 plans/<圖>/<列>_<欄>.webp 圖塊（只存用得到的）
import json, re, sys, os, shutil, collections
import numpy as np, openpyxl
from PIL import Image
from scipy import ndimage as ndi
from common import *
sys.stdout.reconfigure(encoding='utf-8')
Image.MAX_IMAGE_PIXELS = None
OUT = ROOT + 'W1 - 進度登記網站/web/plans/'
TILE = 512
CAL = json.load(open(WORK + 'calib.json', encoding='utf-8'))
CAL.update({k.replace('_實際數量.png', s): v for k, v in CAL.items() if '油漆數量' in k for s in ('_實際數量_牆面.png', '_實際數量_柱位.png')})  # 油漆牆面、柱位圖沿用原圖校正
COL_SUF = '|柱'   # 油漆柱位包覆的房間ID（build_sheet.py）：範圍同牆面房間，底圖改柱位包覆圖
col_img = lambda p: p.replace('_實際數量_牆面.png', '_實際數量_柱位.png') if p else p
G = grids(); R = rooms()
IMG_KEY = {'磁磚數量': 'tile', '天然石材數量': 'stone', '塑木地板數量': 'wpc', '高架地板數量': 'raised', '天花板數量': 'ceil',
           '油漆數量': 'paint', '防水數量': 'wp', '門窗數量': 'door', '防水閘門數量': 'gate', '欄杆數量': 'rail',
           '隔音墊數量': 'sound', '輕隔間數量': 'lp'}
ELEV = {'北南': ROOT + '天然石材數量/立面/立面_北向南向_實際數量.png', '東西': ROOT + '天然石材數量/立面/立面_東向西向_實際數量.png'}
# 有「面積色塊」的工項：用來找房間範圍
FILL_CATS = ['天花板', '隔音墊', '貼面磚', '防水', '油漆', '天然石材（地坪）', '塑木地板', '高架地板']

def img_id(p):
    rel = os.path.relpath(p, ROOT).replace('\\', '/')
    if '/立面/' in rel: return 'elev-' + ('ns' if '北向南向' in rel else 'ew')
    d, sub, fn = rel.split('/')[:3]
    k = IMG_KEY[d] + ('w' if '立面石材' in fn else '') + ('c' if '_柱位' in fn else '')   # 油漆柱位包覆圖另一組圖塊
    f = fn.split('_')[0]
    return f'{k}-{f}'.replace('屋突層', 'R')

d2p = lambda t, X, Y: (t['ax'] * X + t['bx'], t['ay'] * Y + t['by'])
p2d = lambda t, x, y: ((x - t['bx']) / t['ax'], (y - t['by']) / t['ay'])

# ---------- 1. 房間範圍（DWG cm）：在各「色塊」圖中，取房號點所在的色塊連通區 ----------
def fill_labels(p):
    """房間色塊連通區：依顏色分開連通，粗的深色外框是邊界；房內套色後變深色的細線、文字（≤2 像素）可穿過。
    （舊做法把所有有色像素一起連通，同色相鄰房間、外框相碰的不同色房間都會併成一大塊）"""
    a = np.asarray(Image.open(p).convert('RGB')).astype(np.int32)
    mx, mn = a.max(2), a.min(2)
    col = (mx - mn) > 45
    m = col & (mn >= 100)                       # 淺色填色
    dark = col & (mn < 100)                     # 深色（外框、套色後的線條文字）
    thin = dark & ~ndi.binary_opening(dark, structure=np.ones((3, 3)))
    key = (a[..., 0] << 16) | (a[..., 1] << 8) | a[..., 2]
    cols, inv, n = np.unique(key[m], return_inverse=True, return_counts=True)
    lab = np.zeros(m.shape, np.int32)
    ys, xs = np.nonzero(m)
    off = 0
    for ci in np.nonzero(n >= 2000)[0]:   # 主要填色（反鋸齒的雜色略過）
        mm = thin.copy(); sel = inv == ci; mm[ys[sel], xs[sel]] = True
        l, k = ndi.label(mm)               # 4 連通：斜角不穿過外框
        own = np.zeros(mm.shape, bool); own[ys[sel], xs[sel]] = True
        lab[own] = l[own] + off; off += k  # 只標填色像素（細線屬於多色，不標）
    return lab, ndi.find_objects(lab), np.bincount(lab.ravel())

def fill_boxes():
    cand = collections.defaultdict(list)   # (fl, 房號) → [(x0,y0,x1,y1, m²)]
    for fl in FLOORS:
        tags = R.get(fl, [])
        if not tags: continue
        for cat in FILL_CATS:
            p = image_of(cat, fl)
            if not p or p not in CAL: continue
            t = CAL[p]
            lab, objs, cnt = fill_labels(p)
            H, W = lab.shape
            for nm, (X, Y) in tags:
                x, y = d2p(t, X, Y); x, y = int(round(x)), int(round(y))
                if not (0 <= x < W and 0 <= y < H): continue
                for r in (6, 15, 30):   # 房號點落在文字／線上時，逐步放大找最近的填色
                    win = lab[max(0, y - r):y + r + 1, max(0, x - r):x + r + 1].ravel()
                    win = win[win > 0]
                    if len(win): break
                if not len(win): continue
                k = np.bincount(win).argmax()
                sl = objs[k - 1]
                px2m = 1 / (t['ax'] * abs(t['ay'])) / 1e4
                X0, Y1 = p2d(t, sl[1].start, sl[0].start); X1, Y0 = p2d(t, sl[1].stop, sl[0].stop)
                cand[(fl, nm)].append((X0, Y0, X1, Y1, cnt[k] * px2m, cat))
        print('色塊', fl, sum(1 for k in cand if k[0] == fl), '/', len(tags))
    return dict(cand)

def pick_boxes(cand):
    box = {}
    for k, cs in cand.items():
        cs = [c for c in cs if c[4] >= 1.0]
        if not cs: continue
        cs.sort(key=lambda c: (c[2] - c[0]) * (c[3] - c[1]))
        pick = None
        for c in cs:   # 最小、且另一張圖有幾乎相同範圍者（共用房間多邊形）
            if any(o is not c and max(abs(o[i] - c[i]) for i in range(4)) < 60 for o in cs): pick = c; break
        box[k] = (pick or cs[0])[:4]
    return box

# ---------- 2. 網站房間 ----------
def web_rooms():
    wb = openpyxl.load_workbook(ROOT + 'W2 - 進度登記網站規劃/_程式/工項進度登記_匯入.xlsx', read_only=True)
    out = {}
    for r in list(wb['位置'].iter_rows(values_only=True))[1:]:
        cat, fl, rid, nm, kind, room = r[3], r[5], str(r[6]), str(r[7] or ''), r[8], r[11]
        if not room or room in out: continue
        seg = room.split('|')
        out[room] = dict(cat=cat, fl=fl, rid=seg[2] if kind == '單樘' else rid, nm=nm, kind=kind)
    return out

TOK = re.compile(r'[A-Z]{0,2}\d+[a-z]?')
def tags_in(rid, names):
    """房間ID 字串 → DWG 房號（處理 + , / ~ 與連寫 207209）"""
    s = rid.replace('～', '~')
    ms = list(TOK.finditer(s))
    got = []
    def add(x):
        if x in names and x not in got: got.append(x)
    for i, m in enumerate(ms):
        tk = m.group()
        if tk in names: add(tk)
        elif tk.isdigit() and len(tk) > 4:
            for L in (3, 4):
                if len(tk) % L == 0 and all(tk[j:j + L] in names for j in range(0, len(tk), L)):
                    for j in range(0, len(tk), L): add(tk[j:j + L])
                    break
        if i + 1 < len(ms) and s[m.end():ms[i + 1].start()].strip() == '~':
            a, b = tk, ms[i + 1].group()
            ra, rb = re.match(r'([A-Z]*)(\d+)([a-z]?)', a), re.match(r'([A-Z]*)(\d+)([a-z]?)', b)
            if ra.group(3) and rb.group(3) and ra.group(2) == rb.group(2):
                for c in range(ord(ra.group(3)), ord(rb.group(3)) + 1): add(ra.group(1) + ra.group(2) + chr(c))
            elif not ra.group(3) and not rb.group(3):
                for v in range(int(ra.group(2)), int(rb.group(2)) + 1): add(ra.group(1) + str(v))
    return got

OVR = {k: v for k, v in json.load(open(os.path.join(HERE, 'overrides.json'), encoding='utf-8')).items() if not k.startswith('_')} \
    if os.path.exists(os.path.join(HERE, 'overrides.json')) else {}

def grid_box(F, s):
    """'X6~X7,Y5~Y6'（可加位移 cm：'X4-180~X9a,Y4+50~Y6'）→ DWG 範圍 (x0, y0, x1, y1)"""
    gx = dict(G[F]['X']); gy = dict(G[F]['Y'])
    def one(tok, g):
        m = re.fullmatch(r'([XY]\d+a?)([+-]\d+)?', tok.strip())
        if not m or m.group(1) not in g: raise ValueError(f'{F} 沒有軸線 {tok}')
        return g[m.group(1)] + int(m.group(2) or 0)
    sx, sy = s.split(',')
    xs = [one(t, gx) for t in sx.split('~')]; ys = [one(t, gy) for t in sy.split('~')]
    return (min(xs), min(ys), max(xs), max(ys))

def main():
    import pickle
    cache = WORK + 'boxes.pkl'
    if os.path.exists(cache) and os.path.getmtime(cache) > os.path.getmtime(WORK + 'calib.json'): box = pickle.load(open(cache, 'rb'))
    else: box = fill_boxes(); pickle.dump(box, open(cache, 'wb'))
    CAND = box; box = pick_boxes(box)
    WR = web_rooms()
    def inside(f, p):
        gx = [v for _, v in G[f]['X']]; gy = [v for _, v in G[f]['Y']]
        return min(gx) - 600 <= p[0] <= max(gx) + 600 and min(gy) - 600 <= p[1] <= max(gy) + 600
    tagpt = {}
    for fl, L in R.items():          # 同名房號有多個時（DWG 遠處另有複本），取落在格線範圍內者
        for n, p in L:
            if (fl, n) not in tagpt or (inside(fl, p) and not inside(fl, tagpt[(fl, n)])): tagpt[(fl, n)] = p
    names = {fl: {n for n, _ in L} for fl, L in R.items()}
    need = collections.defaultdict(set)   # 圖 → 需要的圖塊
    imgs = {}                             # 圖 id → [寬, 高, 路徑]
    rooms_out = {}; floors_out = {}; meta = {}; stat = collections.Counter(); miss = []

    # 該層圖上實際有的軸線＝同層各圖偵測到的聯集（輕隔間圖由 DWG 繪製、沒有偵測，用聯集）
    seen = collections.defaultdict(lambda: (set(), set()))
    for t in CAL.values():
        seen[t['fl']][0].update(t.get('gx') or []); seen[t['fl']][1].update(t.get('gy') or [])
    def present(fl, t):
        gx, gy = seen[fl]
        gx = gx or [l for l, _ in G[fl]['X']]; gy = gy or [l for l, _ in G[fl]['Y']]
        return [(l, v) for l, v in G[fl]['X'] if l in gx], [(l, v) for l, v in G[fl]['Y'] if l in gy]

    def crop_px(p, fl, bb, whole=False):
        t = CAL[p]; W, H = Image.open(p).size
        GX, GY = present(fl, t)
        if whole:
            X0, X1 = GX[0][1] - 700, GX[-1][1] + 700; Y0, Y1 = GY[0][1] - 700, GY[-1][1] + 700
        else:
            X0, Y0, X1, Y1 = bb
            X0 = max([v for _, v in GX if v <= X0 + 15], default=X0); X1 = min([v for _, v in GX if v >= X1 - 15], default=X1)
            Y0 = max([v for _, v in GY if v <= Y0 + 15], default=Y0); Y1 = min([v for _, v in GY if v >= Y1 - 15], default=Y1)
            pad = 160
            X0 -= pad; X1 += pad; Y0 -= pad; Y1 += pad
            if X1 - X0 < 900: c = (X0 + X1) / 2; X0, X1 = c - 450, c + 450
            if Y1 - Y0 < 900: c = (Y0 + Y1) / 2; Y0, Y1 = c - 450, c + 450
        x0, y0 = d2p(t, X0, Y1); x1, y1 = d2p(t, X1, Y0)
        x0, y0, x1, y1 = max(0, int(x0)), max(0, int(y0)), min(W, int(x1 + 1)), min(H, int(y1 + 1))
        gl = [[l, 0, round(d2p(t, v, 0)[0], 1)] for l, v in GX if x0 <= d2p(t, v, 0)[0] <= x1] + \
             [[l, 1, round(d2p(t, 0, v)[1], 1)] for l, v in GY if y0 <= d2p(t, 0, v)[1] <= y1]
        hl = None
        if not whole:
            a, b = d2p(t, bb[0], bb[3]); c, d = d2p(t, bb[2], bb[1]); hl = [round(a), round(b), round(c), round(d)]
        iid = img_id(p); imgs[iid] = [W, H, p]
        for ty in range(y0 // TILE, (y1 - 1) // TILE + 1):
            for tx in range(x0 // TILE, (x1 - 1) // TILE + 1): need[iid].add((tx, ty))
        return [iid, x0, y0, x1, y1, gl, hl]

    for key, w in WR.items():
        cat, fl = w['cat'], w['fl']
        if cat == '天然石材（立面）' and '立面' in w['rid']:
            p = ELEV['北南' if w['rid'][0] in '南北' else '東西']
            W, H = Image.open(p).size; iid = img_id(p); imgs[iid] = [W, H, p]
            for ty in range(0, (H - 1) // TILE + 1):
                for tx in range(0, (W - 1) // TILE + 1): need[iid].add((tx, ty))
            rooms_out[key] = [iid, 0, 0, W, H, [], None]; stat['立面圖'] += 1; continue
        fls = ['RF1', 'RF2'] if fl == '屋突層' else [fl]
        tg = []; F = fls[0]
        def near(f, n):   # 房號在該層軸線範圍 6 m 內（屋突貳層 RT02 在另一張平面，排除）
            return inside(f, tagpt[(f, n)])
        for f in fls:
            tt = [n for n in tags_in(w['rid'], names.get(f, set())) if near(f, n)]
            if tt: tg, F = tt, f; break
        isCol = key.endswith(COL_SUF); okey = key[:-len(COL_SUF)] if isCol else key
        img = (lambda c, f: col_img(image_of(c, f))) if isCol else image_of
        p = img(cat, F)
        if not p or p not in CAL: miss.append((key, '無圖或未校正')); continue
        bb = None
        if okey in OVR:   # 人工覆寫（overrides.json）；柱位房間沿用牆面房間的覆寫
            o = OVR[okey]
            if o.get('floor'): F = o['floor']; p = img(cat, F)
            if o.get('whole'):
                rooms_out[key] = crop_px(p, F, None, whole=True); stat['覆寫整層'] += 1; continue
            bb = grid_box(F, o['box']); stat['覆寫'] += 1
        elif tg:
            bs = []
            for n in tg:
                if (F, n) in box: bs.append(box[(F, n)]); stat['色塊範圍'] += 1
                else:
                    X, Y = tagpt[(F, n)]; bs.append((X - 350, Y - 350, X + 350, Y + 350)); stat['房號點±3.5m'] += 1
            bb = (min(b[0] for b in bs), min(b[1] for b in bs), max(b[2] for b in bs), max(b[3] for b in bs))
        else:
            gx = {l: v for l, v in G[F]['X']}; gy = {l: v for l, v in G[F]['Y']}
            lx = [gx[l] for l in re.findall(r'X\d+a?', w['nm']) if l in gx]; ly = [gy[l] for l in re.findall(r'Y\d+', w['nm']) if l in gy]
            if lx and ly:
                bb = (min(lx) - (300 if len(lx) == 1 else 0), min(ly) - 300, max(lx) + (300 if len(lx) == 1 else 0), max(ly) + 300); stat['說明格線'] += 1
        meta[key] = dict(F=F, tags=tg, bb=bb, nm=w['nm'], rid=w['rid'], ovr=okey in OVR)
        if bb: rooms_out[key] = crop_px(p, F, bb)
        else:
            rooms_out[key] = crop_px(p, F, None, whole=True); stat['整層'] += 1; miss.append((key, '整層'))
    # 每個工項樓層的整層圖（網站有、索引沒有的房間用）
    for key, w in WR.items():
        cat, fl = w['cat'], w['fl']; k = f'{cat}|{fl}'
        if k in floors_out: continue
        F = 'RF1' if fl == '屋突層' else fl
        p = image_of(cat, F) if F in FLOORS else None
        if p and p in CAL: floors_out[k] = crop_px(p, F, None, whole=True)
    print(stat); print('整層或缺圖', len(miss))
    for m in miss: print('  ', m)
    if '--no-tiles' in sys.argv:   # 只算範圍（檢查用）：寫 _work/index.json，不動 web/plans
        json.dump({'imgs': {k: v for k, v in imgs.items()}, 'rooms': rooms_out, 'floors': floors_out, 'meta': meta}, open(WORK + 'index.json', 'w', encoding='utf-8'), ensure_ascii=False)
        return
    # ---------- 3. 圖塊 ----------
    if os.path.isdir(OUT): shutil.rmtree(OUT)
    os.makedirs(OUT)
    tot = 0
    for iid, ts in need.items():
        W, H, p = imgs[iid]
        im = Image.open(p).convert('RGB'); os.makedirs(OUT + iid)
        for tx, ty in ts:
            fn = f'{OUT}{iid}/{ty}_{tx}.webp'
            im.crop((tx * TILE, ty * TILE, min(W, tx * TILE + TILE), min(H, ty * TILE + TILE))).save(fn, 'WEBP', quality=70, method=6)
            tot += os.path.getsize(fn)
    print('圖', len(need), '圖塊', sum(len(v) for v in need.values()), f'{tot / 1e6:.1f} MB')
    data = {'tile': TILE, 'imgs': {k: v[:2] for k, v in imgs.items()}, 'rooms': rooms_out, 'floors': floors_out}
    s = json.dumps(data, ensure_ascii=False, separators=(',', ':'))
    open(OUT + 'index.js', 'w', encoding='utf-8').write('/* 房間圖面索引（W2 - 進度登記網站規劃/_程式/房間圖面/build.py 產生） */\nwindow.PLANS=' + s + ';\n')
    print('index.js', len(s.encode()) // 1024, 'KB')

if __name__ == '__main__':
    main()
