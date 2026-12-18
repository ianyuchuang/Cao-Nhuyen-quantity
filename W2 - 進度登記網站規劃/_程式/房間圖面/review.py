# 房間圖面檢查：把 build.py --no-tiles 算出的範圍畫成對照圖，給人（或代理）逐間核對
#   python review.py sheets <樓層> <輸出資料夾>     依「房間ID」分組，每張 6 格對照圖＋清單 <樓層>_units.txt
#   python review.py one "<工項|樓層|房間>" "<X6~X7,Y5~Y6>" <輸出.png>   預覽覆寫範圍（不給範圍＝現況）
# 圖例：橘框＝房間範圍（網站上的橘色虛線框）；灰底外＝網站裁切範圍；紅點＝DWG 房號點；藍字＝軸線
import json, sys, os, collections
from PIL import Image, ImageDraw, ImageFont
from common import *
sys.stdout.reconfigure(encoding='utf-8')
Image.MAX_IMAGE_PIXELS = None
CAL = json.load(open(WORK + 'calib.json', encoding='utf-8'))
CAL.update({k.replace('_實際數量.png', '_實際數量_牆面.png'): v for k, v in CAL.items() if '油漆數量' in k})  # 油漆牆面圖沿用原圖校正
IDX = json.load(open(WORK + 'index.json', encoding='utf-8'))
G = grids(); R = rooms()
FONT = ImageFont.truetype('C:/Windows/Fonts/msjh.ttc', 22)
FONT_S = ImageFont.truetype('C:/Windows/Fonts/msjh.ttc', 16)
PREF = ['貼面磚', '天花板', '油漆', '防水', '隔音墊', '天然石材（地坪）', '塑木地板', '高架地板', '地坪（EPOXY）', '泥作', '輕隔間', '門窗', '天然石材（立面）', '欄杆', '防水閘門']
_im = {}
def img(p):
    if p not in _im:
        if len(_im) > 3: _im.clear()
        _im[p] = Image.open(p).convert('RGB')
    return _im[p]
d2p = lambda t, X, Y: (t['ax'] * X + t['bx'], t['ay'] * Y + t['by'])

def render(key, bb=None, size=760, margin=500):
    """bb＝None：用 index.json 現況（裁切＋橘框）；bb＝DWG 範圍：預覽（裁切＝bb 外擴 margin cm）"""
    m = IDX['meta'].get(key); r = IDX['rooms'][key]
    iid, x0, y0, x1, y1, gl, hl = r
    p = IDX['imgs'][iid][2]; t = CAL.get(p)
    F = m['F'] if m else None
    if bb is not None:
        a = d2p(t, bb[0] - margin, bb[3] + margin); b = d2p(t, bb[2] + margin, bb[1] - margin)
        W, H = IDX['imgs'][iid][:2]
        x0, y0, x1, y1 = max(0, int(a[0])), max(0, int(a[1])), min(W, int(b[0])), min(H, int(b[1]))
        c = d2p(t, bb[0], bb[3]); d = d2p(t, bb[2], bb[1]); hl = [c[0], c[1], d[0], d[1]]
    # 外擴一點顯示裁切邊界
    W, H = IDX['imgs'][iid][:2]
    e = int(0.08 * max(x1 - x0, y1 - y0))
    X0, Y0, X1, Y1 = max(0, x0 - e), max(0, y0 - e), min(W, x1 + e), min(H, y1 + e)
    im = img(p).crop((X0, Y0, X1, Y1))
    s = size / max(im.size); im = im.resize((max(1, int(im.width * s)), max(1, int(im.height * s))))
    dr = ImageDraw.Draw(im, 'RGBA')
    f = lambda x, y: ((x - X0) * s, (y - Y0) * s)
    # 裁切範圍外蓋灰
    cx0, cy0 = f(x0, y0); cx1, cy1 = f(x1, y1)
    for box in [(0, 0, im.width, cy0), (0, cy1, im.width, im.height), (0, cy0, cx0, cy1), (cx1, cy0, im.width, cy1)]:
        if box[2] > box[0] and box[3] > box[1]: dr.rectangle(box, fill=(80, 80, 80, 110))
    if F and t:
        for l, v in G[F]['X']:
            x = f(d2p(t, v, 0)[0], 0)[0]
            if 0 <= x <= im.width: dr.line([(x, 0), (x, im.height)], fill=(0, 90, 255, 150), width=1); dr.text((x + 3, 3), l, fill=(0, 60, 220), font=FONT)
        for l, v in G[F]['Y']:
            y = f(0, d2p(t, 0, v)[1])[1]
            if 0 <= y <= im.height: dr.line([(0, y), (im.width, y)], fill=(0, 90, 255, 150), width=1); dr.text((3, y + 2), l, fill=(0, 60, 220), font=FONT)
        for n in (m['tags'] if m else []):
            for nn, (X, Y) in R.get(F, []):
                if nn == n:
                    x, y = f(*d2p(t, X, Y))
                    if 0 <= x <= im.width and 0 <= y <= im.height: dr.ellipse([x - 7, y - 7, x + 7, y + 7], fill=(255, 0, 0, 220))
    if hl:
        a, b = f(hl[0], hl[1]); c, d = f(hl[2], hl[3])
        for k in range(3): dr.rectangle([a - k, b - k, c + k, d + k], outline=(255, 120, 0, 255))
    return im

