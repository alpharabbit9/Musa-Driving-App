"""Builds the app's brand assets from the client's logo.

Usage (from apps/mobile): python tool/make_brand_assets.py ../../assets/logo.png assets/branding
Then: dart run flutter_launcher_icons && dart run flutter_native_splash:create
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

src, out = Path(sys.argv[1]), Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)

img = Image.open(src).convert("RGB")
arr = np.asarray(img).astype(np.int16)

# The badge sits on a white background: find its extent.
ink = arr.min(axis=2) < 225
ys, xs = np.nonzero(ink)
x0, x1, y0, y1 = xs.min(), xs.max(), ys.min(), ys.max()
cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
r = min(x1 - x0, y1 - y0) / 2
print(f"badge bbox x {x0}-{x1}, y {y0}-{y1}, centre ({cx:.0f},{cy:.0f}), radius {r:.0f}")

# The ribbon pokes out on the left/right, so a pure circle would clip it.
# Keep every non-white pixel (plus the circle), with a soft, anti-aliased edge.
scale = 4
w, h = img.size
mask_big = Image.new("L", (w * scale, h * scale), 0)
ImageDraw.Draw(mask_big).ellipse(
    [(cx - r) * scale, (cy - r) * scale, (cx + r) * scale, (cy + r) * scale], fill=255
)
circle = np.asarray(mask_big.resize((w, h), Image.LANCZOS)).astype(np.float32)
# Alpha from "distance to white" for the parts outside the circle (ribbon tips).
whiteness = (255 - arr.min(axis=2)).clip(0, 255).astype(np.float32)
soft = np.clip((whiteness - 12) * 4, 0, 255)
# Only the ribbon band (left/right tips); drop the soft drop-shadow elsewhere.
rows = np.arange(h)[:, None]
soft[((rows < cy) | (rows > cy + 0.5 * r))[:, 0], :] = 0
alpha = np.maximum(circle, soft).astype(np.uint8)

rgba = img.convert("RGBA")
rgba.putalpha(Image.fromarray(alpha))
side = int(max(x1 - x0, y1 - y0)) + 2
left, top = int(cx - side / 2), int(cy - side / 2)
badge = rgba.crop((left, top, left + side, top + side))


def canvas(size, logo_size, bg=(0, 0, 0, 0)):
    c = Image.new("RGBA", (size, size), bg)
    logo = badge.resize((logo_size, logo_size), Image.LANCZOS)
    off = (size - logo_size) // 2
    c.alpha_composite(logo, (off, off))
    return c


# In-app logo: transparent background, 768px (crisp up to 256dp at 3x).
badge.resize((768, 768), Image.LANCZOS).save(out / "logo.png", optimize=True)

# iOS + legacy Android launcher icon: no transparency allowed on iOS.
canvas(1024, 940, (255, 255, 255, 255)).convert("RGB").save(out / "app_icon.png", optimize=True)

# Android adaptive icon foreground: the badge inside the 66/108 safe zone.
canvas(1024, 620).save(out / "app_icon_foreground.png", optimize=True)

# The splash artwork (splash_logo.png, splash_android12.png) comes from the client's separate dark
# artwork: python tool/make_splash_assets.py ../../assets/splashLogo.png assets/branding

for f in sorted(out.iterdir()):
    print(f.name, Image.open(f).size, f"{f.stat().st_size // 1024} KB")
