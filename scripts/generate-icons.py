"""Generate KindMeet PWA icons and favicon.

Usage: python3 scripts/generate-icons.py
Requires Pillow. Outputs PNG icons into assets/icons/.
"""
import math
import os

from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(__file__), "..", "assets", "icons")
PLUM = (75, 40, 64)
CORAL = (232, 111, 81)
CREAM = (251, 248, 243)
MINT = (156, 200, 180)


def heart_points(cx, cy, scale, steps=240):
    """Parametric heart curve points."""
    pts = []
    for i in range(steps):
        t = 2 * math.pi * i / steps
        x = 16 * math.sin(t) ** 3
        y = 13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t)
        pts.append((cx + x * scale, cy - y * scale))
    return pts


def draw_icon(size, background=True, maskable=False):
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if background:
        d.rectangle([0, 0, size, size], fill=PLUM)
    # Maskable icons need the art inside the 80% safe zone.
    k = 0.78 if maskable else 1.0
    s = size / 32 * 0.76 * k
    cx, cy = size / 2, size / 2 + size * 0.045
    d.polygon(heart_points(cx, cy, s), fill=CORAL)
    # Bloom: two small leaves sprouting from the heart notch, kept inside the canvas.
    leaf = size * 0.085 * k
    top = cy - 12.6 * s
    stem = max(2, int(size * 0.012))
    d.line([(cx, top + leaf * 0.6), (cx, top - leaf * 0.55)], fill=PLUM, width=stem)
    d.ellipse([cx - leaf * 1.05, top - leaf * 1.05, cx - leaf * 0.05, top - leaf * 0.05], fill=MINT)
    d.ellipse([cx + leaf * 0.05, top - leaf * 1.05, cx + leaf * 1.05, top - leaf * 0.05], fill=CREAM)
    return img


def main():
    os.makedirs(ROOT, exist_ok=True)
    draw_icon(192).save(os.path.join(ROOT, "icon-192.png"))
    draw_icon(512).save(os.path.join(ROOT, "icon-512.png"))
    draw_icon(512, maskable=True).save(os.path.join(ROOT, "icon-maskable-512.png"))
    draw_icon(180, background=True).convert("RGB").save(os.path.join(ROOT, "apple-touch-icon.png"))
    draw_icon(64).save(os.path.join(ROOT, "favicon-64.png"))
    print("icons written to", os.path.abspath(ROOT))


if __name__ == "__main__":
    main()
