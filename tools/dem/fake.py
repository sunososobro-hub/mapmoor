"""A made-up height model in the form of the one of the Ministry of the Interior (GeoTIFF, TWD97 / TM2, 20 m), to try build.py without it:
hills, sea level, places below it, the highest it can hold, and holes with no data.   python3 tools/dem/fake.py fake.tif"""
import sys
import numpy as np
from PIL import Image, TiffImagePlugin, TiffTags

PIXEL, LEFT, TOP, WIDTH, HEIGHT, NODATA = 20, 280000, 2790000, 4000, 5000, -32767      # meters, meters, meters, pixels, pixels

y, x = np.mgrid[0:HEIGHT, 0:WIDTH].astype(np.float32)
height = 900 + 900 * np.sin(x / 310) * np.cos(y / 270) + 60 * np.sin(x / 7) * np.sin(y / 5) + np.random.default_rng(8).normal(0, 3, (HEIGHT, WIDTH))
height[:, :300] = 0
height[1000:1200, 1000:1400] = -480
height[3000:3050, 2000:2100] = 15800
height[(x - 2500) ** 2 + (y - 1500) ** 2 < 400 ** 2] = NODATA
height[::97, ::89] = NODATA
tags = TiffImagePlugin.ImageFileDirectory_v2()
for tag, values in ((33550, (float(PIXEL), float(PIXEL), 0.0)), (33922, (0.0, 0.0, 0.0, float(LEFT), float(TOP), 0.0))):
    tags.tagtype[tag] = TiffTags.DOUBLE
    tags[tag] = values
Image.fromarray(height.astype(np.float32)).save(sys.argv[1], tiffinfo=tags)
