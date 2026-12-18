"""泥作－屋突層女兒牆打底：R1F、PRF 女兒牆內緣長度 × 0.45 m（標註圖＋parapet.json，計算表由 build_masonry.py 產出）
用法：python -I build_parapet.py <XREF_平面 260825.dwg 轉出的 dxf>
DWG 轉 DXF：T1 - 工具\\LibreDWG-0.14-win64\\dwg2dxf.exe -y -o plan.dxf "ZZ - 參考資料\\XREF_平面 260825.dwg"
"""
import json, math, os, sys
from PIL import Image, ImageDraw, ImageFont
from ezdxf import recover, bbox
from ezdxf import path as zpath
from ezdxf.disassemble import recursive_decompose

sys.stdout.reconfigure(encoding='utf-8')
OD = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
H_PL = 0.45  # 打底高度 m
FONT = 'C:/Windows/Fonts/msjh.ttc'

# 女兒牆內緣（屋頂平台側）折線，DWG 座標 cm
#   R1F：圖層「1」內側線（女兒牆 30 cm 厚，外側線另一條）；頂邊貼屋突機房外牆處沒有女兒牆
#   PRF：圖層「ST」內框 3340 × 1000（外框 3400 × 1060）
FLOORS = {
    'R1F': dict(title='屋突壹層 R1F（RT01 屋頂平台）', win=(2800, 10300, 110900, 114700), runs=[
        ('主線', [(4202.6, 114285), (2972.6, 114285), (2972.6, 111275), (5047.6, 111275), (5047.6, 111450),
                (5327.6, 111450), (5327.6, 111275), (9842.6, 111275), (9842.6, 112985), (9532.6, 112985),
                (9532.6, 113445), (10052.6, 113445), (10052.6, 114285), (8702.6, 114285)]),
        ('北側機房東邊段', [(8232.6, 114285), (7602.6, 114285)]),
        # DWG 女兒牆線在洗窗機基座與柱位處斷開；使用者指定加計（2026-12-18）
        ('洗窗機基座段', [(8702.6, 114285), (8232.6, 114285)]),
    ]),
    'PRF': dict(title='屋頂頂層 PRF（RT02 屋頂平台）', win=(4900, 9800, 121300, 122850), runs=[
        ('四周', [(5205.4, 122563.8), (8545.4, 122563.8), (8545.4, 121563.8), (5205.4, 121563.8), (5205.4, 122563.8)]),
    ]),
}
SIDE = {(0, 1): '北', (0, -1): '南', (1, 0): '東', (-1, 0): '西'}


def side_of(a, b, fk, interior):
    """依內緣線相對平台內部的位置判斷這段女兒牆在平台的哪一側"""
    mx, my = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
    if abs(a[1] - b[1]) < 1:  # 水平段
        return '北' if my > interior[1] else '南'
    return '東' if mx > interior[0] else '西'


def segs():
    rows = []
    for fk, f in FLOORS.items():
        x0, x1, y0, y1 = f['win']
        ctr = ((x0 + x1) / 2, (y0 + y1) / 2) if fk == 'PRF' else (6000, 112500)
        n = 0
        for rn, pts in f['runs']:
            for a, b in zip(pts, pts[1:]):
                L = math.dist(a, b) / 100
                n += 1
                if fk == 'R1F' and abs(a[1] - b[1]) < 1 and 111400 < a[1] < 111460:
                    sd = '南（凹口）'
                elif fk == 'R1F' and 112900 < min(a[1], b[1]) and max(a[1], b[1]) < 113500 and a[0] > 9500:
                    sd = '東（凹口）'
                elif fk == 'R1F' and abs(a[0] - b[0]) < 1 and 111400 < max(a[1], b[1]) < 111460:
                    sd = '南（凹口）'
                else:
                    sd = side_of(a, b, fk, ctr)
                rows.append(dict(fl=fk, no=f'{fk}-{n:02d}', run=rn, side=sd, a=a, b=b, L=round(L, 2)))
    return rows


def load(dxf):
    doc, _ = recover.readfile(dxf)
    out = []
    for e in doc.modelspace():
        try:
            b = bbox.extents([e], fast=True)
        except Exception:
            continue
        if not b.has_data or not (2000 < b.center.x < 11000 and 110500 < b.center.y < 125500):
            continue
        if b.size.x > 9000 or b.size.y > 9000:
            continue
        for d in recursive_decompose([e]):
            t = d.dxftype()
            try:
                if t in ('TEXT', 'MTEXT'):
                    s = d.plain_text() if t == 'MTEXT' else d.dxf.text
                    h = getattr(d.dxf, 'height', None) or getattr(d.dxf, 'char_height', 10) or 10
                    out.append(('T', d.dxf.insert[0], d.dxf.insert[1], s, h))
                    continue
                if t in ('HATCH', 'WIPEOUT', 'IMAGE', 'SOLID', 'POINT', 'DIMENSION'):
                    continue
                pts = [(v.x, v.y) for v in zpath.make_path(d).flattening(1)]
                if len(pts) > 1:
                    out.append(('L', pts))
            except Exception:
                pass
    return out


