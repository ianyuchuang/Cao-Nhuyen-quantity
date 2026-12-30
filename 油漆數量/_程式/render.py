# 油漆 A3 圖：由 _拆柱牆前備份/*_實際數量.png 拆成「牆面（含天花）」與「柱位包覆」兩張圖，並出兩本 PDF
# 牆面圖：橘色柱位線改灰；W5／W11／B2批土 房間標示卡改填牆面數量；圖例改列牆面項目
# 柱位圖：牆面色線改灰、C5 天花色塊去掉；所有標示卡改填柱位數量（沒有柱位的寫「無柱位包覆」）；圖例列柱位項目
# 用法：先跑 split_xlsx.py（產生 split.json），再 python render.py
import io, json, math, os
import numpy as np
import openpyxl
from multiprocessing import Pool
from PIL import Image, ImageDraw, ImageFont
import door_cut

HERE = os.path.dirname(os.path.abspath(__file__))
BASE = os.path.normpath(os.path.join(HERE, '..'))
SRC = os.path.join(BASE, '_拆柱牆前備份')
PAGES = [('B3F', 'B3F'), ('B2F', 'B2F'), ('B1F', 'B1F'), ('1F', '1F'), ('2F', '2F'), ('3F', '3F'), ('4F', '4F'), ('5F', '5F'),
         ('6F', '6F'), ('7F', '7F'), ('8F', '8F'), ('9F', '9F'), ('10F', '10F'), ('11F', '11F'), ('RF1', '屋突層'), ('RF2', '屋突層')]
DIRS = {'RF1': '屋突層', 'RF2': '屋突層'}
MSJH = 'C:/Windows/Fonts/msjhbd.ttc'  # 原標示卡為微軟正黑體粗體 28
NOTO = 'C:/Windows/Fonts/NotoSansTC-VF.ttf'

ORANGE, BROWN, PURPLE, RED = (255, 130, 0), (140, 80, 0), (150, 40, 190), (210, 0, 0)
C5FILL = (60, 180, 75)
SW = {'C2版': ('fill', (0, 120, 215)), 'C3版': ('fill', (255, 200, 0)), 'C5': ('fill', C5FILL),
      'W4': ('line', RED), 'W5': ('line', PURPLE), 'W6': ('line', PURPLE), 'W11': ('line', BROWN)}

SPJ = json.load(open(os.path.join(HERE, 'split.json'), encoding='utf-8'))
CARDS = json.load(open(os.path.join(HERE, 'cards.json'), encoding='utf-8'))

# 房間明細（新表）：每間房標示卡要列的數量
RM = {}
ws = openpyxl.load_workbook(os.path.join(BASE, '油漆_分層數量表.xlsx'), data_only=True)['房間明細']
H = [c.value for c in ws[1]]
for r in ws.iter_rows(min_row=2, values_only=True):
    if not r[0]:
        continue
    pg = r[0] if r[0] != '屋突層' else ('RF1' if r[1] == 'A2-18' else 'RF2')
    RM.setdefault(pg, {})[str(r[2])] = dict(zip(H, r))


def font(path, size, var=None):
    f = ImageFont.truetype(path, size)
    if var:
        f.set_variation_by_name(var)
    return f


def nz(v):
    return isinstance(v, (int, float)) and abs(v) > 1e-9


