"""Builds the splash assets from the client's dark splash artwork (a badge on pure black).

Usage (from apps/mobile): python tool/make_splash_assets.py ../../assets/splashLogo.png assets/branding
Then: dart run flutter_native_splash:create

- splash_logo.png: 1080 px wide. flutter_native_splash treats it as the xxxhdpi image, so it shows
  270 dp wide on every phone, and the in-app SplashBrand uses the same size so nothing jumps.
- splash_logo_alpha.png: the same badge with the black turned into transparency (alpha = the
  brightest channel, colour un-composited from black). Over black it is identical to
  splash_logo.png; over the in-app wave background it has no visible box. Needs numpy.
- splash_android12.png: 1152 px square, black, artwork 780 px wide inside the 768 px circle
  Android 12+ crops the icon to.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

src, out = Path(sys.argv[1]), Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)
img = Image.open(src).convert("RGB")


def fit(width: int) -> Image.Image:
    return img.resize((width, round(img.height * width / img.width)), Image.LANCZOS)


fit(1080).save(out / "splash_logo.png", optimize=True)

opaque = np.asarray(fit(1080)).astype(np.float64)
alpha = opaque.max(axis=2)
rgb = np.clip(opaque * 255.0 / np.where(alpha > 0, alpha, 1)[..., None], 0, 255)
Image.fromarray(np.dstack([rgb, alpha]).round().astype(np.uint8), "RGBA").save(
    out / "splash_logo_alpha.png", optimize=True
)

logo = fit(780)
canvas = Image.new("RGB", (1152, 1152), (0, 0, 0))
canvas.paste(logo, ((1152 - logo.width) // 2, (1152 - logo.height) // 2))
canvas.save(out / "splash_android12.png", optimize=True)

for name in ("splash_logo.png", "splash_logo_alpha.png", "splash_android12.png"):
    f = out / name
    print(name, Image.open(f).size, f"{f.stat().st_size // 1024} KB")
