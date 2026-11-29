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
    im.save(dest, 'PNG')
    print(f"Successfully generated {dest} ({im.size[0]}x{im.size[1]})")
except Exception as e:
    print(f"Error converting logo: {e}")