def render(fk, D, rows):
    f = FLOORS[fk]
    x0, x1, y0, y1 = f['win']
    W = 4961
    sc = (W - 200) / (x1 - x0)
    top, bot = 230, 330
    H = int((y1 - y0) * sc) + top + bot
    img = Image.new('RGB', (W, H), 'white')
    dr = ImageDraw.Draw(img)
    P = lambda x, y: (100 + (x - x0) * sc, top + (y1 - y) * sc)
    for r in D:
        if r[0] == 'L' and any(x0 <= x <= x1 and y0 <= y <= y1 for x, y in r[1]):
            dr.line([P(*p) for p in r[1]], fill=(200, 200, 200), width=1)
    for r in D:
        if r[0] == 'T' and x0 <= r[1] <= x1 and y0 <= r[2] <= y1 and r[4] * sc >= 12:
            fs = int(r[4] * sc)
            dr.text(P(r[1], r[2] + r[4]), r[3].replace('\n', ' ')[:30], fill=(160, 160, 160),
                    font=ImageFont.truetype(FONT, fs))
    fl = ImageFont.truetype(FONT, 34)
    for s in rows:
        if s['fl'] != fk:
            continue
        a, b = P(*s['a']), P(*s['b'])
        dr.line([a, b], fill=(220, 20, 20), width=9)
        mx, my = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
        horiz = abs(a[1] - b[1]) < 1
        txt = f"{s['no'][-2:]}  {s['L']:.2f}"
        tw = dr.textlength(txt, font=fl)
        if horiz:
            ty = my - 52 if s['side'].startswith('北') else my + 14
            if '凹口' in s['side']:
                ty = my - 52
            pos = (mx - tw / 2, ty)
        else:
            pos = (mx + 14, my - 18) if s['side'].startswith('西') else (mx - tw - 14, my - 18)
        dr.rectangle([pos[0] - 4, pos[1] - 2, pos[0] + tw + 4, pos[1] + 42], fill='white')
        dr.text(pos, txt, fill=(200, 0, 0), font=fl)
    tot = sum(s['L'] for s in rows if s['fl'] == fk)
    ft = ImageFont.truetype(FONT, 64)
    dr.text((100, 60), f"{f['title']}　女兒牆打底", fill='black', font=ft)
    fn = ImageFont.truetype(FONT, 44)
    dr.text((100, H - 250), f"紅線：女兒牆內緣（屋頂平台側），標示「段號  長度 m」。合計 {tot:.2f} m × 打底高度 {H_PL} m = {tot * H_PL:.2f} m²",
            fill=(200, 0, 0), font=fn)
    dr.text((100, H - 180), '依據：XREF_平面 260825.dwg（建築平面 A2-18、A2-19）；女兒牆 h=70cm、厚 30 cm；打底高度 45 cm（使用者指定）',
            fill=(80, 80, 80), font=fn)
    os.makedirs(os.path.join(OD, '屋突層'), exist_ok=True)
    img.save(os.path.join(OD, '屋突層', f'{fk}_女兒牆打底.png'))


def write_json(rows):
    """女兒牆逐段資料給 build_masonry.py 合併進泥作計算表"""
    out = [dict(fl=r['fl'], no=r['no'], run=r['run'], side=r['side'], a=list(r['a']), b=list(r['b']), L=r['L'])
           for r in rows]
    json.dump({'h': H_PL, 'title': {k: v['title'] for k, v in FLOORS.items()}, 'rows': out},
              open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'parapet.json'), 'w', encoding='utf-8'),
              ensure_ascii=False, indent=1)


if __name__ == '__main__':
    rows = segs()
    D = load(sys.argv[1])
    for fk in FLOORS:
        render(fk, D, rows)
    write_json(rows)
    for fk in FLOORS:
        t = sum(s['L'] for s in rows if s['fl'] == fk)
        print(fk, f'{t:.2f} m', f'{t * H_PL:.2f} m2')
    t = sum(s['L'] for s in rows)
    print('合計', f'{t:.2f} m', f'{t * H_PL:.2f} m2')
    for s in rows:
        print(s['no'], s['side'], s['L'])
