"""Build 17 original 100x100 VP9 WEBM animated custom emojis for Football Live.

Follows Telegram's custom emoji rules:
- 100x100 px, VP9 (libvpx-vp9), alpha channel (yuva420p), no audio
- 2.0 s seamless loop at 20 fps (40 frames), <= 256 KB each
- Original flat geometric style, no logos, no brands, no real people, no flashing
- High contrast with subtle outlines so icons read clearly on dark and light backgrounds

Usage:
  python scripts/build_own_emoji.py            # build all 17 icons
  python scripts/build_own_emoji.py goal red   # rebuild only specific icons
"""
import math
import os
import shutil
import subprocess
import sys
import tempfile
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, "assets", "own_emoji")
PREVIEW_PATH = os.path.join(OUT_DIR, "_preview_sheet.png")

S = 400          # supersampled canvas size (downscaled to 100x100)
FINAL = 100
FPS = 20
FRAMES = 40      # 2.0 seconds

# Cohesive palette
WHITE = (255, 255, 255, 255)
INK = (24, 32, 48, 255)
SLATE = (51, 65, 85, 255)
GREEN = (16, 185, 129, 255)
GREEN_DARK = (5, 150, 105, 255)
RED = (239, 68, 68, 255)
RED_DARK = (185, 28, 28, 255)
YELLOW = (250, 204, 21, 255)
YELLOW_DARK = (202, 138, 4, 255)
BLUE = (59, 130, 246, 255)
BLUE_DARK = (29, 78, 216, 255)
GOLD = (245, 158, 11, 255)
GOLD_LIGHT = (253, 224, 71, 255)
CLEAR = (0, 0, 0, 0)


def ease(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3.0 - 2.0 * t)


def ball(d, cx, cy, r, rot=0.0):
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=WHITE, outline=INK, width=max(4, int(r * 0.16)))
    # Simple geometric pentagon + spokes (unbranded)
    pr = r * 0.42
    pts = []
    for i in range(5):
        a = rot + i * (2 * math.pi / 5) - math.pi / 2
        pts.append((cx + math.cos(a) * pr, cy + math.sin(a) * pr))
    d.polygon(pts, fill=INK)
    for x, y in pts:
        dx, dy = x - cx, y - cy
        d.line([x, y, cx + dx * 2.1, cy + dy * 2.1], fill=INK, width=max(3, int(r * 0.11)))


def draw_net(d, x0, y0, x1, y1, bulge=0.0):
    # Outer frame
    d.line([x0, y1, x0, y0, x1, y0, x1, y1], fill=WHITE, width=18)
    d.line([x0, y1, x0, y0, x1, y0, x1, y1], fill=INK, width=7)
    # Net mesh lines
    for i in range(1, 5):
        gx = x0 + (x1 - x0) * (i / 5)
        bx = bulge * math.sin(i / 5 * math.pi)
        d.line([gx, y0 + 10, gx + bx, y1 - 6], fill=(226, 232, 240, 220), width=5)
    for j in range(1, 4):
        gy = y0 + (y1 - y0) * (j / 4)
        by = bulge * 0.5 * math.sin(j / 4 * math.pi)
        d.line([x0 + 10, gy + by, x1 - 10, gy + by], fill=(226, 232, 240, 220), width=5)


def badge_bg(d, fill, outline=WHITE):
    d.ellipse([26, 26, 374, 374], fill=fill, outline=outline, width=14)
    d.ellipse([26, 26, 374, 374], outline=INK, width=4)


def draw_check(d, cx, cy, scale=1.0, prog=1.0, color=GREEN):
    p0 = (cx - 72 * scale, cy + 8 * scale)
    p1 = (cx - 18 * scale, cy + 64 * scale)
    p2 = (cx + 80 * scale, cy - 52 * scale)
    w_out = int(42 * scale)
    w_in = int(26 * scale)
    if prog <= 0:
        return
    seg1 = min(1.0, prog / 0.4)
    q1 = (p0[0] + (p1[0] - p0[0]) * seg1, p0[1] + (p1[1] - p0[1]) * seg1)
    d.line([p0, q1], fill=INK, width=w_out, joint="curve")
    d.line([p0, q1], fill=color, width=w_in, joint="curve")
    if prog > 0.4:
        seg2 = (prog - 0.4) / 0.6
        q2 = (p1[0] + (p2[0] - p1[0]) * seg2, p1[1] + (p2[1] - p1[1]) * seg2)
        d.line([p1, q2], fill=INK, width=w_out, joint="curve")
        d.line([p1, q2], fill=color, width=w_in, joint="curve")


