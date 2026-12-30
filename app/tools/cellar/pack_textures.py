"""Denoises the baked light (EXR) and writes web-ready textures. python tools/cellar/pack_textures.py build public/cellar"""
import sys, json
import cv2, numpy as np
src, dst = sys.argv[1:3]; scales = {}
for n in ("bay_shell", "bay_furniture", "end", "entry"):
    im = np.load(f"{src}/{n}.npy")
    lg = np.log1p(np.clip(im, 0, 50))
    lg = cv2.medianBlur(lg, 3); lg = cv2.bilateralFilter(lg, 7, .25, 2.5)
    im = np.expm1(lg)
    scale = float(np.percentile(im, 99.8)); scales[n] = round(scale, 4)
    x = np.clip(im/scale, 0, 1); x = np.where(x <= .0031308, x*12.92, 1.055*np.maximum(x, 1e-9)**(1/2.4)-.055)
    if x.shape[0] > 1024: x = cv2.resize(x, (1024, 1024), interpolation=cv2.INTER_AREA)      # smooth light: half the texels look the same
    cv2.imwrite(f"{dst}/{n}.webp", (x*255+.5).astype(np.uint8), [cv2.IMWRITE_WEBP_QUALITY, 92])
env = cv2.imread(f"{src}/env.hdr", cv2.IMREAD_ANYDEPTH | cv2.IMREAD_COLOR)
cv2.imwrite(f"{dst}/env.hdr", cv2.resize(env, (512, 256), interpolation=cv2.INTER_AREA))
json.dump(scales, open(f"{dst}/light.json", "w")); print(scales)
