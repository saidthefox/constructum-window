#!/usr/bin/env python3
"""Render the window's PWA icons — the noosphere: a ring of the made world, agents
clipped inside it, one gold human straddling the line. No image libraries on the box,
so this is a supersampled software rasterizer + a hand-rolled PNG encoder.

    python3 tools/make-icons.py            # writes public/icon-*.png

Deterministic: same output every run, so regenerating never churns the deploy.
"""
import math, os, struct, zlib

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "public")
SS = 4  # supersample factor — 4x4 samples per pixel is plenty for a ring

BG = (0x05, 0x08, 0x16)
CYAN = (0x00, 0xff, 0xf9)
PURPLE = (0xb0, 0x26, 0xff)
GOLD = (0xff, 0xd1, 0x66)
INK = (0xe2, 0xe8, 0xf0)


def lerp(a, b, t):
    return tuple(a[i] + (b[i] - a[i]) * t for i in range(3))


def over(dst, src, alpha):
    """src over dst, alpha 0..1"""
    return tuple(dst[i] + (src[i] - dst[i]) * alpha for i in range(3))


def render(size, safe=1.0):
    """safe<1 shrinks the artwork into the maskable safe zone, background still full-bleed."""
    n = size * SS
    cx = cy = n / 2.0
    R = (n / 2.0) * 0.78 * safe          # the noosphere rim radius
    ring_w = max(1.0, n * 0.055 * safe)  # rim thickness
    px = [[BG] * size for _ in range(size)]

    # agents live clipped to the INTERIOR of the rim (a sidecar, per the viz); the human
    # straddles it. Angles are fixed so the icon never changes shape between runs.
    agents = [(-1.15, 0.55), (-0.35, 0.42), (0.55, 0.5), (1.5, 0.45), (2.45, 0.52),
              (3.35, 0.44), (4.2, 0.5)]
    human_a = -math.pi / 2 + 0.42

    for y in range(size):
        for x in range(size):
            acc = [0.0, 0.0, 0.0]
            for sy in range(SS):
                for sx in range(SS):
                    fx = x * SS + sx + 0.5
                    fy = y * SS + sy + 0.5
                    dx, dy = fx - cx, fy - cy
                    d = math.hypot(dx, dy)
                    ang = math.atan2(dy, dx)
                    c = BG

                    # interior wash: the layered depths of the web, cyan at the base
                    if d < R:
                        t = d / R
                        c = over(c, lerp(CYAN, PURPLE, t), 0.06 + 0.10 * (1 - t) ** 2)

                    # the rim itself — cyan at the top of the arc, purple at the bottom
                    edge = abs(d - R)
                    if edge < ring_w:
                        a = 1.0 - (edge / ring_w) ** 2
                        grad = (math.sin(ang) + 1) / 2
                        c = over(c, lerp(CYAN, PURPLE, grad), min(1.0, a * 1.25))
                    elif edge < ring_w * 2.6:  # outer glow
                        a = (1 - (edge - ring_w) / (ring_w * 1.6)) * 0.30
                        c = over(c, CYAN, max(0.0, a))

                    # the agents: dots pinned just inside the rim
                    ar = n * 0.030 * safe
                    for (aa, _s) in agents:
                        ax = cx + math.cos(aa) * (R - ring_w * 1.5)
                        ay = cy + math.sin(aa) * (R - ring_w * 1.5)
                        ad = math.hypot(fx - ax, fy - ay)
                        if ad < ar:
                            c = over(c, INK, min(1.0, (1 - ad / ar) * 2.2))

                    # the human: gold, unclipped, centred ON the line
                    hr = n * 0.048 * safe
                    hx = cx + math.cos(human_a) * R
                    hy = cy + math.sin(human_a) * R
                    hd = math.hypot(fx - hx, fy - hy)
                    if hd < hr * 2.2:
                        c = over(c, GOLD, max(0.0, (1 - hd / (hr * 2.2)) * 0.35))
                    if hd < hr:
                        c = over(c, GOLD, min(1.0, (1 - hd / hr) * 3.0))

                    acc[0] += c[0]; acc[1] += c[1]; acc[2] += c[2]
            k = SS * SS
            px[y][x] = tuple(int(max(0, min(255, round(v / k)))) for v in acc)
    return px


def write_png(path, px):
    size = len(px)
    raw = b"".join(b"\x00" + b"".join(bytes(p) for p in row) for row in px)

    def chunk(tag, data):
        c = struct.pack(">I", len(data)) + tag + data
        return c + struct.pack(">I", zlib.crc32(tag + data) & 0xffffffff)

    png = (b"\x89PNG\r\n\x1a\n"
           + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0))
           + chunk(b"IDAT", zlib.compress(raw, 9))
           + chunk(b"IEND", b""))
    with open(path, "wb") as f:
        f.write(png)
    print(f"{os.path.basename(path)}  {size}x{size}  {len(png)} bytes")


if __name__ == "__main__":
    for size in (192, 512):
        write_png(os.path.join(OUT, f"icon-{size}.png"), render(size))
    # maskable: same art pulled into the 80% safe zone so Android's mask never crops it
    write_png(os.path.join(OUT, "icon-maskable-512.png"), render(512, safe=0.72))
    # iOS home screen (no mask, no transparency)
    write_png(os.path.join(OUT, "apple-touch-icon.png"), render(180))