def draw_cross(d, cx, cy, r=66, color=RED):
    d.line([cx - r, cy - r, cx + r, cy + r], fill=INK, width=42)
    d.line([cx + r, cy - r, cx - r, cy + r], fill=INK, width=42)
    d.line([cx - r, cy - r, cx + r, cy + r], fill=color, width=26)
    d.line([cx + r, cy - r, cx - r, cy + r], fill=color, width=26)


def frame_goal(t):
    im = Image.new("RGBA", (S, S), CLEAR)
    d = ImageDraw.Draw(im)
    # Thick simplified goal frame (only 2 vertical + 1 horizontal net line) so it reads crisp at 20 px
    bulge = 18 * math.sin(max(0.0, (t - 0.38) / 0.42) * math.pi) if 0.38 <= t <= 0.8 else 0.0
    x0, y0, x1, y1 = 42, 54, 358, 326
    # Few thick net lines
    d.line([148 + bulge * 0.6, y0 + 18, 148 + bulge * 0.6, y1 - 8], fill=(226, 232, 240, 235), width=14)
    d.line([252 + bulge * 0.6, y0 + 18, 252 + bulge * 0.6, y1 - 8], fill=(226, 232, 240, 235), width=14)
    d.line([x0 + 18, 190 + bulge * 0.3, x1 - 18, 190 + bulge * 0.3], fill=(226, 232, 240, 235), width=14)
    # Thick posts
    d.line([x0, y1, x0, y0, x1, y0, x1, y1], fill=WHITE, width=42)
    d.line([x0, y1, x0, y0, x1, y0, x1, y1], fill=INK, width=16)
    # Big ball filling more of the frame
    p = ease(min(1.0, t / 0.42))
    bx = 110 + (226 - 110) * p
    by = 290 - 92 * math.sin(p * math.pi * 0.78)
    ball(d, bx, by, 92 - 8 * p, rot=t * 2 * math.pi)
    return im


def frame_assist(t):
    im = Image.new("RGBA", (S, S), CLEAR)
    d = ImageDraw.Draw(im)
    # Real low-cut football boot seen from the side, large, kicking the ball
    swing = math.sin(min(1.0, t / 0.48) * math.pi)
    kp = ease(max(0.0, (t - 0.20) / 0.58))
    # Ball
    bx = 266 + 66 * kp
    by = 236 - 86 * math.sin(kp * math.pi * 0.85)
    ball(d, bx, by, 68, rot=kp * 2 * math.pi)
    # Low-cut boot (side profile, unbranded, bold blue with white sole & studs)
    ox = -22 + 34 * swing
    oy = 16 - 12 * swing
    boot = [
        (36 + ox, 186 + oy),   # heel top
        (78 + ox, 186 + oy),   # ankle collar dip
        (112 + ox, 206 + oy),  # low-cut collar
        (146 + ox, 174 + oy),  # tongue
        (190 + ox, 212 + oy),  # instep
        (246 + ox, 250 + oy),  # toe box
        (254 + ox, 286 + oy),  # toe tip
        (32 + ox, 286 + oy),   # heel base
    ]
    d.polygon(boot, fill=BLUE, outline=INK, width=16)
    # White soleplate
    d.rounded_rectangle([32 + ox, 274 + oy, 252 + ox, 300 + oy], radius=10, fill=WHITE, outline=INK, width=10)
    # Studs (4 firm-ground studs)
    for sx in (48, 96, 178, 224):
        d.polygon([(sx + ox, 298 + oy), (sx + 18 + ox, 298 + oy), (sx + 14 + ox, 326 + oy), (sx + 4 + ox, 326 + oy)], fill=INK)
    # Simple white lace stripes on instep
    for lx, ly in ((152, 202), (170, 216), (188, 230)):
        d.line([lx + ox, ly + oy, lx + 12 + ox, ly - 10 + oy], fill=WHITE, width=10)
    return im


