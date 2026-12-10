# 產生 turn-notify 通知右側的狀態圖，寫成 mods/turn-notify/hooks/icons.ts。
# 用法：python3 scripts/make-notify-icons.py mods/turn-notify/hooks/icons.ts <放 PNG 預覽的資料夾>
import base64, math, struct, sys, zlib

N = 128   # 輸出尺寸
SS = 4    # 超取樣倍數（反鋸齒）

def seg_dist(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return math.hypot(px - ax - t * dx, py - ay - t * dy)

def arc_pts(cx, cy, r, a0, a1, n=24):
    return [(cx + r * math.cos(math.radians(a0 + (a1 - a0) * i / n)),
             cy + r * math.sin(math.radians(a0 + (a1 - a0) * i / n))) for i in range(n + 1)]

# 圖形座標以 0..1 表示
GLYPHS = {
    'ok':   ([[(0.28, 0.52), (0.44, 0.67), (0.73, 0.36)]], [], 0.085),
    'fail': ([[(0.33, 0.33), (0.67, 0.67)], [(0.67, 0.33), (0.33, 0.67)]], [], 0.085),
    'warn': ([[(0.5, 0.26), (0.5, 0.57)]], [(0.5, 0.73)], 0.09),
    'ask':  ([arc_pts(0.5, 0.39, 0.13, 190, 400) + [(0.5, 0.59)]], [(0.5, 0.74)], 0.08),
}
COLORS = {'ok': (48, 164, 108), 'fail': (229, 72, 77), 'warn': (245, 165, 36), 'ask': (62, 99, 221)}
INK = {'ok': (255, 255, 255), 'fail': (255, 255, 255), 'warn': (40, 30, 10), 'ask': (255, 255, 255)}

def render(kind):
    lines, dots, w = GLYPHS[kind]
    bg, ink = COLORS[kind], INK[kind]
    segs = [(a, b) for pl in lines for a, b in zip(pl, pl[1:])]
    rows = []
    for y in range(N):
        row = bytearray([0])
        for x in range(N):
            cov_bg = cov_ink = 0
            for sy in range(SS):
                for sx in range(SS):
                    u = (x + (sx + 0.5) / SS) / N
                    v = (y + (sy + 0.5) / SS) / N
                    if math.hypot(u - 0.5, v - 0.5) > 0.48:
                        continue
                    cov_bg += 1
                    d = min([seg_dist(u, v, *a, *b) for a, b in segs] + [math.hypot(u - dx, v - dy) for dx, dy in dots])
                    if d <= w / 2:
                        cov_ink += 1
            total = SS * SS
            a = cov_bg / total
            t = cov_ink / cov_bg if cov_bg else 0
            rgb = [round(bg[i] * (1 - t) + ink[i] * t) for i in range(3)]
            row += bytes(rgb + [round(a * 255)])
        rows.append(bytes(row))
    def ch(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)
    return (b'\x89PNG\r\n\x1a\n' + ch(b'IHDR', struct.pack('>IIBBBBB', N, N, 8, 6, 0, 0, 0))
            + ch(b'IDAT', zlib.compress(b''.join(rows), 9)) + ch(b'IEND', b''))

out_ts, out_dir = sys.argv[1], sys.argv[2]
parts = ['// 通知右側的狀態圖（128×128 PNG，base64）：綠勾、紅叉、黃驚嘆號、藍問號。由 scripts/make-notify-icons.py 產生，不要手改\n',
         "export type IconKind = 'ok' | 'fail' | 'warn' | 'ask'\n\n",
         'export const ICONS: Record<IconKind, string> = {\n']
for k in ['ok', 'fail', 'warn', 'ask']:
    png = render(k)
    open(f'{out_dir}/{k}.png', 'wb').write(png)
    parts.append(f"  {k}: '{base64.b64encode(png).decode()}',\n")
parts.append('}\n')
open(out_ts, 'w').write(''.join(parts))
