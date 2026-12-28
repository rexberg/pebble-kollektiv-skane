#!/usr/bin/env python3
"""Generate app store icons, marketing banner and the watch menu icon for Kollektiv Skåne.

usage: python3 tools/store-assets.py store/screenshots-emery store
(DejaVu fonts, as on Debian: fonts-dejavu-core; needs Pillow)
"""
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

SHOTS, OUT = Path(sys.argv[1]), Path(sys.argv[2])
OUT.mkdir(parents=True, exist_ok=True)
NAVY = (0, 0, 85)
CYAN = (170, 255, 255)
WHITE = (255, 255, 255)
BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
REG = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"


def icon(size, rounded=True):
    s = 8  # supersample
    S = size * s
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([0, 0, S - 1, S - 1], radius=int(S * 0.22) if rounded else 0, fill=NAVY)
    # bus front
    bw, bh = S * 0.56, S * 0.60
    x0, y0 = (S - bw) / 2, S * 0.17
    x1, y1 = x0 + bw, y0 + bh
    d.rounded_rectangle([x0, y0, x1, y1], radius=int(S * 0.08), fill=WHITE)
    # destination sign + windshield
    m = bw * 0.10
    d.rounded_rectangle([x0 + m, y0 + bh * 0.08, x1 - m, y0 + bh * 0.20], radius=int(S * 0.015), fill=NAVY)
    d.rounded_rectangle([x0 + m, y0 + bh * 0.26, x1 - m, y0 + bh * 0.62], radius=int(S * 0.03), fill=CYAN)
    # headlights
    r = bw * 0.075
    for cx in (x0 + m + r, x1 - m - r):
        cy = y0 + bh * 0.80
        d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=NAVY)
    # wheels
    ww, wh = bw * 0.16, S * 0.07
    for wx in (x0 + bw * 0.10, x1 - bw * 0.10 - ww):
        d.rounded_rectangle([wx, y1 - 2, wx + ww, y1 + wh], radius=int(S * 0.02), fill=WHITE)
    return im.resize((size, size), Image.LANCZOS)


def menu_icon():
    """25x25 launcher icon: the store icon's bus drawn pixel by pixel (no anti-aliasing) so the watch shows it crisp."""
    im = Image.new("RGBA", (25, 25), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([0, 0, 24, 24], radius=5, fill=NAVY)
    d.rectangle([6, 4, 18, 18], fill=WHITE)              # bus body
    for x, y in ((6, 4), (18, 4), (6, 18), (18, 18)):    # rounded body corners
        d.point((x, y), fill=NAVY)
    d.rectangle([8, 6, 16, 6], fill=NAVY)                # destination sign
    d.rectangle([8, 8, 16, 12], fill=CYAN)               # windshield
    d.rectangle([8, 15, 9, 16], fill=NAVY)               # headlights
    d.rectangle([15, 15, 16, 16], fill=NAVY)
    d.rectangle([7, 19, 8, 20], fill=WHITE)              # wheels
    d.rectangle([16, 19, 17, 20], fill=WHITE)
    return im


def watch_frame(shot, scale):
    """Screenshot in a plain rounded bezel (banners may be framed; listing screenshots may not)."""
    sw, sh = int(shot.width * scale), int(shot.height * scale)
    pad = int(14 * scale)
    fr = Image.new("RGBA", (sw + 2 * pad, sh + 2 * pad), (0, 0, 0, 0))
    d = ImageDraw.Draw(fr)
    d.rounded_rectangle([0, 0, fr.width - 1, fr.height - 1], radius=int(26 * scale), fill=(28, 28, 32))
    fr.paste(shot.convert("RGB").resize((sw, sh), Image.NEAREST), (pad, pad))
    return fr


def banner():
    W, H = 720, 320
    im = Image.new("RGB", (W, H), NAVY)
    d = ImageDraw.Draw(im)
    ic = icon(72)
    im.paste(ic, (34, 40), ic)
    tf = ImageFont.truetype(BOLD, 31)
    d.text((34, 126), "Kollektiv", font=tf, fill=WHITE)
    d.text((34, 162), "Skåne", font=tf, fill=WHITE)
    f = ImageFont.truetype(REG, 15)
    for i, line in enumerate(["Live departures, trips", "and vehicle maps", "for Pebble Time 2"]):
        d.text((35, 212 + i * 21), line, font=f, fill=CYAN)
    shots = [Image.open(SHOTS / n) for n in ("2-trip.png", "5-map.png")]
    frames = [watch_frame(s, 1.0) for s in shots]
    gap = 14
    x = W - 22 - sum(f.width for f in frames) - gap * (len(frames) - 1)
    for fr in frames:
        im.paste(fr, (x, (H - fr.height) // 2), fr)
        x += fr.width + gap
    return im


icon(144).save(OUT / "icon-large-144.png")
icon(48).save(OUT / "icon-small-48.png")
banner().save(OUT / "banner-720x320.png")
menu = Path(__file__).resolve().parent.parent / "resources" / "images"
menu.mkdir(parents=True, exist_ok=True)
menu_icon().save(menu / "menu-icon.png")
print("ok")