def frame_pen_scored(t):
    im = Image.new("RGBA", (S, S), CLEAR)
    d = ImageDraw.Draw(im)
    # Simple goal corner hint + BIG bold green check mark
    d.line([44, 170, 44, 48, 356, 48, 356, 170], fill=WHITE, width=28)
    d.line([44, 170, 44, 48, 356, 48, 356, 170], fill=INK, width=10)
    ball(d, 200, 126, 48, rot=t * 2 * math.pi)
    prog = ease(min(1.0, t / 0.45))
    draw_check(d, 200, 260, scale=1.45, prog=prog, color=GREEN)
    return im


def frame_pen_missed(t):
    im = Image.new("RGBA", (S, S), CLEAR)
    d = ImageDraw.Draw(im)
    p = ease(min(1.0, t / 0.5))
    # Ball sailing high/wide past top-right
    ball(d, 250 + 50 * p, 120 - 30 * p, 48, rot=p * 2 * math.pi)
    # BIG bold red cross filling the main area
    draw_cross(d, 192, 224, r=104, color=RED)
    return im


def frame_no_goal(t):
    im = Image.new("RGBA", (S, S), CLEAR)
    d = ImageDraw.Draw(im)
    draw_net(d, 68, 92, 332, 298)
    ball(d, 200, 198, 56, rot=0.3)
    scale = 0.85 + 0.15 * math.sin(t * 2 * math.pi)
    r = 128 * scale
    d.ellipse([200 - r, 200 - r, 200 + r, 200 + r], outline=INK, width=42)
    d.ellipse([200 - r, 200 - r, 200 + r, 200 + r], outline=RED, width=26)
    d.line([200 - r * 0.72, 200 - r * 0.72, 200 + r * 0.72, 200 + r * 0.72], fill=INK, width=40)
    d.line([200 - r * 0.72, 200 - r * 0.72, 200 + r * 0.72, 200 + r * 0.72], fill=RED, width=24)
    return im


def draw_card(d, cx, cy, w, h, fill, edge, angle=0.0):
    card = Image.new("RGBA", (S, S), CLEAR)
    cd = ImageDraw.Draw(card)
    x0, y0, x1, y1 = cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2
    cd.rounded_rectangle([x0, y0, x1, y1], radius=34, fill=fill, outline=INK, width=18)
    cd.rounded_rectangle([x0 + 14, y0 + 14, x1 - 14, y1 - 14], radius=22, outline=edge, width=8)
    rot = card.rotate(angle, resample=Image.BICUBIC, center=(cx, cy))
    return rot


def frame_yellow(t):
    im = Image.new("RGBA", (S, S), CLEAR)
    rise = 18 * math.sin(t * 2 * math.pi)
    ang = 8 * math.sin(t * 2 * math.pi)
    im.alpha_composite(draw_card(None, 200, 202 - rise, 190, 260, YELLOW, YELLOW_DARK, angle=ang))
    return im


def frame_second_yellow(t):
    im = Image.new("RGBA", (S, S), CLEAR)
    fan = ease(min(1.0, t / 0.5)) * (1.0 if t < 0.78 else max(0.0, (1.0 - t) / 0.22))
    im.alpha_composite(draw_card(None, 200 - 46 * fan, 210, 152, 214, YELLOW, YELLOW_DARK, angle=-14 * fan))
    im.alpha_composite(draw_card(None, 200 + 46 * fan, 192, 152, 214, YELLOW, YELLOW_DARK, angle=14 * fan))
    return im


def frame_red(t):
    im = Image.new("RGBA", (S, S), CLEAR)
    rise = 18 * math.sin(t * 2 * math.pi)
    ang = -7 * math.sin(t * 2 * math.pi)
    im.alpha_composite(draw_card(None, 200, 202 - rise, 190, 260, RED, RED_DARK, angle=ang))
    return im