def card_lines(d, kind):
    """kind = wall / col；回傳 [(文字, 顏色)]"""
    L = []
    if kind == 'wall':
        if nz(d['W4(m²)']):
            L.append(f"W4 {d['W4(m²)']:,.2f}m²")
        if nz(d['W5+W6合併-牆(m²)']):
            L.append(f"W5牆 {d['W5+W6合併-牆(m²)']:,.2f}m²")
        if nz(d['W11-牆(m²)']):
            L.append(f"W11牆 {d['W11-牆(m²)']:,.2f}m²")
        for k, lab in (('C2版(m²)', 'C2版'), ('C3版(m²)', 'C3版'), ('C5(m²)', 'C5')):
            if nz(d[k]):
                L.append(f'{lab} {d[k]:,.2f}m²')
        if nz(d['B2砂漿-牆(m)']):
            lab = '踢腳B2(砂漿)牆' if nz(d['B2砂漿-柱(m)']) else '踢腳B2(砂漿)'  # 只有 3F 327 有柱位
            L.append(f"{lab} {d['B2砂漿-牆(m)']:,.2f}m")
        if nz(d['B2批土-牆(m)']):
            L.append(f"踢腳B2(批土)牆 {d['B2批土-牆(m)']:,.2f}m")
    else:
        if nz(d['W5+W6合併-柱(m²)']):
            L.append(f"W5柱 {d['W5+W6合併-柱(m²)']:,.2f}m²")
        if nz(d['W11-柱(m²)']):
            L.append(f"W11柱 {d['W11-柱(m²)']:,.2f}m²")
        if nz(d['B2砂漿-柱(m)']):
            L.append(f"踢腳B2(砂漿)柱 {d['B2砂漿-柱(m)']:,.2f}m")
        if nz(d['B2批土-柱(m)']):
            L.append(f"踢腳B2(批土)柱 {d['B2批土-柱(m)']:,.2f}m")
    return [(t, (0, 0, 0)) for t in L]


def draw_card(im, box, rid, lines):
    x, y, w, h = box
    dr = ImageDraw.Draw(im)
    dr.rectangle([x + 3, y + 3, x + w - 4, y + h - 4], fill=(255, 255, 255))
    allL = [(rid, (0, 0, 0))] + lines
    n = len(allL)
    size = 28.0
    while size > 14:
        f = font(MSJH, size)
        pitch = size * 33.4 / 28.0
        if max(f.getlength(t) for t, _ in allL) <= w - 14 and n * pitch <= h - 6:
            break
        size -= 0.5
    y0 = y + (h - n * pitch) / 2 + pitch / 2
    for i, (t, col) in enumerate(allL):
        dr.text((x + w / 2, y0 + i * pitch), t, font=f, fill=col, anchor='mm')


def unit_dirs(cols):
    d = np.array([[255 - c for c in col] for col in cols], float)
    return d / np.linalg.norm(d, axis=1, keepdims=True), np.linalg.norm(d, axis=1)


def recolor(a, frame, targets, full=45):
    """frame 內，顏色屬於 targets 的線改成灰（依深淺）。分段處理以省記憶體。"""
    x0, y0, x1, y1 = frame
    tot = 0
    for ys in range(y0, y1, 300):
        tot += _recolor(a, (x0, ys, x1, min(y1, ys + 300)), targets, full)
    return tot


def _recolor(a, frame, targets, full):
    x0, y0, x1, y1 = frame
    sub = a[y0:y1, x0:x1].astype(np.float32)
    cols = [ORANGE, BROWN, PURPLE, RED]
    dirs, lens = unit_dirs(cols)
    d = 255 - sub
    n = np.linalg.norm(d, axis=2)
    sat = sub.max(2) - sub.min(2)
    cos = np.einsum('hwc,kc->hwk', d / np.maximum(n, 1e-6)[..., None], dirs)
    k = cos.argmax(2)
    best = cos.max(2)
    m = (sat >= 35) & (n > 20) & (best > 0.975) & np.isin(k, [cols.index(t) for t in targets])
    alpha = np.clip(n / lens[k], 0, 1)
    g = 255 - alpha * (255 - full)
    sub[m] = g[m][:, None]
    a[y0:y1, x0:x1] = sub.astype(np.uint8)
    return int(m.sum())


