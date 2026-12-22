# 裝修表_轉錄.txt（A1-51～A1-53）→ 網站 web/finish.js（房間總覽分頁用），並和既有計算表的裝修代號交叉核對
# 用法：python build_finish.py（在任何目錄執行皆可）；核對不符會列出並中止
import json, os, re, sys
import openpyxl

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, '..', '..', '..'))
OUT = os.path.join(ROOT, 'W1 - 進度登記網站', 'web', 'finish.js')


def load():
    T, fl = {}, None
    for n, l in enumerate(open(os.path.join(HERE, '裝修表_轉錄.txt'), encoding='utf-8'), 1):
        l = l.strip()
        if not l or l[0] == '#':
            continue
        if l[0] == '[':
            fl = l[1:-1]
            continue
        a = l.split(' ')
        if len(a) != 6:
            raise SystemExit(f'第 {n} 行欄數不對：{l}')
        m = re.match(r'^(\d+)~(\d+)$', a[0])
        for r in ([str(x) for x in range(int(m[1]), int(m[2]) + 1)] if m else [a[0]]):
            if (fl, r) in T:
                raise SystemExit(f'房號重複：{fl} {r}')
            T[(fl, r)] = [a[1]] + ['' if x == '-' else x for x in a[2:]]
    return T


def check(T):
    """和各計算表「房間明細」的裝修代號比對（代號不分先後）"""
    norm = lambda s: sorted((str(s or '').strip('-') or '').replace('C9a', 'C9').split('+'))
    ok, bad = 0, []
    for f, cols in [('ZZ - 參考資料/分層數量表_地坪及貼面磚.xlsx', [(4, 1)]),
                    ('油漆數量/油漆_分層數量表.xlsx', [(4, 2), (5, 3), (6, 4)]),
                    ('天花板數量/天花板_分層數量表.xlsx', [(4, 3)]),
                    ('防水數量/防水_分層數量表.xlsx', [(4, 1), (5, 2)])]:
        wb = openpyxl.load_workbook(os.path.join(ROOT, f), read_only=True, data_only=True)
        for r in list(wb['房間明細'].iter_rows(values_only=True))[1:]:
            t = T.get((r[0], str(r[2])))
            for c, k in cols if t else []:
                if r[c] in (None, '?'):   # 計算表沒填的不比
                    continue
                if norm(r[c]) == norm(t[k]):
                    ok += 1
                else:
                    bad.append(f'{r[0]} {r[2]}：{os.path.basename(f)} {r[c]}／轉錄 {t[k]}')
    print(f'{len(T)} 間，核對 {ok} 格相符、{len(bad)} 格不符', file=sys.stderr)
    if bad:
        raise SystemExit('\n'.join(bad))


T = load()
check(T)
rows = ',\n'.join(json.dumps([k[0], k[1]] + v, ensure_ascii=False, separators=(',', ':')) for k, v in T.items())
open(OUT, 'w', encoding='utf-8', newline='\n').write(
    '// 室內裝修表 A1-51～A1-53（含紅筆修訂），由 W2 - 進度登記網站規劃/_程式/裝修表/build_finish.py 產生，不要手改\n'
    '// [樓層, 房號, 空間名稱, 地坪, 牆面, 天花, 踢腳]\n'
    'var FINISH = [\n' + rows + '\n];\n'
    "if (typeof module !== 'undefined' && module.exports) module.exports = { FINISH: FINISH };\n")
