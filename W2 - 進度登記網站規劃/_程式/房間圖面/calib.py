# 各工項各層圖檔 → DWG(cm) 與圖像素的轉換：px = a*X + b（x、y 各一組，y 為負比例）
# 1) 偵測圖上格線圓圈，與 DWG 格線配對（RANSAC）；2) 圓圈不足者以 SIFT 對到同層已校正圖；3) 輕隔間圖由 DWG 直接繪製，依 render_floors.py 參數換算
import cv2, numpy as np, json, sys, itertools
from common import *
sys.stdout.reconfigure(encoding='utf-8')
G = grids()

def load_gray(p):
    return cv2.imdecode(np.fromfile(p, np.uint8), cv2.IMREAD_GRAYSCALE)

def circles(g):
    b = cv2.GaussianBlur(g, (5, 5), 1.5)
    c = cv2.HoughCircles(b, cv2.HOUGH_GRADIENT, dp=1, minDist=50, param1=120, param2=38, minRadius=22, maxRadius=62)
    return c[0] if c is not None else np.zeros((0, 3))

def fit_axis(C, lines, axis, H, W):
    """C: 圓 (x,y,r)；lines: [(標號, 座標)]；axis 'X'：圓排成一列（同 y），用圓心 x 配 DWG x；'Y'：圓排成一行（同 x）"""
    k = 0 if axis == 'X' else 1      # 沿線方向座標
    o = 1 - k                        # 該列共同座標
    labs = [l for l, _ in lines]
    vals = np.array([v for _, v in lines], float)
    sign = 1 if axis == 'X' else -1
    # 依共同座標＋半徑分群
    groups = []
    for c in sorted(C.tolist(), key=lambda c: c[o]):
        for g in groups:
            if abs(g[0][o] - c[o]) < 12 and abs(g[0][2] - c[2]) < 9: g.append(c); break
        else: groups.append([c])
    best = None
    for g in groups:
        if len(g) < 3: continue
        P = np.array([c[k] for c in g])
        for i, j in itertools.combinations(range(len(P)), 2):
            for a_, b_ in itertools.combinations(range(len(vals)), 2):
                for (pi, pj) in ((P[i], P[j]), (P[j], P[i])):
                    s = (pj - pi) / (sign * (vals[b_] - vals[a_]))
                    if not (0.25 < s < 0.9): continue
                    off = pi - sign * s * vals[a_]
                    pred = sign * s * vals + off
                    d = np.abs(pred[:, None] - P[None, :]).min(1)
                    inl = d < 7
                    sc = (inl.sum(), -d[inl].sum())
                    if best is None or sc > best[0]:
                        best = (sc, s, off, g)
    if not best: return None
    _, s, off, g = best
    P = np.array([c[k] for c in g])
    pred = sign * s * vals + off
    d = np.abs(pred[:, None] - P[None, :])
    m = d.min(1) < 7
    V = vals[m]; Q = P[d.argmin(1)][m]
    A = np.c_[V, np.ones(len(V))]
    (a, b), *_ = np.linalg.lstsq(A, Q, rcond=None)
    res = np.abs(A @ np.array([a, b]) - Q)
    return {'a': float(abs(a)), 'b': float(b), 'n': int(m.sum()), 'labels': [l for l, mm in zip(labs, m) if mm],
            'rms': float(np.sqrt((res ** 2).mean())), 'row': float(np.mean([c[o] for c in g]))}

def lp_transform(fl):
    """輕隔間 render_floors.py：P(x,y)=(ox+(x-x0)*sc, mt+(y1-y)*sc)"""
    W, H = 4961, 3508
    yb = {'1F': 0, '6F': 50715, 'RF1': 110000, 'RF2': 120000}.get(fl)
    if yb is None: yb = (int(fl[:-1]) - 1) * 10000
    x0, x1, y0, y1 = 1800, 10650, yb + 500, yb + 5300
    if fl.startswith('RF'): x0, x1, y0, y1 = 3900, 7900, yb + 2900, yb + 4600
    mt, mb = 260, 420
    sc = min((W - 160) / (x1 - x0), (H - mt - mb) / (y1 - y0))
    ox = (W - (x1 - x0) * sc) / 2
    return {'ax': sc, 'bx': ox - x0 * sc, 'ay': -sc, 'by': mt + y1 * sc, 'how': 'DWG 繪製'}

