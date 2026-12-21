from pathlib import Path
from PIL import Image, ImageDraw
root = Path(__file__).resolve().parents[1] / 'public' / 'icons'
root.mkdir(parents=True, exist_ok=True)
canvas = Image.new('RGB', (1024, 1024), '#236B65')
draw = ImageDraw.Draw(canvas)
# Original mark: a small starting point and one clear forward step.
draw.ellipse((246, 650, 374, 778), fill='white')
draw.line([(385, 639), (677, 347)], fill='white', width=96)
draw.line([(449, 347), (677, 347), (677, 575)], fill='white', width=96)
for name, size in [('icon-192.png', 192), ('icon-512.png', 512), ('apple-touch-icon.png', 180)]:
    canvas.resize((size, size), Image.Resampling.LANCZOS).save(root / name)
print(root)
