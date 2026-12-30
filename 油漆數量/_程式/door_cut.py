# 門扇凹口改直線（2026-12-30 使用者指定：牆線遇到防火門、鋁門，不繞到門扇上，改直線通過）
# 平面圖把門扇畫成打開的樣子，原描繪沿著打開的門扇繞成凹口；門關著時的位置就在牆面線上，所以直線跨過（與「門洞直線跨過、不扣除」一致）。
# 座標為 _拆柱牆前備份/{頁}_實際數量.png 的像素（線中心）。erase = 擦掉的線、add = 補畫的直線；長度差由兩者相減換算公尺。
# split_xlsx.py 用 CUT（房間長度增減）、render.py 用 redraw（圖面）。
import os

PX = {'B3F': (.43395, .43637), 'B2F': (.47006, .46900), 'B1F': (.46644, .46993), '3F': (.49630, .49889), '4F': (.49299, .49507),
      '5F': (.55605, .55721), '6F': (.55448, .55764), '7F': (.55534, .55758)}  # 每 cm 像素（x, y）
RED, PURPLE = (210, 0, 0), (150, 40, 190)


def _down(x0, x1, y, yb):   # 上方牆線，凹口往下
    return [[(x0, y), (x0, yb), (x1, yb), (x1, y)]], [[(x0, y), (x1, y)]]


def _side(x, xb, y0, y1):   # 直向牆線，凹口往側邊
    return [[(x, y0), (xb, y0), (xb, y1), (x, y1)]], [[(x, y0), (x, y1)]]


# 頁, 房號, 門號, 線色, 線寬, (erase, add)
SITES = [
    ('B3F', 'B310', 'D4a（梯廳B）', RED, 7, _down(3042, 3123, 959, 995)),
    ('B2F', 'B208', 'D4a（梯廳B）', RED, 7, _down(3045, 3126, 1023, 1057)),
    ('B1F', 'B111', 'D4b（梯廳B）', RED, 7, ([[(3034, 1069), (3034, 1109)], [(3126, 1069), (3126, 1109)]], [[(3034, 1069), (3126, 1069)]])),
    ('B1F', 'B111', 'D4a（梯廳A）', RED, 7, ([[(2312, 1002), (2312, 1048)], [(2403, 1002), (2403, 1048)]], [[(2312, 1002), (2403, 1002)]])),
    ('B1F', 'B105', 'D26', RED, 7, _side(3158, 3189, 973, 1040)),
    ('3F', '327', 'D13', PURPLE, 9, _side(3461, 3413, 1507, 1588)),
    ('4F', '416', 'D59', PURPLE, 7, _down(2075, 2162, 1232, 1272)),
    ('4F', '417', 'D59', PURPLE, 7, _down(2672, 2761, 1232, 1272)),
    ('4F', '418', 'D59', PURPLE, 7, _down(3267, 3350, 1232, 1272)),
    ('4F', '419', 'D59', PURPLE, 7, _down(3556, 3643, 1232, 1272)),
    ('5F', '516', 'D59', PURPLE, 9, _down(1714, 1811, 1290, 1337)),
    ('5F', '517', 'D59', PURPLE, 9, _down(2389, 2486, 1290, 1337)),
    ('5F', '518', 'D59', PURPLE, 9, _down(3057, 3153, 1290, 1337)),
    ('5F', '519', 'D59', PURPLE, 9, _down(3388, 3484, 1290, 1337)),
    ('6F', '615', 'D59', PURPLE, 9, _side(1481, 1433, 1159, 1260)),
    ('6F', '620', 'D59（走廊622c）', PURPLE, 9, ([[(3836, 1484), (3836, 1532)]], [[(3836, 1484), (3931, 1484)]])),
    ('7F', '715', 'D59（西）', PURPLE, 9, _down(1694, 1792, 1285, 1332)),
    ('7F', '715', 'D59（東）', PURPLE, 9, _down(3719, 3820, 1287, 1333)),
]


def _len(pg, lines):
    ax, ay = PX[pg]
    return sum((((b[0] - a[0]) / ax) ** 2 + ((b[1] - a[1]) / ay) ** 2) ** .5 for L in lines for a, b in zip(L, L[1:])) / 100