def frame_offside(t):
    im = Image.new("RGBA", (S, S), CLEAR)
    d = ImageDraw.Draw(im)
    # Entire linesman flag kept well inside 400x400 safe margins at every frame of the animation!
    ang = -10 + 16 * math.sin(t * 2 * math.pi)
    rad = math.radians(ang)
    px, py = 112, 344
    tx = px + math.sin(rad + 0.16) * 236
    ty = py - math.cos(rad + 0.16) * 236
    # Flag pennant strictly inside [x: tx..tx+155, y: ty..ty+120]
    fx = min(358, tx + 150)
    fy = max(46, ty + 28)
    mx, my = min(300, tx + 42), ty + 128
    # Flag: bold checkered yellow/red pennant
    d.polygon([(tx, ty), (fx, fy), (mx, my)], fill=YELLOW, outline=INK, width=14)
    d.polygon([(tx, ty), ((tx + fx) / 2, (ty + fy) / 2), ((tx + mx) / 2, (ty + my) / 2)], fill=RED, outline=INK, width=8)
    # Pole
    d.line([px, py, tx, ty], fill=WHITE, width=30)
    d.line([px, py, tx, ty], fill=INK, width=12)
    return im


def draw_monitor(d):
    d.rounded_rectangle([42, 72, 358, 278], radius=28, fill=SLATE, outline=INK, width=14)
    d.rounded_rectangle([62, 92, 338, 258], radius=16, fill=BLUE_DARK)
    d.rectangle([176, 278, 224, 316], fill=SLATE, outline=INK, width=10)
    d.rounded_rectangle([120, 314, 280, 342], radius=14, fill=SLATE, outline=INK, width=10)


def frame_var_check(t):
    im = Image.new("RGBA", (S, S), CLEAR)
    d = ImageDraw.Draw(im)
    draw_monitor(d)
    # Smooth rotating radar arc + magnifying lens
    start = (t * 360) % 360
    d.arc([136, 114, 264, 242], start=start, end=start + 130, fill=YELLOW, width=18)
    d.ellipse([156, 134, 244, 222], outline=WHITE, width=12)
    return im


def frame_var_decision(t):
    im = Image.new("RGBA", (S, S), CLEAR)
    d = ImageDraw.Draw(im)
    draw_monitor(d)
    prog = ease(min(1.0, t / 0.5))
    draw_check(d, 200, 178, scale=0.95, prog=prog, color=GREEN)
    return im


def frame_var_cancelled(t):
    im = Image.new("RGBA", (S, S), CLEAR)
    d = ImageDraw.Draw(im)
    draw_monitor(d)
    draw_cross(d, 200, 175, r=62, color=RED)
    return im


def frame_stadium(t):
    im = Image.new("RGBA", (S, S), CLEAR)
    d = ImageDraw.Draw(im)
    # Floodlight glow turning on smoothly (0.2 -> 1.0 -> 0.5)
    glow = 0.25 + 0.75 * math.sin(t * math.pi)
    ga = int(190 * glow)
    for lx in (90, 310):
        # Pole
        d.line([lx, 176, lx, 86], fill=WHITE, width=22)
        d.line([lx, 176, lx, 86], fill=INK, width=8)
        # Light cone
        d.polygon([(lx, 96), (lx - 58, 220), (lx + 58, 220)], fill=(253, 224, 71, int(ga * 0.45)))
        # Floodlight lamp head
        d.rounded_rectangle([lx - 26, 68, lx + 26, 102], radius=10, fill=YELLOW if glow > 0.4 else SLATE, outline=INK, width=8)
    # Stadium bowl (flat geometric, unbranded)
    d.rounded_rectangle([38, 176, 362, 326], radius=48, fill=SLATE, outline=INK, width=16)
    d.ellipse([64, 212, 336, 304], fill=GREEN_DARK, outline=WHITE, width=10)
    # Center pitch line
    d.line([200, 218, 200, 298], fill=WHITE, width=8)
    d.ellipse([172, 240, 228, 276], outline=WHITE, width=8)
    return im


def frame_sub(t):
    im = Image.new("RGBA", (S, S), CLEAR)
    d = ImageDraw.Draw(im)
    bob = 18 * math.sin(t * 2 * math.pi)
    # Green UP arrow (left)
    uy = 190 - bob
    d.polygon([(126, uy - 108), (192, uy - 24), (154, uy - 24), (154, uy + 108), (98, uy + 108), (98, uy - 24), (60, uy - 24)],
              fill=GREEN, outline=INK, width=12)
    # Red DOWN arrow (right)
    dy = 210 + bob
    d.polygon([(274, dy + 108), (208, dy + 24), (246, dy + 24), (246, dy - 108), (302, dy - 108), (302, dy + 24), (340, dy + 24)],
              fill=RED, outline=INK, width=12)
    return im


