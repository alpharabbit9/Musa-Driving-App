"""Renders the dashboard hero photo: a close, low-angle view of an asphalt
road with dashed lane markings curving away, shallow depth of field.

    python tool/make_hero_road.py assets/images/hero_road.webp
    python tool/make_hero_road.py assets/images/hero_road_day.webp --day

The default is the dusk version for the dark theme; --day renders a
bright, pale-asphalt version that sits under the light theme's pearl wash.

Procedural (no stock photo licence to track). Deterministic: same seed, same
image. Needs numpy and Pillow.
"""

import sys

import numpy as np
from PIL import Image, ImageFilter

DAY = "--day" in sys.argv[1:]
SEED = 7
OUT_W, OUT_H = 1200, 560
SS = 2  # supersampling for clean dash edges
W, H = OUT_W * SS, OUT_H * SS

rng = np.random.default_rng(SEED)

# Camera: low over the road, horizon just above the frame.
F = 0.62 * W  # focal length in pixels
CAM_H = 0.6
HORIZON_Y = -0.03 * H

ys, xs = np.mgrid[0:H, 0:W].astype(np.float32)
z = F * CAM_H / (ys - HORIZON_Y)  # distance along the road (m)
u = (xs - 0.5 * W) * z / F  # lateral position (m)

# Lane line: runs off to the right and bends further with distance.
X0, A, K = -0.05, 0.3, 0.0155
line = X0 + A * z + K * z * z
slope = A + 2 * K * z
perp = (u - line) / np.sqrt(1 + slope * slope)
# Arc length along the line, for the dash pattern.
s = z * np.sqrt(1 + A * A) + 2 * K * K * z**3 / 3

# --- Asphalt texture, sampled in road coordinates so grain recedes. ---
TEX = 2048
TEX_M = 12.0  # metres covered by the texture tile


def noise_tile(cells):
    small = rng.random((cells, cells)).astype(np.float32)
    img = Image.fromarray((small * 255).astype(np.uint8)).resize(
        (TEX, TEX), Image.BICUBIC
    )
    return np.asarray(img, dtype=np.float32) / 255.0


grain = rng.random((TEX, TEX)).astype(np.float32)
grain = np.asarray(
    Image.fromarray((grain * 255).astype(np.uint8)).filter(
        ImageFilter.GaussianBlur(0.7)
    ),
    dtype=np.float32,
) / 255.0
blotch = 0.6 * noise_tile(24) + 0.4 * noise_tile(96)
stones = (rng.random((TEX, TEX)) > 0.985).astype(np.float32)
stones = np.asarray(
    Image.fromarray((stones * 255).astype(np.uint8)).filter(
        ImageFilter.GaussianBlur(1.2)
    ),
    dtype=np.float32,
) / 255.0


def sample(tex, uu, zz):
    ix = np.floor((uu / TEX_M) * TEX).astype(np.int64) % TEX
    iz = np.floor((zz / TEX_M) * TEX).astype(np.int64) % TEX
    return tex[iz, ix]


g = sample(grain, u, z)
b = sample(blotch, u * 0.5, z * 0.5)
st = sample(stones, u, z)

if DAY:
    asphalt = 0.52 + 0.09 * (g - 0.5) + 0.08 * (b - 0.5) + 0.14 * st
else:
    asphalt = 0.19 + 0.10 * (g - 0.5) + 0.06 * (b - 0.5) + 0.22 * st
# Light falls from the far right; the near-left edge sits in shade.
if DAY:
    light = 0.92 + 0.16 * (xs / W) * (1 - 0.35 * ys / H)
else:
    light = 0.75 + 0.45 * (xs / W) * (1 - 0.35 * ys / H)
asphalt = asphalt * light

# --- Dashed centre line, worn edges. ---
HALF_W = 0.055
dash_on = np.mod(s - 0.7, 2.2) < 1.0
edge = np.clip((HALF_W - np.abs(perp)) / (0.004 * z + 0.002), 0, 1)
wear = 0.82 + 0.18 * sample(blotch, u * 3, z * 3) - 0.25 * (g > 0.82)
paint = edge * dash_on * np.clip(wear, 0, 1)
paint_lum = (0.97 if DAY else 0.86) * np.minimum(light, 1.03)

lum = asphalt * (1 - paint) + paint_lum * paint

# Cool, slightly silver grade to match the glass UI.
rgb = np.stack([lum * 0.95, lum * 0.98, lum * 1.04], axis=-1)
rgb = np.clip(rgb, 0, 1)
img = Image.fromarray((rgb * 255).astype(np.uint8))

# --- Depth of field: sharp in front, soft towards the top. ---
levels = [img] + [img.filter(ImageFilter.GaussianBlur(r * SS)) for r in (2, 5, 11)]
arrs = [np.asarray(l, dtype=np.float32) for l in levels]
# 0 near (bottom) .. 3 far (top)
d = np.clip((z - 1.0) / 7.0, 0, 1) ** 0.7 * 3
out = np.zeros_like(arrs[0])
for i in range(3):
    wgt = np.clip(1 - np.abs(d - i), 0, 1)[..., None]
    out += arrs[i] * wgt
wgt = np.clip(d - 2, 0, 1)[..., None]
out += arrs[3] * wgt

# Soft haze and a few out-of-focus lights near the far end.
haze = np.clip(1 - ys / (0.45 * H), 0, 1) ** 2 * np.clip(xs / W - 0.3, 0, 1)
out += (haze * (80 if DAY else 45))[..., None] * np.array([0.92, 0.96, 1.0])
bokeh = np.zeros((H, W), dtype=np.float32)
for _ in range(10):
    cx = rng.uniform(0.6, 1.0) * W
    cy = rng.uniform(-0.04, 0.12) * H
    r = rng.uniform(0.012, 0.03) * H
    a = rng.uniform(0.1, 0.3)
    bokeh += a * np.exp(-(((xs - cx) ** 2 + (ys - cy) ** 2) / (2 * r * r)))
out += (np.clip(bokeh, 0, 1) * 60)[..., None] * np.array([0.95, 0.97, 1.0])

# Vignette.
vx = (xs / W - 0.62) / 0.75
vy = (ys / H - 0.55) / 0.9
vig = np.clip(1 - (0.2 if DAY else 0.55) * (vx * vx + vy * vy), 0.35, 1)
out *= vig[..., None]

# Film grain at output resolution keeps it photographic.
final = Image.fromarray(np.clip(out, 0, 255).astype(np.uint8)).resize(
    (OUT_W, OUT_H), Image.LANCZOS
)
f = np.asarray(final, dtype=np.float32)
f += rng.normal(0, 2.2, (OUT_H, OUT_W, 1))
final = Image.fromarray(np.clip(f, 0, 255).astype(np.uint8))

paths = [a for a in sys.argv[1:] if not a.startswith("--")]
out_path = paths[0] if paths else "hero_road.webp"
final.save(out_path, "WEBP", quality=86, method=6)
print("wrote", out_path, final.size)
