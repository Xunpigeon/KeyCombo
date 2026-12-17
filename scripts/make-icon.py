"""Renders build/icon.png, build/icon.ico and build/icon-mac.png for FallKeys.

Run: python scripts/make-icon.py
Motif: a waterfall of notes landing on a real keyboard, in the app's own colours.

The same artwork is exported two ways because the platforms frame icons differently:

- Windows (.ico) wants the rounded card to fill the whole canvas.
- macOS draws its own rounded-rect mask on top of whatever it is given, so artwork that
  already fills the canvas gets its corners eaten. The macOS variant therefore insets the
  card into the system's safe area (roughly 80% of the width, HD/2x friendly), which is
  the shape Apple's own icons use.
"""
from __future__ import annotations

import os
from PIL import Image, ImageDraw, ImageFilter

S = 3072  # supersampled canvas, downscaled to 1024 for antialiasing
OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "build")
# macOS: content occupies this fraction of the canvas, leaving the rest transparent.
MAC_CONTENT_RATIO = 0.82

BG_TOP = (26, 39, 64)
BG_BOTTOM = (11, 17, 28)
BORDER = (74, 104, 150)
WHITE_KEY = (243, 246, 251)
WHITE_KEY_EDGE = (196, 208, 224)
BLACK_KEY = (24, 33, 48)
JUDGE_LINE = (122, 174, 255)
NOTES = [(59, 141, 255), (255, 154, 60), (79, 209, 165)]


def px(value: float) -> float:
    return value * S


def vertical_gradient(top: tuple[int, int, int], bottom: tuple[int, int, int]) -> Image.Image:
    image = Image.new("RGB", (1, S))
    draw = ImageDraw.Draw(image)
    for y in range(S):
        t = y / (S - 1)
        draw.point((0, y), fill=tuple(round(top[i] + (bottom[i] - top[i]) * t) for i in range(3)))
    return image.resize((S, S), Image.NEAREST)


def rounded_bar(draw: ImageDraw.ImageDraw, x0: float, y0: float, x1: float, y1: float, color) -> None:
    radius = min(px(0.0625), (x1 - x0) / 2, (y1 - y0) / 2)
    draw.rounded_rectangle((x0, y0, x1, y1), radius=radius, fill=color)


def gradient_bar(target: Image.Image, color: tuple[int, int, int], cx: float, top: float, bottom: float) -> None:
    """A note bar with a stadium outline, lit from above so the cascade has depth."""
    left, right = round(px(cx - 0.0656)), round(px(cx + 0.0656))
    top_px, bottom_px = round(px(top)), round(px(bottom))
    height = max(2, bottom_px - top_px)
    strip = Image.new("RGBA", (1, height))
    tint = ImageDraw.Draw(strip)
    for y in range(height):
        factor = 1.18 - 0.34 * (y / (height - 1))
        tint.point((0, y), fill=tuple(min(255, round(channel * factor)) for channel in color) + (255,))
    bar = strip.resize((right - left, height), Image.BILINEAR)
    mask = Image.new("L", bar.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, bar.width - 1, bar.height - 1), radius=bar.width / 2, fill=255)
    target.paste(bar, (left, top_px), mask)


def main() -> None:
    canvas = Image.new("RGBA", (S, S), (0, 0, 0, 0))

    # Card: rounded square with a soft vertical gradient and a hairline border.
    radius = px(0.22)
    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, S - 1, S - 1), radius=radius, fill=255)
    card = vertical_gradient(BG_TOP, BG_BOTTOM).convert("RGBA")
    canvas.paste(card, (0, 0), mask)

    glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    glow_draw = ImageDraw.Draw(glow)
    for index, color in enumerate(NOTES):
        cx = (0.285, 0.5, 0.715)[index]
        top = (0.26, 0.19, 0.33)[index]
        bottom = (0.79, 0.62, 0.66)[index]
        rounded_bar(glow_draw, px(cx - 0.0656), px(top), px(cx + 0.0656), px(bottom), color + (140,))
    canvas.alpha_composite(glow.filter(ImageFilter.GaussianBlur(px(0.04))))

    draw = ImageDraw.Draw(canvas)

    # Keyboard bed: seven white keys, five black keys, sitting under the notes.
    bed_left, bed_right = px(0.085), px(0.915)
    bed_top, bed_bottom = px(0.735), px(0.925)
    draw.rounded_rectangle((bed_left, bed_top, bed_right, bed_bottom), radius=px(0.03), fill=WHITE_KEY)
    white = (bed_right - bed_left) / 7
    for i in range(1, 7):
        x = bed_left + white * i
        draw.line((x, bed_top + px(0.012), x, bed_bottom - px(0.006)), fill=WHITE_KEY_EDGE, width=round(px(0.006)))
    black_w = white * 0.6
    black_h = (bed_bottom - bed_top) * 0.62
    for i in (0, 1, 3, 4, 5):
        x = bed_left + white * (i + 1)
        draw.rounded_rectangle(
            (x - black_w / 2, bed_top, x + black_w / 2, bed_top + black_h), radius=px(0.008), fill=BLACK_KEY
        )

    # Judgment line the notes fall onto.
    draw.rounded_rectangle(
        (bed_left, bed_top - px(0.012), bed_right, bed_top + px(0.004)),
        radius=px(0.008),
        fill=JUDGE_LINE + (110,),
    )

    for index, color in enumerate(NOTES):
        cx = (0.285, 0.5, 0.715)[index]
        top = (0.26, 0.19, 0.33)[index]
        bottom = (0.79, 0.62, 0.66)[index]
        gradient_bar(canvas, color, cx, top, bottom)

    border = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(border).rounded_rectangle(
        (px(0.008), px(0.008), S - 1 - px(0.008), S - 1 - px(0.008)), radius=radius, outline=BORDER + (90,), width=round(px(0.008))
    )
    canvas.alpha_composite(border)

    icon = canvas.resize((1024, 1024), Image.LANCZOS)
    os.makedirs(OUT_DIR, exist_ok=True)
    icon.save(os.path.join(OUT_DIR, "icon.png"))
    icon.save(
        os.path.join(OUT_DIR, "icon.ico"),
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )

    # macOS variant: same artwork, inset into the safe area so Apple's own mask has room.
    inner = round(1024 * MAC_CONTENT_RATIO)
    offset = (1024 - inner) // 2
    mac_icon = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
    mac_icon.alpha_composite(icon.resize((inner, inner), Image.LANCZOS), (offset, offset))
    mac_icon.save(os.path.join(OUT_DIR, "icon-mac.png"))

    print("wrote", os.path.join(OUT_DIR, "icon.png"), os.path.join(OUT_DIR, "icon.ico"),
          "and icon-mac.png")


if __name__ == "__main__":
    main()
