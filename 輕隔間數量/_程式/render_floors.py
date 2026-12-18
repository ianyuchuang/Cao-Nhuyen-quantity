"""輕隔間 0A 版 DWG 各層平面依樣式上色 → 各層 PNG 與 A3 PDF
用法：python -I render_floors.py <0A版 DWG 轉出的 dxf>
DWG 轉 DXF：T1 - 工具\\LibreDWG-0.14-win64\\dwg2dxf.exe -y -o lp.dxf <dwg>
"""
import json, os, sys
from PIL import Image, ImageDraw, ImageFont, ImageChops
from ezdxf import recover, bbox
from ezdxf import path as zpath
from ezdxf.disassemble import recursive_decompose
sys.stdout.reconfigure(encoding='utf-8')
HERE = os.path.dirname(os.path.abspath(__file__))
OD = 'D:/分層數量/輕隔間數量'
J = json.load(open(os.path.join(HERE, 'lp.json'), encoding='utf-8'))
COL = {'A1': (40, 160, 60), 'A2': (20, 110, 40), 'B': (40, 110, 230), 'C1': (160, 60, 200), 'C2': (110, 30, 150),
       'D': (230, 30, 30), 'F': (240, 140, 20)}
NAME = {'A1': 'A1 雙面濕式 H≦5M', 'A2': 'A2 雙面濕式 H>5M(1F)', 'B': 'B 包柱／樓梯間 單面', 'C1': 'C1 管道間 H≦5M',
        'C2': 'C2 管道間 H>5M(1F)', 'D': 'D 設備牆（廁所 UT 牆）', 'F': 'F 外牆內側封版'}
# (圖名, 樓層鍵, y 基準, x0, x1, y0, y1)
PLANS = [('1F', '1F', 0), ('2F', '2F', 10000), ('3F', '3F', 20000), ('4F', '4F', 30000), ('5F', '5F', 40000),
         ('6F', '6F', 50715), ('7F', '7F', 60000), ('8F', '8F', 70000), ('9F', '9F', 80000), ('10F', '10F', 90000),
         ('11F', '11F', 100000), ('R1F', '屋突層', 110000), ('R2F', '屋突層', 120000)]
TITLE = {'R1F': '屋突一層', 'R2F': '屋突二層'}
FONT = 'C:/Windows/Fonts/msjh.ttc'
W, H = 4961, 3508  # A3 橫 300dpi

doc, _ = recover.readfile(sys.argv[1])
msp = doc.modelspace()
ents = []
for e in msp:
    try:
        b = bbox.extents([e], fast=True)
        if b.has_data: ents.append((e, b))
    except Exception:
        pass
