"""Blender bundles OpenImageIO; OpenCV wheels no longer read EXR. blender -b -P tools/cellar/exr2npy.py -- build"""
import sys, glob, numpy as np, OpenImageIO as oiio
for f in glob.glob(sys.argv[-1] + "/*.exr"):
    a = oiio.ImageBuf(f).get_pixels(oiio.FLOAT)[..., :3]
    np.save(f[:-4] + ".npy", a[..., ::-1].astype("float32")); print("NPY", f, a.shape)