def sift_to(gsrc, gref):
    s = cv2.SIFT_create(6000)
    k1, d1 = s.detectAndCompute(gsrc, None); k2, d2 = s.detectAndCompute(gref, None)
    m = cv2.BFMatcher().knnMatch(d1, d2, k=2)
    good = [a for a, b in m if a.distance < 0.75 * b.distance]
    if len(good) < 20: return None, 0
    p1 = np.float32([k1[a.queryIdx].pt for a in good]); p2 = np.float32([k2[a.trainIdx].pt for a in good])
    M, inl = cv2.estimateAffinePartial2D(p1, p2, ransacReprojThreshold=4, maxIters=5000)
    return M, int(inl.sum()) if inl is not None else 0

def main():
    cats = list(CAT_DIR)
    imgs = {}
    for c in cats:
        for f in FLOORS:
            p = image_of(c, f)
            if p: imgs.setdefault(p, (c, f))
    only = sys.argv[1:]          # 只重算檔名含這些字的圖（其餘沿用 calib.json）
    out = json.load(open(WORK + 'calib.json', encoding='utf-8')) if only else {}
    if only: imgs = {p: v for p, v in imgs.items() if any(o in p for o in only)}
    pending = []
    for p, (c, f) in imgs.items():
        if c == '輕隔間':
            out[p] = dict(lp_transform(f), fl=f); print('LP', p); continue
        if '立面石材' in p:      # 局部放大圖：圓圈多被裁掉，一律以 SIFT 對到同層平面圖
            pending.append((p, c, f)); continue
        g = load_gray(p); H, W = g.shape
        C = circles(g)
        if f == 'RF2': C = C[C[:, 1] < H * 0.56]   # A2-19 上下兩張平面（屋突貳層、屋頂頂層）軸線標號相同，只用上面的屋突貳層
        fx = fit_axis(C, G[f]['X'], 'X', H, W); fy = fit_axis(C, G[f]['Y'], 'Y', H, W)
        ok = fx and fy and fx['n'] >= 3 and fy['n'] >= 3 and abs(fx['a'] / abs(fy['a']) - 1) < 0.03
        print(p, len(C), fx and (fx['n'], fx['labels'], round(fx['a'], 4), round(fx['rms'], 1)), fy and (fy['n'], fy['labels'], round(fy['a'], 4), round(fy['rms'], 1)), 'OK' if ok else 'FAIL')
        if ok:
            out[p] = {'ax': fx['a'], 'bx': fx['b'], 'ay': -fy['a'], 'by': fy['b'], 'how': f"格線圓圈 X{fx['n']} Y{fy['n']}",
                      'fl': f, 'gx': fx['labels'], 'gy': fy['labels']}
        else:
            pending.append((p, c, f))
    for p, c, f in pending:
        refs = [q for q, t in out.items() if t['fl'] == f and os.path.exists(q) and not t['how'].startswith('DWG') and not t['how'].startswith('SIFT') and '立面石材' not in q]
        g = load_gray(p); best = None
        for q in refs[:4]:
            M, n = sift_to(g, load_gray(q))
            if M is not None and (best is None or n > best[1]): best = (M, n, q)
        if not best or best[1] < 40:
            print('NO CALIB', p, best and best[1]); continue
        M, n, q = best; t = out[q]
        # src px → ref px：u = M00*x+M01*y+M02；ref = a*X+b → 只取比例與位移（旋轉忽略、但檢查）
        rot = np.degrees(np.arctan2(M[1, 0], M[0, 0]))
        sc = np.hypot(M[0, 0], M[1, 0])
        # src = (ref - M02)/sc（旋轉近 0）
        out[p] = {'ax': t['ax'] / sc, 'bx': (t['bx'] - M[0, 2]) / sc, 'ay': t['ay'] / sc, 'by': (t['by'] - M[1, 2]) / sc,
                  'how': f'SIFT→{q.split("/")[-3] if False else os.path.relpath(q, ROOT)} 內點{n} 旋轉{rot:.2f}°', 'fl': f, 'gx': t['gx'], 'gy': t['gy']}
        print('SIFT', p, n, round(rot, 3), round(sc, 4))
    out = {p.replace('_實際數量_牆面.png', '_實際數量.png'): v for p, v in out.items()}   # 油漆拆牆面／柱位圖：校正記在原檔名，build.py 再套到兩張圖
    json.dump(out, open(WORK + 'calib.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

if __name__ == '__main__':
    main()