def frame_kickoff(t):
    im = Image.new("RGBA", (S, S), CLEAR)
    d = ImageDraw.Draw(im)
    badge_bg(d, GREEN_DARK)
    d.line([200, 42, 200, 358], fill=WHITE, width=10)
    d.ellipse([128, 128, 272, 272], outline=WHITE, width=10)
    # Gentle expanding kickoff pulse
    pr = 30 + 36 * ease(t)
    alpha = int(200 * (1.0 - t))
    d.ellipse([200 - pr, 200 - pr, 200 + pr, 200 + pr], outline=(255, 255, 255, alpha), width=8)
    ball(d, 200, 200, 38, rot=t * 2 * math.pi)
    return im


def frame_halftime(t):
    im = Image.new("RGBA", (S, S), CLEAR)
    d = ImageDraw.Draw(im)
    badge_bg(d, SLATE)
    scale = 1.0 + 0.06 * math.sin(t * 2 * math.pi)
    bw, bh = 46 * scale, 136 * scale
    d.rounded_rectangle([144 - bw / 2, 200 - bh / 2, 144 + bw / 2, 200 + bh / 2], radius=16, fill=WHITE, outline=INK, width=8)
    d.rounded_rectangle([256 - bw / 2, 200 - bh / 2, 256 + bw / 2, 200 + bh / 2], radius=16, fill=WHITE, outline=INK, width=8)
    return im


def frame_fulltime(t):
    im = Image.new("RGBA", (S, S), CLEAR)
    d = ImageDraw.Draw(im)
    # Pole
    d.line([88, 344, 88, 72], fill=WHITE, width=28)
    d.line([88, 344, 88, 72], fill=INK, width=10)
    # Waving 4x3 checkered flag
    rows, cols = 3, 4
    fw, fh = 228, 168
    x0, y0 = 100, 86
    cw, ch = fw / cols, fh / rows
    for r in range(rows):
        for c in range(cols):
            wy = 12 * math.sin(t * 2 * math.pi + c * 0.9)
            wy2 = 12 * math.sin(t * 2 * math.pi + (c + 1) * 0.9)
            fill = INK if (r + c) % 2 == 0 else WHITE
            pts = [
                (x0 + c * cw, y0 + r * ch + wy),
                (x0 + (c + 1) * cw, y0 + r * ch + wy2),
                (x0 + (c + 1) * cw, y0 + (r + 1) * ch + wy2),
                (x0 + c * cw, y0 + (r + 1) * ch + wy),
            ]
            d.polygon(pts, fill=fill, outline=INK, width=4)
    return im


def frame_extra_time(t):
    im = Image.new("RGBA", (S, S), CLEAR)
    d = ImageDraw.Draw(im)
    # Stopwatch crown
    d.rounded_rectangle([168, 42, 232, 74], radius=12, fill=YELLOW, outline=INK, width=8)
    d.ellipse([66, 74, 334, 342], fill=WHITE, outline=INK, width=18)
    d.ellipse([86, 94, 314, 322], outline=BLUE, width=12)
    # Sweep hand
    a = t * 2 * math.pi - math.pi / 2
    d.line([200, 208, 200 + math.cos(a) * 86, 208 + math.sin(a) * 86], fill=RED, width=18)
    d.ellipse([184, 192, 216, 224], fill=INK)
    # Small + badge
    d.ellipse([264, 260, 354, 350], fill=GREEN, outline=INK, width=10)
    d.line([309, 282, 309, 328], fill=WHITE, width=14)
    d.line([286, 305, 332, 305], fill=WHITE, width=14)
    return im