def sheets(fl, out):
    os.makedirs(out, exist_ok=True)
    units = collections.OrderedDict()
    for key in sorted(IDX['rooms'], key=lambda k: (k.split('|')[2], PREF.index(k.split('|')[0]) if k.split('|')[0] in PREF else 99)):
        c, f, rid = key.split('|', 2)
        if f != fl: continue
        m = IDX['meta'].get(key)
        if m and m['tags']: u = (m['F'], tuple(m['tags']))
        else: u = (key,)
        units.setdefault(u, []).append(key)
    lines = []; cells = []
    for i, (u, keys) in enumerate(units.items(), 1):
        k0 = keys[0]; m = IDX['meta'].get(k0) or {}
        how = '覆寫' if m.get('ovr') else ('房號' + '/'.join(m['tags']) if m.get('tags') else ('立面圖' if not m else ('說明格線' if m.get('bb') else '整層')))
        lines.append(f'#{i}\t{how}\t' + '\t'.join(keys))
        im = render(k0)
        cell = Image.new('RGB', (780, 830), 'white'); cell.paste(im, (10, 60))
        d = ImageDraw.Draw(cell)
        d.text((10, 4), f'#{i}  {k0}', fill='black', font=FONT)
        d.text((10, 32), f'{how}   名稱：{m.get("nm", "")}   共 {len(keys)} 個工項', fill=(90, 90, 90), font=FONT_S)
        cells.append(cell)
    for j in range(0, len(cells), 6):
        sh = Image.new('RGB', (780 * 3, 830 * 2), (200, 200, 200))
        for q, c in enumerate(cells[j:j + 6]): sh.paste(c, ((q % 3) * 780, (q // 3) * 830))
        sh.save(f'{out}/{fl}_{j // 6 + 1:02d}.png')
    open(f'{out}/{fl}_units.txt', 'w', encoding='utf-8').write('\n'.join(lines) + '\n')
    print(fl, len(units), '組', (len(cells) + 5) // 6, '張')

if __name__ == '__main__':
    if sys.argv[1] == 'sheets':
        sheets(sys.argv[2], sys.argv[3])
    elif sys.argv[1] == 'one':
        key = sys.argv[2]; box = sys.argv[3] if len(sys.argv) > 4 else None; out = sys.argv[-1]
        bb = None
        if box:
            from build import grid_box
            F = IDX['meta'][key]['F'] if key in IDX['meta'] else ('RF1' if key.split('|')[1] == '屋突層' else key.split('|')[1])
            bb = grid_box(F, box)
        render(key, bb).save(out); print('ok', out)
