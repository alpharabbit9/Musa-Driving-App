"""Renders the full-screen background artwork (Musa Platinum UI, Design.md §16.1):
matte surfaces separated by a few sharp, thin metallic curves. No bloom, no
haze, no smoky gradients: each curve is a crisp hairline edge with a short,
restrained shading falloff on one side, like light catching a machined panel.

    python tool/make_backgrounds.py assets/backgrounds/app_background_dark.webp --dark
    python tool/make_backgrounds.py assets/backgrounds/app_background_light.webp

Deterministic, procedural, needs numpy and Pillow. 850x1850, top-aligned and
`BoxFit.cover`ed by AppBackdrop, so the curves sit in the top third (behind
the greeting and hero) and one returns low on the page, behind the tab bar.

Contrast: the light artwork's darkest pixel stays near #E3E6EB, so secondary
text (#505359) keeps well over 4.5:1 anywhere on the bare background.
"""

import sys

import numpy as np
from PIL import Image

DARK = "--dark" in sys.argv[1:]
OUT_W, OUT_H = 850, 1850
SS = 2  # supersampling: hairlines stay sharp and anti-aliased
W, H = OUT_W * SS, OUT_H * SS

ys, xs = np.mgrid[0:H, 0:W].astype(np.float32)
u = xs / W  # 0..1 across
v = ys / OUT_W / SS  # in units of screen width, so curves keep their shape


def hex_rgb(value):
    value = value.lstrip("#")
    return np.array([int(value[i : i + 2], 16) for i in (0, 2, 4)], np.float32)


if DARK:
    TOP, BOTTOM = hex_rgb("#0E0F12"), hex_rgb("#08090B")
    SHADE = 8.0  # how much lighter the lit side of a panel gets (0-255)
    EDGE = np.array([200, 204, 212], np.float32)  # brushed silver
    EDGE_ALPHA = 0.8
    SHADOW = None
else:
    TOP, BOTTOM = hex_rgb("#F1F2F5"), hex_rgb("#F6F7F9")
    SHADE = -11.0  # light theme: the panel's far side falls into soft silver
    EDGE = np.array([255, 255, 255], np.float32)  # white highlight
    EDGE_ALPHA = 0.95
    SHADOW = (np.array([176, 182, 194], np.float32), 0.35)  # hairline under it

# Base: a near-flat vertical gradient (matte, no vignette).
t = (ys / H)[..., None]
img = TOP * (1 - t) + BOTTOM * t


def curve(a, b, c, d, phase):
    """y(x) in screen widths: a gentle cubic-ish sweep."""
    return lambda x: a + b * x + c * np.sin(np.pi * (x * d + phase))


# (y(x), shading side: +1 below the edge / -1 above, falloff width in px,
#  strength scale, highlight brightness profile across x)
CURVES = [
    (curve(0.30, -0.34, 0.10, 0.9, 0.05), +1, 170, 1.0, (0.0, 0.75)),
    (curve(0.62, -0.30, 0.08, 1.0, 0.20), +1, 210, 0.8, (0.25, 1.0)),
    # A faint counter-curve across the middle, so long empty stretches of a
    # short list still sit on a composed surface.
    (curve(1.12, 0.22, 0.05, 1.0, 0.10), -1, 240, 0.5, (0.0, 0.85)),
    (curve(1.98, -0.26, 0.06, 1.1, 0.00), -1, 160, 0.7, (0.3, 1.0)),
]

for fn, side, falloff, strength, (lo, hi) in CURVES:
    x = u[0]
    y = fn(x)
    dy = np.gradient(y, x)
    # Perpendicular distance (px at output scale) from each pixel to the curve.
    dist = (v - y[None, :]) * OUT_W / np.sqrt(1 + dy[None, :] ** 2)
    signed = dist * side

    # Panel shading: starts at the edge, fades out smoothly (no glow past it).
    ramp = np.clip(signed / falloff, 0, 1)
    shade = (1 - ramp) ** 2 * (signed > 0)
    img += (SHADE * strength * shade)[..., None]

    # The metallic edge: a 1.5px hairline, brightest mid-span and fading
    # at both ends, like a reflection sliding along a brushed rim.
    along = np.clip((x - lo) / (hi - lo), 0, 1)
    sheen = np.clip(np.sin(np.pi * along), 0, 1) ** 1.5
    line = np.clip(1 - np.abs(dist) / 0.75, 0, 1) * sheen[None, :]
    a = (EDGE_ALPHA * strength * line)[..., None]
    img = img * (1 - a) + EDGE * a

    if SHADOW is not None:
        colour, alpha = SHADOW
        # A second hairline just past the highlight, on the shaded side.
        off = np.clip(1 - np.abs(signed - 1.4) / 0.7, 0, 1) * sheen[None, :]
        a = (alpha * strength * off)[..., None]
        img = img * (1 - a) + colour * a

# A whisper of grain so large flat areas don't band on OLED panels.
rng = np.random.default_rng(11)
img += rng.normal(0, 0.6, (H, W, 1)).astype(np.float32)

out = Image.fromarray(np.clip(img, 0, 255).astype(np.uint8), "RGB")
out = out.resize((OUT_W, OUT_H), Image.LANCZOS)
out.save(sys.argv[1], "WEBP", quality=92, method=6)
lum = np.asarray(out.convert("L"))
print(f"{sys.argv[1]}: min {lum.min()} max {lum.max()}")