DETAIL = [(pg, rid, door, round(_len(pg, ad) - _len(pg, er), 2)) for pg, rid, door, _, _, (er, ad) in SITES]
CUT = {}  # (樓層, 房號) -> 牆長增減 m
for _pg, _rid, _, _d in DETAIL:
    CUT[(_pg, _rid)] = round(CUT.get((_pg, _rid), 0) + _d, 2)

B3F_OFF = (14, 21)  # B3F 底圖（防水圖）與油漆圖在這處門邊的位移（逐像素比對）


def _base(pg, base_dir):
    from PIL import Image, ImageChops
    im = Image.open(os.path.join(base_dir, '..', '防水數量', pg, f'{pg}_實際數量.png')).convert('RGB')
    if pg == 'B3F':
        im = ImageChops.offset(im, -B3F_OFF[0], -B3F_OFF[1])
    return im


def redraw(im, pg, base_dir):
    """在油漆圖上擦掉凹口線（還原底圖與天花色塊），補畫直線。回傳處數。"""
    import numpy as np
    from PIL import Image, ImageDraw
    S = [s for s in SITES if s[0] == pg]
    if not S:
        return 0
    base = _base(pg, base_dir)
    for _, _, _, col, w, (er, ad) in S:
        ad = [list(L) for L in ad]
        P = [p for L in er + ad for p in L]
        box = (min(p[0] for p in P) - 30, min(p[1] for p in P) - 30, max(p[0] for p in P) + 30, max(p[1] for p in P) + 30)
        mk = Image.new('L', (box[2] - box[0], box[3] - box[1]), 0)
        dm = ImageDraw.Draw(mk)
        for L in er:
            q = [(x - box[0], y - box[1]) for x, y in L]
            dm.line(q, fill=255, width=w + 4, joint='curve')
            for x, y in q:
                dm.ellipse([x - w / 2 - 2, y - w / 2 - 2, x + w / 2 + 2, y + w / 2 + 2], fill=255)
        m = np.asarray(mk) > 0
        a = np.asarray(im.crop(box)).astype(int)
        b = np.asarray(base.crop(box)).astype(float)
        # 線旁是 C3 黃色塊的一側，還原時也上黃色
        yel = (a[..., 0] - a[..., 2] > 60) & (a[..., 1] - a[..., 2] > 40) & ~m
        red = (np.abs(a - np.array(col)).max(2) < 60) & ~m
        oth = ~yel & ~red & ~m
        for _ in range(w + 6):
            free = m & ~yel & ~oth
            g = lambda z: np.pad(z, 1)[:-2, 1:-1] | np.pad(z, 1)[2:, 1:-1] | np.pad(z, 1)[1:-1, :-2] | np.pad(z, 1)[1:-1, 2:]
            ny, no = g(yel) & free, g(oth) & free
            yel |= ny
            oth |= no & ~ny
        out = a.astype(float)
        out[m] = b[m]
        t = m & yel
        out[t] = (b[t] + np.array([255, 200, 0])) / 2
        im.paste(Image.fromarray(out.round().clip(0, 255).astype('uint8')), box[:2])
        dr = ImageDraw.Draw(im)
        for i, ((xa, ya), (xb, yb)) in enumerate(ad):  # 兩端原本接著牆線的，多畫幾像素把擦掉的接頭補滿
            n = max(abs(xb - xa), abs(yb - ya))
            ux, uy, e, k = (xb - xa) // n, (yb - ya) // n, w // 2 + 5, w // 2 + 9
            on = lambda x, y: 0 <= x - box[0] < a.shape[1] and 0 <= y - box[1] < a.shape[0] and np.abs(a[y - box[1], x - box[0]] - np.array(col)).max() < 60
            if on(xa - ux * k, ya - uy * k):
                xa, ya = xa - ux * e, ya - uy * e
            if on(xb + ux * k, yb + uy * k):
                xb, yb = xb + ux * e, yb + uy * e
            ad[i] = [(xa, ya), (xb, yb)]
        for L in ad:
            dr.line(L, fill=col, width=w)
            for x, y in L:
                dr.ellipse([x - w // 2, y - w // 2, x + w // 2, y + w // 2], fill=col)
    return len(S)


if __name__ == '__main__':
    for d in DETAIL:
        print(*d)
