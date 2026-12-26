"""Charts to train on, and the camera that ruins them.

NumPy and Pillow only. The page renderer runs as its own small process, so it must not pull in torch.
`degrade` is the reference for src/demos/restore/degrade.ts. The two are compared in tests/restore-parity.mjs.
"""
import functools
import math
import os
import struct
import sys
import time
from multiprocessing import shared_memory
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

SCALE = 3          # one degraded pixel covers 3 x 3 sharp pixels
MAX_RADIUS = 6.0   # radius of the defocus disc, in sharp pixels, when blur = 1
MAX_MOTION = 8.0   # longest camera shake, in sharp pixels
MAX_NOISE = 0.03

PAGE_W, PAGE_H = 192, 144   # training pages are quarter charts: small, but whole, with real margins
CHART_W, CHART_H = 384, 288
SS = 4                      # text is drawn 4x too large and averaged down, which hides font hinting

UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
LOWER = UPPER.lower()
DIGITS = "0123456789"
MARKS = ".,?!&-'@"
CHARSET = UPPER + LOWER + DIGITS + MARKS

# ---------------------------------------------------------------- fonts

ROOT = Path(__file__).resolve().parents[2]
ATKINSON = ROOT / "node_modules/@fontsource-variable/atkinson-hyperlegible-mono/files/atkinson-hyperlegible-mono-latin-wght-normal.woff2"
WINDOWS = Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts"

# Windows fonts are read from the system for training only and never copied into the project.
SYSTEM_TRAIN = """arial arialbd ariali ariblk bahnschrift calibri calibrib calibril cambriab candara candarab
comic constan constanb corbel corbelb cour courbd ebrima framd gadugi impact lucon micross pala palab palai
segoeui segoeuib segoeuil seguisb seguibl sylfaen tahoma tahomabd times timesbd timesi Roboto-Regular
SourceSans3-Regular HPSimplified_Rg HPSimplified_Bd""".split()

# Whole families that training never sees, in any weight.
HELD_OUT = ["verdana", "verdanab", "georgia", "georgiab", "trebuc", "trebucbd", "consola", "consolab"]


def prepare_fonts(cache: Path, anybody: Path | None) -> dict[str, list[str]]:
    """Cut fixed weights and widths out of the two variable site fonts. Runs once, then reads the cache."""
    cache.mkdir(parents=True, exist_ok=True)
    jobs = [("atkinson", ATKINSON, {"wght": w}) for w in (200, 300, 400, 500, 600, 700, 800)]
    if anybody:
        jobs += [("anybody", anybody, {"wdth": wd, "wght": wt})
                 for wd in (50, 75, 100, 125, 150) for wt in (250, 400, 550, 700, 900)]
    groups: dict[str, list[str]] = {"atkinson": [], "anybody": [], "system": [], "held": []}
    for name, source, axes in jobs:
        out = cache / f"{name}-{'-'.join(str(v) for v in axes.values())}.ttf"
        if not out.exists():
            from fontTools.ttLib import TTFont
            from fontTools.varLib import instancer
            font = instancer.instantiateVariableFont(TTFont(source), axes)
            font.flavor = None
            font.save(out)
        groups[name].append(str(out))
    for group, names in (("system", SYSTEM_TRAIN), ("held", HELD_OUT)):
        groups[group] = [str(WINDOWS / f"{n}.ttf") for n in names if (WINDOWS / f"{n}.ttf").exists()]
    return groups


