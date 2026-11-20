# 앱 아이콘(PNG/ICO)을 public/icon.svg 와 같은 디자인으로 그린다. (Pillow 필요)
import sys
from pathlib import Path
from PIL import Image, ImageDraw

root = Path(__file__).resolve().parent.parent
S = 1024  # 고해상도로 그린 뒤 축소

def draw(full_bleed=False):
    img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    k = S / 512
    if full_bleed:
        d.rectangle([0, 0, S, S], fill='#1f2430')
        pad = 0.12  # 마스커블 아이콘은 안전 영역 안쪽으로 줄인다
    else:
        d.rounded_rectangle([0, 0, S - 1, S - 1], radius=int(112 * k), fill='#1f2430')
        pad = 0.0
    def t(x, y):
        c = S / 2
        f = 1 - pad * 2
        return (c + (x * k - c) * f, c + (y * k - c) * f)
    # 문서 모양 (오른쪽 위가 접힌 종이)
    paper = [t(150, 96), t(300, 96), t(386, 182), t(386, 400), t(362, 424), t(150, 424), t(126, 400), t(126, 120)]
    d.polygon(paper, fill='#ffffff')
    d.polygon([t(300, 96), t(386, 182), t(324, 182), t(300, 158)], fill='#c9d6ff')
    for (y, w, color) in [(236, 168, '#3b6cf6'), (282, 168, '#9fb4f9'), (328, 110, '#9fb4f9')]:
        x0, y0 = t(172, y)
        x1, y1 = t(172 + w, y + 18)
        d.rounded_rectangle([x0, y0, x1, y1], radius=int(9 * k * (1 - pad * 2)), fill=color)
    return img

base = draw()
base.resize((512, 512), Image.LANCZOS).save(root / 'build' / 'icon.png')
base.resize((192, 192), Image.LANCZOS).save(root / 'public' / 'icons' / 'icon-192.png')
base.resize((512, 512), Image.LANCZOS).save(root / 'public' / 'icons' / 'icon-512.png')
draw(full_bleed=True).resize((512, 512), Image.LANCZOS).save(root / 'public' / 'icons' / 'maskable-512.png')
base.save(root / 'build' / 'icon.ico', sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
print('icons written')
