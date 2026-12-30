"""Convert the raw RGBA frame dumped by build/tests/shm_live_probe.exe to PNG.

Usage: python native/tools/raw_to_png.py [in.rgba] [out.png]
"""
import os
import sys

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
build = os.path.join(os.path.dirname(HERE), "build")
src = sys.argv[1] if len(sys.argv) > 1 else os.path.join(build, "shm-live-frame.rgba")
dst = sys.argv[2] if len(sys.argv) > 2 else os.path.join(build, "evidence", "shm-live-frame.png")
data = open(src, "rb").read()
width, height = 1280, 720
if len(data) != width * height * 4:
    raise SystemExit(f"unexpected size {len(data)} (want {width * height * 4})")
Image.frombytes("RGBA", (width, height), data).convert("RGB").save(dst)
print("saved", dst, os.path.getsize(dst), "bytes")