def unfill_c5(a, frame):
    x0, y0, x1, y1 = frame
    sub = a[y0:y1, x0:x1].astype(float)
    base = 2 * sub - np.array(C5FILL, float)
    sat = sub.max(2) - sub.min(2)
    m = (sat > 15) & (base.min(2) > -30) & (base.max(2) < 285) & (base.max(2) - base.min(2) < 45)
    v = np.clip(base.mean(2), 0, 255)
    sub[m] = v[m][:, None]
    a[y0:y1, x0:x1] = sub.astype(np.uint8)
    return int(m.sum())


def frame_of(a):
    g = a.mean(2) < 110
    H_, W_ = g.shape
    rows = [r for r in range(H_ // 2, H_) if g[r, W_ // 10: W_ * 9 // 10].mean() > 0.9]
    bottom = max(rows)
    cols = [c for c in range(W_) if g[200:bottom - 200, c].mean() > 0.9]
    return (min(cols), 90, max(cols), bottom)


def title_box(a, bottom):
    g = a.mean(2) < 160
    r = bottom + 4
    while not g[r].any():
        r += 1
    top = r
    while g[r].any():
        r += 1
    xs = np.where(g[top:r].any(0))[0]
    return top, r, xs.min(), xs.max()


def legend(im, a, fl, kind, items):
    bottom = frame_of(a)[3]
    tt, tb, tx0, tx1 = title_box(a, bottom)
    dr = ImageDraw.Draw(im)
    W_, H_ = im.size
    dr.rectangle([0, tb + 8, W_, H_], fill=(255, 255, 255))
    th = tb - tt
    suffix = '（天花、牆面）' if kind == 'wall' else '（柱位包覆）'
    ft = font(NOTO, int(th * 0.92), 'Bold')
    dr.text((tx1 + 6, (tt + tb) / 2), suffix, font=ft, fill=(0, 0, 0), anchor='lm')
    fh, fc, fn, fv, fp = font(NOTO, 26, 'Regular'), font(NOTO, 32, 'Bold'), font(NOTO, 24, 'Regular'), font(NOTO, 32, 'Bold'), font(NOTO, 32, 'Regular')
    hy = tb + 44
    COLS = [(90, 160, 390, 2010, 2280), (2480, 2550, 2780, 4400, 4670)]
    nL = math.ceil(len(items) / 2) if len(items) > 1 else 1
    for ci, (sx, cx, nx, vx, px) in enumerate(COLS):
        part = items[:nL] if ci == 0 else items[nL:]
        if not part:
            continue
        for x_, t in ((cx, '代號'), (nx, '品名'), (vx, '本層數量'), (px, '占該項%')):
            dr.text((x_, hy), t, font=fh, fill=(60, 60, 60), anchor='lm')
        for i, it in enumerate(part):
            cy = hy + 52 + i * 62
            sk = SW.get(it['base'])
            box = [sx, cy - 21, sx + 50, cy + 21]
            if kind == 'col' and it['kind'] == 'col' and it['base'] in ('W5', 'W6', 'W11'):
                sk = ('line', ORANGE)
            if sk and sk[0] == 'fill':
                dr.rectangle(box, fill=sk[1])
            elif sk and sk[0] == 'line':
                dr.rectangle([box[0] + 3, box[1] + 3, box[2] - 3, box[3] - 3], outline=sk[1], width=7)
            else:
                dr.rectangle(box, fill=(235, 235, 235), outline=(90, 90, 90), width=2)
            dr.text((cx, cy), it['code'], font=fc, fill=(0, 0, 0), anchor='lm')
            nm = it['name'].replace('乳化塑膠漆，', '')
            if it['base'] == 'W5':
                nm += '（合併量×97%）'
            elif it['base'] == 'W6':
                nm += '（合併量×3%）'
            while fn.getlength(nm) > vx - nx - 40 and len(nm) > 4:
                nm = nm[:-2] + '…'
            dr.text((nx, cy), nm, font=fn, fill=(0, 0, 0), anchor='lm')
            u = 'm' if it['unit'] == 'M' else 'm²'
            dr.text((vx, cy), f"{it['v']:,.2f}{u}", font=fv, fill=(0, 0, 0), anchor='lm')
            dr.text((px, cy), f"{it['pct'] * 100:.1f}%", font=fp, fill=(0, 0, 0), anchor='lm')
    ny = hy + 52 + nL * 62 + 30
    hasw56 = any(it['base'] in ('W5', 'W6') for it in items)
    if kind == 'wall':
        n1 = ('說明：色塊為天花油漆範圍，色線為逐間描繪之油漆牆面；柱位輕隔間包覆改列「柱位包覆」圖（本圖柱位線改為灰色，不計入）；標籤為房號／代號／圖面實際數量，不依合約數量調整。'
              '樑、梯背、邊樑無平面量測依據，依版面積／牆長／樓梯比例分配合約數量；')
        n2 = ('W5（刷）與 W6（噴）合併計算，各層再依 97% 刷、3% 噴拆分；房間標籤之「W5牆」為 W5+W6 合併量（牆面）。' if hasw56 else '本層沒有柱位包覆。') + \
            '踢腳以 m 計。數量計算式詳「油漆_數量計算表.xlsx」。原圖比例 S:1/300@A3，本圖已放大，僅供數量對照。'
    else:
        n1 = ('說明：橘線為柱位輕隔間包覆之外露面（獨立柱 4 面、牆邊或外牆線上之柱取突出室內之面），計入所在房間；牆面色線改為灰色，牆面與天花另見「天花、牆面」圖。'
              '標籤為房號／代號／柱位數量；沒有柱位包覆的房間標「無柱位包覆」。')
        n2 = ('W5（刷）與 W6（噴）合併計算，各層再依 97% 刷、3% 噴拆分；房間標籤之「W5柱」為 W5+W6 合併量（柱位）。' if hasw56 else '') + \
            '踢腳以 m 計。數量計算式詳「油漆_數量計算表.xlsx」。原圖比例 S:1/300@A3，本圖已放大，僅供數量對照。'
    fs = font(NOTO, 26, 'Regular')
    for i, t in enumerate(wrap(n1, fs, W_ - 180) + wrap(n2, fs, W_ - 180)):
        dr.text((90, ny + i * 40), t, font=fs, fill=(80, 80, 80), anchor='lm')


def wrap(t, f, wmax):
    out, cur = [], ''
    for ch in t:
        if f.getlength(cur + ch) > wmax:
            out.append(cur)
            cur = ch
        else:
            cur += ch
    if cur:
        out.append(cur)
    return out


def items_for(fl, kind):
    res = []
    for it in SPJ['items']:
        v = it['val'][fl]
        if not nz(v):
            continue
        if kind == 'wall' and it['kind'] == 'col':
            continue
        if kind == 'col' and it['kind'] != 'col':
            continue
        tot = sum(it['val'].values())
        res.append({**it, 'v': v, 'pct': v / tot if tot else 0})
    return res


def has_col(pg):
    return any(nz(d['W5+W6合併-柱(m²)']) or nz(d['W11-柱(m²)']) or nz(d['B2砂漿-柱(m)']) or nz(d['B2批土-柱(m)']) for d in RM[pg].values())


# 門扇分界修正（2026-12-29）：門內通道的牆面補畫紫線（長度見 split_xlsx.py 的 DOOR_ADD）
# 圖上座標：通道西牆內緣 x、走廊南牆線 y（CAD y=623）、每 cm 像素；CAD 尺寸：通道寬 240、南牆長、門牆室內側 y、柱下緣 y=165、南牆 y=-85
DOOR_DRAW = {'4F': (3931, 1226, .4912, 288, 247.9), '5F': (3812, 1282, .5559, 288, 247.9), '8F': (3802, 1279, .5559, 283, 458),
             '9F': (3838, 1289, .5597, 278, 458), '10F': (3844, 1291, .5597, 278, 458)}


def door_lines(im, pg):
    if pg not in DOOR_DRAW:
        return
    x0, y0, s, south, yd = DOOR_DRAW[pg]
    Y = lambda v: round(y0 + (623 - v) * s)
    xw, xe, xs, o = x0 + 4, round(x0 + 240 * s) - 4, round(x0 + south * s), 4
    dr = ImageDraw.Draw(im)
    for seg in ([(xe, Y(165)), (xe, Y(yd) + o), (xw, Y(yd) + o), (xw, Y(-85) - o), (xs, Y(-85) - o)],):
        dr.line(seg, fill=PURPLE, width=9, joint='curve')


def page(pf):
    """出一頁的牆面圖、柱位圖；回傳 (牆面檔, 柱位檔或 None, 紀錄)"""
    pg, fl = pf
    fc = None
    src = Image.open(os.path.join(SRC, f'{pg}_實際數量.png')).convert('RGB')
    door_lines(src, pg)
    door_cut.redraw(src, pg, BASE)  # 門扇凹口改直線（2026-12-30）
    frame = frame_of(np.asarray(src))
    inner = (frame[0] + 4, frame[1] + 4, frame[2] - 3, frame[3] - 3)
    d = os.path.join(BASE, DIRS.get(pg, pg))
    # 牆面
    a = np.array(src)
    nOr = recolor(a, inner, [ORANGE], 60) if has_col(pg) else 0
    im = Image.fromarray(a)
    nCard = 0
    for rid, box in CARDS[pg].items():
        dd = RM[pg][rid]
        if any(nz(dd[k]) for k in ('W5+W6合併-牆(m²)', 'W5+W6合併-柱(m²)', 'W11-牆(m²)', 'W11-柱(m²)', 'B2砂漿-柱(m)', 'B2批土-牆(m)', 'B2批土-柱(m)')) or (pg, rid) in door_cut.CUT:
            draw_card(im, box, rid, card_lines(dd, 'wall'))
            nCard += 1
    legend(im, a, fl, 'wall', items_for(fl, 'wall'))
    fw = os.path.join(d, f'{pg}_實際數量_牆面.png')
    im.save(fw)
    rep = [pg, '橘線改灰 px', nOr, '牆面卡', nCard]
    # 柱位
    if has_col(pg):
        a = np.array(src)
        nP = recolor(a, inner, [PURPLE, BROWN, RED], 150)
        nF = unfill_c5(a, inner)
        im = Image.fromarray(a)
        for rid, box in CARDS[pg].items():
            L = card_lines(RM[pg][rid], 'col')
            draw_card(im, box, rid, L if L else [('無柱位包覆', (130, 130, 130))])
        legend(im, a, fl, 'col', items_for(fl, 'col'))
        fc = os.path.join(d, f'{pg}_實際數量_柱位.png')
        im.save(fc)
        rep += ['牆線改灰 px', nP, 'C5 去色 px', nF]
    return fw, fc, rep


def main():
    with Pool(4) as pool:
        res = pool.map(page, PAGES, chunksize=1)
    for r in res:
        print(*r[2])
    out_w, out_c = [r[0] for r in res], [r[1] for r in res if r[1]]
    import fitz
    for files, name in ((out_w, '油漆_各樓層A3_天花牆面.pdf'), (out_c, '油漆_各樓層A3_柱位包覆.pdf')):
        doc = fitz.open()
        for f in files:
            im = Image.open(f).convert('RGB')
            buf = io.BytesIO()
            im.save(buf, 'JPEG', quality=75)
            pg = doc.new_page(width=1190.55, height=841.89)
            pg.insert_image(pg.rect, stream=buf.getvalue())
        tmp = os.path.join(BASE, name[:-4] + '_新.pdf')
        doc.save(tmp, deflate=True)
        try:
            os.replace(tmp, os.path.join(BASE, name))
        except PermissionError:
            print('檔案開啟中，先另存為', os.path.basename(tmp))
        print(name, len(files))


if __name__ == '__main__':
    main()