@functools.lru_cache(maxsize=400)
def load_font(path: str, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(path, size)


@functools.lru_cache(maxsize=None)
def cap_ratio(path: str) -> float:
    """Height of a capital letter as a share of the font size, so rows are sized by what the eye sees."""
    top, bottom = load_font(path, 400).getbbox("H", anchor="ls")[1::2]
    return (bottom - top) / 400


# ---------------------------------------------------------------- drawing

def draw_row(draw, text, font_path, cap, x, baseline, spacing, align="center", ink=255):
    """One row of letters. `cap` is the capital height in sharp pixels, `spacing` is extra room in em."""
    size = max(4, round(cap * SS / cap_ratio(font_path)))
    font = load_font(font_path, size)
    steps = [font.getlength(c) + spacing * size for c in text]
    width = sum(steps) - spacing * size
    left = x * SS - (width / 2 if align == "center" else 0)
    for c, step in zip(text, steps):
        draw.text((round(left), round(baseline * SS)), c, font=font, fill=ink, anchor="ls")
        left += step
    return width / SS


def finish(canvas: Image.Image, angle=0.0) -> np.ndarray:
    if angle:
        canvas = canvas.rotate(angle, Image.BILINEAR)
    return np.asarray(canvas.reduce(SS), np.uint8)


def random_text(rng, n, pool):
    return "".join(pool[i] for i in rng.integers(0, len(pool), n))


def random_pool(rng):
    r = rng.random()
    if r < 0.50: return UPPER
    if r < 0.62: return UPPER + DIGITS
    if r < 0.76: return LOWER
    if r < 0.88: return UPPER + LOWER
    if r < 0.94: return CHARSET
    return UPPER + DIGITS + MARKS * 3


def pick_font(rng, fonts):
    r = rng.random()
    group = fonts["atkinson"] if r < 0.28 else fonts["anybody"] if r < 0.48 else fonts["system"]
    group = group or fonts["system"]
    return group[rng.integers(len(group))]


def random_page(rng, fonts, spread=0.0) -> np.ndarray:
    """One training page as ink: 0 is bare paper, 255 is solid black.

    `spread` is how far the blur will smear this page, in sharp pixels. Letters much smaller than twice that
    are gone for good. Training on them would only add noise, so letter sizes follow the blur and stay around
    the edge of what can still be recovered.
    """
    canvas = Image.new("L", (PAGE_W * SS, PAGE_H * SS), 0)
    draw = ImageDraw.Draw(canvas)
    ink = 255 if rng.random() < 0.85 else int(rng.integers(190, 255))
    kind = rng.random()
    margin = rng.uniform(-4, 12)
    if kind < 0.62:                                   # an eye chart: every row smaller than the last
        smallest = max(rng.uniform(7, 11), spread * rng.uniform(1.8, 3.2))
        cap = math.exp(rng.uniform(math.log(smallest), math.log(64)))
        shrink = rng.uniform(0.62, 0.92)
        y = margin + cap
        one_font, pool = pick_font(rng, fonts), random_pool(rng)
        mixed = rng.random() < 0.3
        while y < PAGE_H + 4:
            path = pick_font(rng, fonts) if mixed else one_font
            spacing = rng.uniform(0.0, 0.7)
            room = PAGE_W * rng.uniform(0.6, 1.02)
            n = max(1, int(room / (cap * (1.0 + 1.3 * spacing))))
            draw_row(draw, random_text(rng, min(n, 22), pool), path, cap, PAGE_W / 2 + rng.uniform(-6, 6), y, spacing, ink=ink)
            gap = cap * rng.uniform(0.35, 0.9)
            cap = max(smallest, cap * shrink)
            y += gap + cap
    elif kind < 0.96:                                 # plain lines of small text
        path, pool = pick_font(rng, fonts), random_pool(rng)
        cap = max(rng.uniform(7, 14), spread * rng.uniform(2.0, 4.5))
        spacing, leading = rng.uniform(0, 0.15), rng.uniform(1.5, 2.3)
        y = margin + cap
        while y < PAGE_H + 4:
            x = margin
            while x < PAGE_W - margin:
                word = random_text(rng, rng.integers(1, 9), pool)
                x += draw_row(draw, word, path, cap, x, y, spacing, "left", ink) + cap * 0.7
            y += cap * leading
    else:                                             # a few huge letters
        path = pick_font(rng, fonts)
        cap = rng.uniform(50, 110)
        draw_row(draw, random_text(rng, rng.integers(1, 4), random_pool(rng)), path, cap,
                 PAGE_W / 2 + rng.uniform(-20, 20), PAGE_H / 2 + cap / 2, rng.uniform(0, 0.2), ink=ink)
    angle = float(np.clip(rng.normal(0, 1.6), -4, 4)) if rng.random() < 0.4 else 0.0
    page = finish(canvas, angle)
    if rng.random() < 0.3:                            # browsers thicken or thin text edges a little
        page = (255 * (page / 255.0) ** rng.uniform(0.7, 1.35)).astype(np.uint8)
    return page


CHART_CAPS = (62, 42, 30, 22, 17, 13, 10)             # capital heights of the test chart, in sharp pixels


def eye_chart(rng, font_path, pool=UPPER, rows=None, w=CHART_W, h=CHART_H, caps=CHART_CAPS):
    """The layout the page shows: centred rows, one more letter each time. Returns ink and the letter boxes."""
    canvas = Image.new("L", (w * SS, h * SS), 0)
    draw = ImageDraw.Draw(canvas)
    gap = (h - sum(caps)) / (len(caps) + 1)
    y, boxes, texts = 0.0, [], []
    for i, cap in enumerate(caps):
        y += gap + cap
        text = rows[i] if rows else random_text(rng, (1, 3, 5, 7, 9, 11, 13)[min(i, 6)], pool)
        size = max(4, round(cap * SS / cap_ratio(font_path)))
        font, spacing = load_font(font_path, size), 0.45
        steps = [font.getlength(c) + spacing * size for c in text]
        width = sum(steps) - spacing * size
        if width > (w - 12) * SS:                     # wide typefaces: close the letters up until they fit
            spacing = max(0.02, spacing - (width - (w - 12) * SS) / size / max(1, len(text) - 1))
            steps = [font.getlength(c) + spacing * size for c in text]
            width = sum(steps) - spacing * size
        left = w * SS / 2 - width / 2
        for c, step in zip(text, steps):
            draw.text((round(left), round(y * SS)), c, font=font, fill=255, anchor="ls")
            boxes.append((c, cap, (left + (step - spacing * size) / 2) / SS, y - cap / 2))
            left += step
        texts.append(text)
    return finish(canvas), boxes, texts


# ---------------------------------------------------------------- degradation

def disc_kernel(radius: float) -> np.ndarray:
    """A point out of focus lands on the sensor as a flat disc. The rim is anti-aliased."""
    n = math.ceil(radius)
    y, x = np.mgrid[-n:n + 1, -n:n + 1]
    k = np.clip(radius + 0.5 - np.sqrt(x * x + y * y), 0, 1)
    return k / k.sum()


def motion_kernel(length: float, degrees: float) -> np.ndarray:
    """A straight smear. Positive angles turn clockwise on screen, like rotate() in CSS."""
    n = math.ceil(length / 2) + 1
    k = np.zeros((2 * n + 1, 2 * n + 1))
    steps = 4 * math.ceil(length) + 1
    for i in range(steps):
        t = length * (i / (steps - 1) - 0.5) if steps > 1 else 0.0
        x, y = n + t * math.cos(math.radians(degrees)), n + t * math.sin(math.radians(degrees))
        x0, y0 = math.floor(x), math.floor(y)
        fx, fy = x - x0, y - y0
        k[y0, x0] += (1 - fx) * (1 - fy)
        k[y0, x0 + 1] += fx * (1 - fy)
        k[y0 + 1, x0] += (1 - fx) * fy
        k[y0 + 1, x0 + 1] += fx * fy
    return k / k.sum()


def full_convolve(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    out = np.zeros((a.shape[0] + b.shape[0] - 1, a.shape[1] + b.shape[1] - 1))
    for (y, x), v in np.ndenumerate(b):
        if v:
            out[y:y + a.shape[0], x:x + a.shape[1]] += v * a
    return out


def blur_kernel(blur: float, motion: float, angle: float) -> np.ndarray:
    k = disc_kernel(blur * MAX_RADIUS)
    return full_convolve(k, motion_kernel(motion, angle)) if motion > 0 else k


def mulberry32(seed: int, n: int) -> np.ndarray:
    """The first n numbers of the generator the site uses, all at once."""
    a = np.uint32(seed & 0xFFFFFFFF) + np.arange(1, n + 1, dtype=np.uint32) * np.uint32(0x6D2B79F5)
    t = (a ^ (a >> np.uint32(15))) * (a | np.uint32(1))
    t = (t + (t ^ (t >> np.uint32(7))) * (t | np.uint32(61))) ^ t
    return (t ^ (t >> np.uint32(14))).astype(np.float64) / 4294967296.0


def gaussian(seed: int, n: int) -> np.ndarray:
    u = mulberry32(seed, n + (n & 1)).reshape(-1, 2)
    r = np.sqrt(-2 * np.log(1 - u[:, 0]))
    return np.stack([r * np.cos(2 * np.pi * u[:, 1]), r * np.sin(2 * np.pi * u[:, 1])], 1).reshape(-1)[:n]


def degrade(sharp: np.ndarray, blur: float, motion: float, angle: float, noise: float, seed: int) -> np.ndarray:
    """Defocus, then shake, then an area downsample, then sensor noise. White paper = 1 in and out.

    Defocus and shake are both convolutions, so they are merged into one kernel. The work is done on
    ink (1 - brightness) because paper beyond the edge of the page then counts as zero.
    """
    h, w = sharp.shape
    k = blur_kernel(blur, motion, angle)
    n = k.shape[0] // 2
    pad = np.zeros((h + 2 * n, w + 2 * n))
    ink = 1.0 - sharp.astype(np.float64)
    for (y, x), v in np.ndenumerate(k):
        if v:
            pad[y:y + h, x:x + w] += v * ink
    spread = pad[n:n + h, n:n + w]
    small = spread.reshape(h // SCALE, SCALE, w // SCALE, SCALE).mean((1, 3))
    grain = noise * gaussian(seed, small.size).reshape(small.shape) if noise > 0 else 0.0
    return np.clip(1.0 - small + grain, 0, 1).astype(np.float32)


def degrade_page(ink: np.ndarray, kernel: np.ndarray) -> np.ndarray:
    """The same blur and downsample as `degrade`, without noise. Uses the FFT, so a big blur costs no more."""
    h, w = ink.shape
    n = kernel.shape[0] // 2
    shape = (h + 2 * n, w + 2 * n)
    spread = np.fft.irfft2(np.fft.rfft2(ink, shape) * np.fft.rfft2(kernel, shape), shape)[n:n + h, n:n + w]
    return spread.reshape(h // SCALE, SCALE, w // SCALE, SCALE).mean((1, 3)).astype(np.float32)


def random_damage(rng):
    """Any strength of defocus, a little more often strong than weak. One page in four was also shaken."""
    blur = rng.random() ** 0.8 if rng.random() > 0.04 else 0.0
    motion = rng.uniform(1, MAX_MOTION) if rng.random() < 0.25 else 0.0
    return blur, motion, rng.uniform(0, 180)


# ---------------------------------------------------------------- a pool of pages, refilled by a second process

HEADER = 24   # three counters: pages used by training, pages drawn, stop flag


class PagePool:
    """A ring of ready pages in shared memory. Training picks at random while the renderer overwrites old ones."""

    def __init__(self, slots=768, name=None):
        self.slots, self.owner = slots, name is None
        sharp, small = PAGE_W * PAGE_H, 4 * (PAGE_W // SCALE) * (PAGE_H // SCALE)
        self.shm = shared_memory.SharedMemory(name=name, create=self.owner, size=HEADER + slots * (sharp + small))
        self.small = np.ndarray((slots, PAGE_H // SCALE, PAGE_W // SCALE), np.float32, self.shm.buf, HEADER)
        self.sharp = np.ndarray((slots, PAGE_H, PAGE_W), np.uint8, self.shm.buf, HEADER + slots * small)
        if self.owner:
            self.shm.buf[:HEADER] = bytes(HEADER)

    def get(self, i):
        return struct.unpack_from("<q", self.shm.buf, 8 * i)[0]

    def put(self, i, v):
        struct.pack_into("<q", self.shm.buf, 8 * i, v)

    def close(self):
        self.put(2, 1)
        del self.sharp, self.small
        self.shm.close()
        if self.owner:
            self.shm.unlink()


def render_forever(name, slots, seed, reuse, cache, anybody):
    """Draw and blur pages until told to stop. Each one is used about `reuse` times before it is replaced."""
    pool, rng = PagePool(slots, name), np.random.default_rng(seed)
    fonts = prepare_fonts(Path(cache), Path(anybody) if anybody else None)
    drawn, last_used, last_seen = 0, -1, time.time()
    while not pool.get(2):
        used = pool.get(0)
        if used != last_used:
            last_used, last_seen = used, time.time()
        if time.time() - last_seen > 120:   # the trainer is gone
            break
        if drawn >= slots and drawn - slots > used / reuse:
            time.sleep(0.01)
            continue
        blur, motion, angle = random_damage(rng)
        page = random_page(rng, fonts, blur * MAX_RADIUS + 0.4 * motion)
        pool.sharp[drawn % slots] = page
        pool.small[drawn % slots] = degrade_page(page / 255.0, blur_kernel(blur, motion, angle))
        drawn += 1
        pool.put(1, drawn)


if __name__ == "__main__":
    name, slots, seed, reuse, cache, anybody = sys.argv[1:7]
    render_forever(name, int(slots), int(seed), float(reuse), cache, anybody)
