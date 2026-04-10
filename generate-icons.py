"""
generate-icons.py — Generates PNG icons for the YouTube Focus Mode extension.
Requires: pip install Pillow
Usage: python generate-icons.py
"""

import os
import math

try:
    from PIL import Image, ImageDraw
except ImportError:
    raise SystemExit("Pillow not found. Run: pip install Pillow")

SIZES = [16, 32, 48, 128]
OUT_DIR = os.path.join(os.path.dirname(__file__), "icons")
os.makedirs(OUT_DIR, exist_ok=True)


def draw_icon(size: int) -> Image.Image:
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    r = size // 2

    # Red circle
    draw.ellipse([0, 0, size - 1, size - 1], fill=(255, 0, 0, 255))

    # White play triangle
    tri_w = int(size * 0.45)
    tri_h = int(size * 0.50)
    cx, cy = size // 2, size // 2
    tx = cx - int(tri_w * 0.35)
    ty = cy - tri_h // 2
    triangle = [
        (tx, ty),
        (tx, ty + tri_h),
        (tx + tri_w, cy),
    ]
    draw.polygon(triangle, fill=(255, 255, 255, 255))

    return img


for size in SIZES:
    icon = draw_icon(size)
    out_path = os.path.join(OUT_DIR, f"icon{size}.png")
    icon.save(out_path, "PNG")
    print(f"Written: {out_path}")

print("Icons generated successfully.")
