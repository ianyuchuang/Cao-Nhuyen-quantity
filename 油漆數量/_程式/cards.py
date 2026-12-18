# 找出 A3 圖上的房間標示卡（白底黑框矩形）
import cv2, numpy as np


def find_cards(a, frame=(90, 90, 4872, 2611)):
    g = a.mean(2)
    dark = (g < 110).astype(np.uint8)
    x0f, y0f, x1f, y1f = frame
    cnts, _ = cv2.findContours(dark, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
    out = []
    for c in cnts:
        x, y, w, h = cv2.boundingRect(c)
        if not (60 <= w <= 900 and 28 <= h <= 300):
            continue
        if x <= x0f + 4 or y <= y0f + 4 or x + w >= x1f - 4 or y + h >= y1f - 4:
            continue
        sub = dark[y:y + h, x:x + w]
        if min(sub[0].mean(), sub[-1].mean(), sub[:, 0].mean(), sub[:, -1].mean()) < 0.97:
            # 邊框可能 2 px：往內一格
            ok = False
            for t in (1, 2):
                s2 = sub
                if min(max(s2[:t + 1].mean(1)), max(s2[-t - 1:].mean(1)), max(s2[:, :t + 1].mean(0)), max(s2[:, -t - 1:].mean(0))) >= 0.97:
                    ok = True
            if not ok:
                continue
        inner = a[y + 4:y + h - 4, x + 4:x + w - 4].astype(int)
        if inner.size == 0:
            continue
        sat = inner.max(2) - inner.min(2)
        white = (inner.min(2) >= 250).mean()
        if (sat > 40).mean() > 0.002 or white < 0.55:
            continue
        out.append((x, y, w, h))
    # 去掉被包含的（框內文字的封閉筆畫等）
    out = sorted(set(out), key=lambda b: -b[2] * b[3])
    keep = []
    for b in out:
        if any(b[0] >= k[0] and b[1] >= k[1] and b[0] + b[2] <= k[0] + k[2] and b[1] + b[3] <= k[1] + k[3] for k in keep):
            continue
        keep.append(b)
    return keep