qty = {x['code']: x['base'] for x in J['items']}
pages = []
for tag, fk, yb in PLANS:
    x0, x1 = 1800, 10650
    y0, y1 = yb + 500, yb + 5300
    if tag.startswith('R'): x0, x1, y0, y1 = 3900, 7900, yb + 2900, yb + 4600
    mt, mb = 260, 420
    sc = min((W - 160) / (x1 - x0), (H - mt - mb) / (y1 - y0))
    ox = (W - (x1 - x0) * sc) / 2
    img = Image.new('RGB', (W, H), 'white'); dr = ImageDraw.Draw(img)
    P = lambda x, y: (ox + (x - x0) * sc, mt + (y1 - y) * sc)
    sel = [e for e, b in ents if b.extmax.x > x0 and b.extmin.x < x1 and b.extmax.y > y0 and b.extmin.y < y1
           and b.size.x < (x1 - x0) * 1.5 and b.size.y < (y1 - y0) * 1.5]
    fills, outl = [], []
    for e in recursive_decompose(sel):
        t = e.dxftype(); L = e.dxf.layer
        try:
            if L.startswith('001隔間樣式-'):
                typ = L[8:]
                if t == 'HATCH':
                    rings = [[P(v.x, v.y) for v in p.flattening(0.5)] for p in zpath.from_hatch(e)]
                    rings = [r for r in rings if len(r) > 2]
                    if rings: fills.append((typ, rings))
                elif t in ('LWPOLYLINE', 'LINE', 'POLYLINE'):
                    pts = [P(v.x, v.y) for v in zpath.make_path(e).flattening(0.5)]
                    if len(pts) > 1: outl.append((typ, pts))
                continue
            if t in ('TEXT', 'MTEXT', 'ATTRIB'):
                s = e.plain_text() if t == 'MTEXT' else e.dxf.text
                h = getattr(e.dxf, 'height', None) or getattr(e.dxf, 'char_height', 10) or 10
                if h * sc < 9 or not s.strip(): continue
                p = e.dxf.insert; xy = P(p[0], p[1])
                dr.text((xy[0], xy[1] - h * sc), s.replace('\n', ' ')[:40], fill=(150, 150, 150),
                        font=ImageFont.truetype(FONT, int(h * sc)))
                continue
            if t in ('HATCH', 'WIPEOUT', 'IMAGE', 'SOLID', 'POINT', 'DIMENSION'): continue
            pts = [P(v.x, v.y) for v in zpath.make_path(e).flattening(1)]
            if len(pts) > 1: dr.line(pts, fill=(200, 200, 200), width=1)
        except Exception:
            pass
    for typ, rings in fills:  # 奇偶規則：外框扣內框
        xs = [q[0] for r in rings for q in r]; ys = [q[1] for r in rings for q in r]
        bx, by = int(min(xs)) - 2, int(min(ys)) - 2
        w, h = int(max(xs)) - bx + 4, int(max(ys)) - by + 4
        if w <= 0 or h <= 0: continue
        m = Image.new('1', (w, h), 0)
        for r in rings:
            t1 = Image.new('1', (w, h), 0)
            ImageDraw.Draw(t1).polygon([(x - bx, y - by) for x, y in r], fill=1)
            m = ImageChops.logical_xor(m, t1)
        img.paste(Image.new('RGB', (w, h), COL.get(typ, (0, 0, 0))), (bx, by), m)
    for typ, pts in outl: dr.line(pts, fill=COL.get(typ, (0, 0, 0)), width=4)
    # 標題、圖例
    f1, f2 = ImageFont.truetype(FONT, 64), ImageFont.truetype(FONT, 40)
    nm = TITLE.get(tag, tag)
    dr.text((80, 60), f'輕隔間分層數量 — {nm}（輕隔間施工圖 0A 版 A10-{PLANS.index((tag, fk, yb)) + 1:02d}）', fill='black', font=f1)
    y = H - mb + 40; x = 80
    shown = [c for c in COL if qty[c][fk] > 0]
    for c in shown:
        dr.rectangle([x, y, x + 60, y + 40], fill=COL[c])
        lab = f'{NAME[c]}：{qty[c][fk]:,.2f} m²' + ('（屋突層合計）' if fk == '屋突層' else '')
        dr.text((x + 75, y - 2), lab, fill='black', font=f2)
        x += 80 + dr.textlength(lab, font=f2) + 60
        if x > W - 1200: x = 80; y += 60
    dr.text((80, H - 110), '說明：色塊＝輕隔間各樣式牆體（依 DWG 圖層），灰線為建築底圖。數量依 0A 版面積表逐房間列（D 樣式依 DWG 重量），計算式詳「輕隔間_數量計算表.xlsx」。',
            fill=(60, 60, 60), font=f2)
    folder = os.path.join(OD, '屋突層' if fk == '屋突層' else fk)
    os.makedirs(folder, exist_ok=True)
    fn = os.path.join(folder, f'{tag}_實際數量.png')
    img.save(fn); pages.append(img); print(fn, len(sel))
pages[0].save(os.path.join(OD, '輕隔間_各樓層A3.pdf'), save_all=True, append_images=pages[1:], resolution=300)
print('pdf ok')