def frame_winner(t):
    im = Image.new("RGBA", (S, S), CLEAR)
    d = ImageDraw.Draw(im)
    # Gentle floating gold trophy
    dy = 10 * math.sin(t * 2 * math.pi)
    # Handles
    d.arc([58, 92 + dy, 168, 206 + dy], start=90, end=270, fill=GOLD, width=22)
    d.arc([232, 92 + dy, 342, 206 + dy], start=270, end=90, fill=GOLD, width=22)
    # Cup body
    cup = [(110, 74 + dy), (290, 74 + dy), (262, 222 + dy), (138, 222 + dy)]
    d.polygon(cup, fill=GOLD, outline=INK, width=14)
    d.polygon([(140, 92 + dy), (174, 92 + dy), (168, 192 + dy), (150, 192 + dy)], fill=GOLD_LIGHT)
    # Stem & base
    d.rectangle([176, 222 + dy, 224, 288 + dy], fill=GOLD, outline=INK, width=12)
    d.rounded_rectangle([120, 286 + dy, 280, 332 + dy], radius=14, fill=INK)
    d.rounded_rectangle([136, 294 + dy, 264, 324 + dy], radius=10, fill=GOLD)
    return im


ICONS = [
    ("goal", "⚽", frame_goal),
    ("assist", "👟", frame_assist),
    ("pen_scored", "✅", frame_pen_scored),
    ("pen_missed", "❌", frame_pen_missed),
    ("no_goal", "🚫", frame_no_goal),
    ("yellow", "🟨", frame_yellow),
    ("second_yellow", "🟨", frame_second_yellow),
    ("red", "🟥", frame_red),
    ("offside", "🚩", frame_offside),
    ("var_check", "🖥", frame_var_check),
    ("var_decision", "🖥", frame_var_decision),
    ("var_cancelled", "🖥", frame_var_cancelled),
    ("sub", "🔄", frame_sub),
    ("kickoff", "🟢", frame_kickoff),
    ("halftime", "⏸", frame_halftime),
    ("fulltime", "🏁", frame_fulltime),
    ("extra_time", "⏱", frame_extra_time),
    ("winner", "🏆", frame_winner),
    ("stadium", "🏟", frame_stadium),
]


def encode_webm(frame_fn, out_path):
    tmp = tempfile.mkdtemp(prefix="emoji_")
    try:
        mid = None
        for i in range(FRAMES):
            t = i / FRAMES
            im = frame_fn(t).resize((FINAL, FINAL), Image.LANCZOS)
            if i == FRAMES // 2:
                mid = im.copy()
            im.save(os.path.join(tmp, f"f_{i:03d}.png"))
        cmd = [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-framerate", str(FPS),
            "-i", os.path.join(tmp, "f_%03d.png"),
            "-c:v", "libvpx-vp9",
            "-pix_fmt", "yuva420p",
            "-b:v", "0", "-crf", "32",
            "-an", "-t", "2",
            out_path,
        ]
        subprocess.run(cmd, check=True)
        size = os.path.getsize(out_path)
        if size > 256 * 1024:
            raise RuntimeError(f"{out_path} exceeds 256 KB ({size} bytes)")
        return size, mid
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    only = set(sys.argv[1:])
    previews = []
    for name, fallback, fn in ICONS:
        if only and name not in only:
            continue
        out_path = os.path.join(OUT_DIR, f"{name}.webm")
        size, mid = encode_webm(fn, out_path)
        previews.append((name, mid, size))
        print(f"built {name:14s} -> {size // 1024:2d} KB ({size} B)")

    if not only and previews:
        cols, cell = 6, 120
        rows = (len(previews) + cols - 1) // cols
        sheet = Image.new("RGB", (cols * cell, rows * (cell + 22)), (30, 41, 59))
        from PIL import ImageDraw as ID
        d = ID.Draw(sheet)
        for i, (name, im, _sz) in enumerate(previews):
            r, c = divmod(i, cols)
            x, y = c * cell, r * (cell + 22)
            # Half dark, half light backdrop to verify readability on both themes!
            d.rectangle([x, y, x + cell // 2, y + cell], fill=(30, 41, 59))
            d.rectangle([x + cell // 2, y, x + cell - 2, y + cell], fill=(241, 245, 249))
            sheet.paste(im, (x + (cell - FINAL) // 2, y + (cell - FINAL) // 2), im)
            d.text((x + 6, y + cell + 3), name, fill=(248, 250, 252))
        sheet.save(PREVIEW_PATH)
        print(f"saved preview sheet: {PREVIEW_PATH}")


if __name__ == "__main__":
    main()
