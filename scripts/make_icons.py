"""Erzeugt die App-Icons (PNG) für die PWA – nur Standardbibliothek.

Aufruf: python3 scripts/make_icons.py  → app/static/icons/
Motiv: Sonne auf dunkelblauem Grund. Die Sonne bleibt in der inneren Sicherheitszone (maskable).
"""

import math
import struct
import zlib
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "app" / "static" / "icons"
BG = (42, 90, 160)
SUN = (255, 205, 92)
RAY = (255, 214, 120)


def render(size: int, scale: float, rounded: bool) -> bytes:
    ss = 4  # Supersampling für weiche Kanten
    n = size * ss
    c = n / 2
    r_sun = n * 0.17 * scale
    r_in, r_out, ray_w = n * 0.25 * scale, n * 0.35 * scale, n * 0.045 * scale
    corner = n * 0.22 if rounded else 0
    rows = []
    for y in range(size):
        row = bytearray([0])
        for x in range(size):
            acc = [0, 0, 0, 0]
            for sy in range(ss):
                for sx in range(ss):
                    px, py = x * ss + sx + 0.5, y * ss + sy + 0.5
                    # Hintergrund (optional abgerundet)
                    if corner:
                        qx, qy = max(corner - px, px - (n - corner), 0), max(corner - py, py - (n - corner), 0)
                        if qx * qx + qy * qy > corner * corner:
                            continue
                    col = BG
                    dx, dy = px - c, py - c
                    d = math.hypot(dx, dy)
                    if d <= r_sun:
                        col = SUN
                    elif r_in <= d <= r_out:
                        ang = math.atan2(dy, dx)
                        k = round(ang / (math.pi / 4))
                        diff = ang - k * math.pi / 4
                        if abs(math.sin(diff) * d) <= ray_w / 2:
                            col = RAY
                    acc[0] += col[0]; acc[1] += col[1]; acc[2] += col[2]; acc[3] += 255
            cnt = acc[3] // 255  # deckende Samples – Farbe nur über diese mitteln, Deckkraft über alle
            row += bytes([acc[0] // cnt, acc[1] // cnt, acc[2] // cnt, acc[3] // (ss * ss)] if cnt else [0, 0, 0, 0])
        rows.append(bytes(row))
    return png(size, b"".join(rows))


def png(size: int, raw: bytes) -> bytes:
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    for name, size, scale, rounded in [
        ("icon-192.png", 192, 1.0, True),
        ("icon-512.png", 512, 1.0, True),
        ("icon-maskable-512.png", 512, 0.8, False),
        ("apple-touch-icon.png", 180, 1.0, False),  # iOS rundet selbst ab
        ("favicon-32.png", 32, 1.2, True),
    ]:
        (OUT / name).write_bytes(render(size, scale, rounded))
        print("geschrieben:", OUT / name)
