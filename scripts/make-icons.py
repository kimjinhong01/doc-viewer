# 앱 아이콘을 public/icon.svg 와 같은 디자인으로 그린다. (Pillow 필요)
#  - build/icon.png, build/icon.ico           Windows 앱
#  - public/icons/*.png                        웹앱(PWA)
#  - android/app/src/main/res/... (있으면)     안드로이드 앱 아이콘·시작 화면
from pathlib import Path
from PIL import Image, ImageDraw

root = Path(__file__).resolve().parent.parent
S = 1024  # 고해상도로 그린 뒤 축소
BG = '#1f2430'


def draw(mode='rounded', scale=1.0):
    """mode: rounded(모서리 둥근 배경) / full(꽉 찬 배경) / circle(원형 배경) / none(배경 없음)"""
    img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    k = S / 512
    if mode == 'rounded':
        d.rounded_rectangle([0, 0, S - 1, S - 1], radius=int(112 * k), fill=BG)
    elif mode == 'full':
        d.rectangle([0, 0, S, S], fill=BG)
    elif mode == 'circle':
        d.ellipse([0, 0, S - 1, S - 1], fill=BG)

    def t(x, y):
        c = S / 2
        return (c + (x * k - c) * scale, c + (y * k - c) * scale)

    paper = [t(150, 96), t(300, 96), t(386, 182), t(386, 400), t(362, 424), t(150, 424), t(126, 400), t(126, 120)]
    d.polygon(paper, fill='#ffffff')
    d.polygon([t(300, 96), t(386, 182), t(324, 182), t(300, 158)], fill='#c9d6ff')
    for (y, w, color) in [(236, 168, '#3b6cf6'), (282, 168, '#9fb4f9'), (328, 110, '#9fb4f9')]:
        x0, y0 = t(172, y)
        x1, y1 = t(172 + w, y + 18)
        d.rounded_rectangle([x0, y0, x1, y1], radius=int(9 * k * scale), fill=color)
    return img


def save(img, path, size):
    path.parent.mkdir(parents=True, exist_ok=True)
    img.resize(size, Image.LANCZOS).save(path)


base = draw()
save(base, root / 'build' / 'icon.png', (512, 512))
save(base, root / 'public' / 'icons' / 'icon-192.png', (192, 192))
save(base, root / 'public' / 'icons' / 'icon-512.png', (512, 512))
save(draw('full', 0.76), root / 'public' / 'icons' / 'maskable-512.png', (512, 512))
base.save(root / 'build' / 'icon.ico', sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])

res = root / 'android' / 'app' / 'src' / 'main' / 'res'
if res.exists():
    densities = {'mdpi': 1, 'hdpi': 1.5, 'xhdpi': 2, 'xxhdpi': 3, 'xxxhdpi': 4}
    legacy = draw('rounded', 0.9)
    rnd = draw('circle', 0.78)
    # 적응형 아이콘: 108dp 중 가운데 66dp 만 항상 보인다 → 그림을 작게
    fg = draw('none', 0.6)
    for name, f in densities.items():
        save(legacy, res / f'mipmap-{name}' / 'ic_launcher.png', (int(48 * f),) * 2)
        save(rnd, res / f'mipmap-{name}' / 'ic_launcher_round.png', (int(48 * f),) * 2)
        save(fg, res / f'mipmap-{name}' / 'ic_launcher_foreground.png', (int(108 * f),) * 2)

    # 시작 화면: 어두운 배경 가운데 아이콘
    icon = draw('none', 1.0)
    for p in res.glob('drawable*/splash.png'):
        w, h = Image.open(p).size
        canvas = Image.new('RGB', (w, h), BG)
        s = int(min(w, h) * 0.32)
        canvas.paste(icon.resize((s, s), Image.LANCZOS), ((w - s) // 2, (h - s) // 2), icon.resize((s, s), Image.LANCZOS))
        canvas.save(p)
    (res / 'values' / 'ic_launcher_background.xml').write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#1F2430</color>\n</resources>\n',
        encoding='utf-8',
    )
    print('android icons written')

print('icons written')
