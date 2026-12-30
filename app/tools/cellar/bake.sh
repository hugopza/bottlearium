#!/bin/sh
# Rebuilds public/cellar. From app/: sh tools/cellar/bake.sh [samples=8] [scale=0.5] [pieces=all]
# Final quality: sh tools/cellar/bake.sh 48 1 (about 25 min). Needs Blender 5.3 and Python with numpy and opencv-python.
set -e
blender="${BLENDER:-blender}"
"$blender" -b --factory-startup --python-exit-code 1 -P tools/cellar/build_cellar.py -- build "${1:-8}" "${2:-0.5}" $3
"$blender" -b --factory-startup --python-exit-code 1 -P tools/cellar/exr2npy.py -- build
"${PYTHON:-python}" tools/cellar/pack_textures.py build public/cellar
cp build/cellar.glb build/layout.json public/cellar/
