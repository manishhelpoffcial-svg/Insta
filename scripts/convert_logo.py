import os
import sys

src = os.path.abspath(os.path.join(os.path.dirname(__file__), '../app/src/main/res/drawable/ic_instagram_logo_source.jpg'))
dest = os.path.abspath(os.path.join(os.path.dirname(__file__), '../app/src/main/res/drawable/ic_instagram_logo.png'))

if not os.path.exists(src):
    print(f"Source file not found: {src}")
    sys.exit(0)

try:
    from PIL import Image
    im = Image.open(src).convert('RGBA')
    datas = im.getdata()
    new_data = []
    for item in datas:
        lum = (item[0] + item[1] + item[2]) // 3
        if lum < 35:
            new_data.append((255, 255, 255, 0))
        else:
            new_data.append((255, 255, 255, lum))
    im.putdata(new_data)
    
    # Crop tightly to the bounding box of the non-transparent pixels (removes outer black canvas)
    bbox = im.getbbox()
    if bbox:
        pad = 4
        left = max(0, bbox[0] - pad)
        upper = max(0, bbox[1] - pad)
        right = min(im.width, bbox[2] + pad)
        lower = min(im.height, bbox[3] + pad)
        im = im.crop((left, upper, right, lower))

    im.save(dest, 'PNG')
    print(f"Successfully generated cropped logo {dest} ({im.size[0]}x{im.size[1]})")
except Exception as e:
    print(f"Error converting logo: {e}")
