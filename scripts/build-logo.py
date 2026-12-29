#!/usr/bin/env python3
"""Cleans the source Fauxtograph logo image and generates:
  1. Cleaned, dust-free, tightly-cropped transparent PNGs (light & dark themes)
  2. Truecolor quarter-block ANSI terminal art (assets/logo.ans)

Usage:
  python3 scripts/build-logo.py --clean <source_image> <out_png> <out_dark_png>
  python3 scripts/build-logo.py --ansi <logo.png> <out.ans> [columns]
"""
import collections
import sys
from PIL import Image

# Quarter-block characters indexed by bitmask:
# 1=upper-left, 2=upper-right, 4=lower-left, 8=lower-right.
BLOCKS = " ▘▝▀▖▌▞▛▗▚▐▜▄▙▟█"

# Terminal-friendly lifted palette matching the logo's slate (#1a1e23) & emerald (#2e7e58)
# so the emblem pops clearly on both dark and light terminals.
ANSI_SLATE = (0x62, 0x72, 0x84)
ANSI_GREEN = (0x3A, 0xA8, 0x73)
SRC_SLATE = (0x1A, 0x1E, 0x23)
SRC_GREEN = (0x2E, 0x7E, 0x58)


def remove_dust_specks(img: Image.Image, min_component_px: int = 40) -> Image.Image:
    """Removes tiny stray alpha specks outside the main logo shapes."""
    im = img.convert("RGBA").copy()
    w, h = im.size
    px = im.load()
    visited = bytearray(w * h)

    for y in range(h):
        for x in range(w):
            idx = y * w + x
            if visited[idx] or px[x, y][3] < 24:
                continue
            # Flood fill 8-connected alpha > 24 pixels
            comp = []
            q = collections.deque([(x, y)])
            visited[idx] = 1
            while q:
                cx, cy = q.popleft()
                comp.append((cx, cy))
                for ny in range(max(0, cy - 1), min(h, cy + 2)):
                    for nx in range(max(0, cx - 1), min(w, cx + 2)):
                        nidx = ny * w + nx
                        if not visited[nidx] and px[nx, ny][3] >= 24:
                            visited[nidx] = 1
                            q.append((nx, ny))
            if len(comp) < min_component_px:
                for cx, cy in comp:
                    px[cx, cy] = (0, 0, 0, 0)

    # Zero out any faint alpha noise (< 24) left in the background
    for y in range(h):
        for x in range(w):
            if px[x, y][3] < 24:
                px[x, y] = (0, 0, 0, 0)
    return im


def clean_logo(src_path: str, out_png: str, out_dark_png: str, max_height: int = 512) -> None:
    raw = Image.open(src_path).convert("RGBA")
    cleaned = remove_dust_specks(raw)
    bbox = cleaned.getbbox()
    if not bbox:
        raise RuntimeError("Logo image appears empty after cleaning")
    x0, y0, x1, y1 = bbox
    pad = 16
    cropped = cleaned.crop((max(0, x0 - pad), max(0, y0 - pad), min(cleaned.width, x1 + pad), min(cleaned.height, y1 + pad)))

    if cropped.height > max_height:
        scale = max_height / cropped.height
        cropped = cropped.resize((round(cropped.width * scale), max_height), Image.LANCZOS)

    cropped.save(out_png, "PNG", optimize=True)

    # Build a dark-background variant (light slate body + vibrant emerald accents)
    dark = cropped.copy()
    px = dark.load()
    for y in range(dark.height):
        for x in range(dark.width):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            # Distinguish green accents from dark charcoal slate
            if g > r * 1.25 and g > 60:
                # Gently brighten emerald for dark backgrounds while preserving anti-aliasing
                nr = min(255, round(r * 1.25))
                ng = min(255, round(g * 1.32))
                nb = min(255, round(b * 1.28))
                px[x, y] = (nr, ng, nb, a)
            else:
                # Map dark charcoal (#1a1e23) to crisp light slate (#cbd5e1) for dark backgrounds
                lum = (r + g + b) / 3.0
                # Preserve slight shading around edges
                factor = min(1.0, max(0.0, lum / 40.0))
                nr = round(185 + 24 * factor)
                ng = round(197 + 22 * factor)
                nb = round(212 + 18 * factor)
                px[x, y] = (nr, ng, nb, a)

    dark.save(out_dark_png, "PNG", optimize=True)
    print(f"Saved {out_png} ({cropped.width}x{cropped.height}) and {out_dark_png}")


def build_ansi(src_png: str, out_ans: str, columns: int = 20) -> None:
    image = Image.open(src_png).convert("RGBA")
    bbox = image.getbbox()
    if bbox:
        image = image.crop(bbox)
    # Terminal cells are roughly twice as tall as they are wide.
    rows = max(6, round(columns * image.height / image.width / 2))
    fine = 6
    sampled = image.resize((columns * 2 * fine, rows * 2 * fine), Image.LANCZOS)
    pixels = sampled.load()

    src_palette = [SRC_SLATE, SRC_GREEN]
    ansi_palette = [ANSI_SLATE, ANSI_GREEN]

    def quarter(qx: int, qy: int):
        votes = {}
        for dy in range(fine):
            for dx in range(fine):
                r, g, b, a = pixels[qx * fine + dx, qy * fine + dy]
                if a > 120:
                    near = min(
                        range(len(src_palette)),
                        key=lambda i: sum((p - q) ** 2 for p, q in zip(src_palette[i], (r, g, b))),
                    )
                    votes[near] = votes.get(near, 0) + 1
        if not votes:
            return None
        # Give thin emerald key features slightly higher sensitivity so details stay crisp
        if 1 in votes and votes[1] >= 0.22 * fine * fine:
            return 1
        colour = max(votes, key=votes.get)
        needed = 0.28 if colour == 1 else 0.45
        return colour if sum(votes.values()) >= needed * fine * fine else None

    lines = []
    for row in range(rows):
        line = ""
        end = 0
        for col in range(columns):
            quarters = [quarter(col * 2 + dx, row * 2 + dy) for dy in (0, 1) for dx in (0, 1)]
            colours = sorted({q for q in quarters if q is not None}, key=quarters.count, reverse=True)
            if not colours:
                line += " "
                continue
            front, back = colours[0], None
            if len(colours) > 1 and None not in quarters:
                back = colours[1]
            mask = sum(
                1 << i
                for i, q in enumerate(quarters)
                if (q == front if back is not None else q is not None)
            )
            line += "\033[38;2;%d;%d;%dm" % ansi_palette[front]
            if back is not None:
                line += "\033[48;2;%d;%d;%dm" % ansi_palette[back]
            line += BLOCKS[mask] + "\033[0m"
            end = len(line)
        lines.append(line[:end])

    with open(out_ans, "w", encoding="utf8") as fh:
        fh.write("\n".join(lines) + "\n")
    print(f"Saved {out_ans} ({columns} cols x {rows} rows)")


if __name__ == "__main__":
    mode = sys.argv[1] if len(sys.argv) > 1 else ""
    if mode == "--clean" and len(sys.argv) >= 5:
        clean_logo(sys.argv[2], sys.argv[3], sys.argv[4])
    elif mode == "--ansi" and len(sys.argv) >= 4:
        cols = int(sys.argv[4]) if len(sys.argv) >= 5 else 20
        build_ansi(sys.argv[2], sys.argv[3], cols)
    else:
        print(__doc__.strip(), file=sys.stderr)
        sys.exit(2)
