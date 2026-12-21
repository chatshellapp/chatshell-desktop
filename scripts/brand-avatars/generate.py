#!/usr/bin/env python3
"""Generate provider/model brand avatars for desktop, iOS, and Android.

Avatars are rendered from the lobe-icons `static-avatar` package
(references/libs/lobe-icons/packages/static-avatar/avatars), which already
carries each brand's original colors, background, and circle-safe padding.
Brands missing from lobe-icons are composed here from the official artwork
in `sources/` (or drawn as vectors when no usable artwork exists).

Every output is a square PNG with an opaque brand background, so it renders
correctly when clipped to a circle and in both light and dark themes.

Usage (from the workspace root that contains chatshell-desktop/):
    python3 chatshell-desktop/scripts/brand-avatars/generate.py
    python3 chatshell-desktop/scripts/brand-avatars/generate.py --check
"""

from __future__ import annotations

import argparse
import math
import sys
from pathlib import Path

from PIL import Image, ImageDraw

SIZE = 256
SUPERSAMPLE = 4

SCRIPT_DIR = Path(__file__).resolve().parent
WORKSPACE = SCRIPT_DIR.parents[2]
LOBE_AVATARS = WORKSPACE / 'references/libs/lobe-icons/packages/static-avatar/avatars'
LOBE_PNG = WORKSPACE / 'references/libs/lobe-icons/packages/static-png/light'
SOURCES = SCRIPT_DIR / 'sources'

DESKTOP = WORKSPACE / 'chatshell-desktop/src/assets/avatars'
IOS = WORKSPACE / 'chatshell-ios/Sources/ChatShellCore/Resources/Avatars'
ANDROID = WORKSPACE / 'chatshell-android/app/src/main/assets/avatars'

# Output asset name -> source. Sources are a lobe-icons static avatar name,
# `color:<name>` (lobe-icons color icon on white, for brands whose lobe avatar
# is monochrome although an original color mark exists), or `custom:<name>`
# (brands missing from lobe-icons, or whose lobe-icons artwork predates a
# rebrand; composed from the brand's own icon in `sources/`).
PROVIDERS: dict[str, str] = {
    'anthropic': 'anthropic',
    'azure': 'azure',
    'baichuan': 'baichuan',
    'baiducloud': 'custom:baiducloud',
    'bailian': 'bailian',
    'cerebras': 'cerebras',
    'cohere': 'color:cohere',
    'deepseek': 'deepseek',
    'doubleword': 'custom:doubleword',
    'fireworks': 'custom:fireworks',
    'galadriel': 'custom:galadriel',
    'github': 'github',
    'githubcopilot': 'githubcopilot',
    'google': 'google',
    'gpustack': 'custom:gpustack',
    'groq': 'custom:groq',
    'huggingface': 'huggingface',
    'hyperbolic': 'hyperbolic',
    'llamacpp': 'custom:llamacpp',
    'lmstudio': 'lmstudio',
    'mimo': 'xiaomimimo',
    'minimax': 'minimax',
    'mira': 'custom:mira',
    'mistral': 'color:mistral',
    'modelscope': 'modelscope',
    'moonshot': 'moonshot',
    'nvidia': 'nvidia',
    'ollama': 'ollama',
    'openai': 'openai',
    'opencode': 'opencode',
    'openrouter': 'openrouter',
    'ovms': 'custom:ovms',
    'perplexity': 'perplexity',
    'siliconflow': 'siliconcloud',
    'statecloud': 'statecloud',
    'stepfun': 'custom:stepfun',
    'tencentcloud': 'tencentcloud',
    'together': 'together',
    'venice': 'custom:venice',
    'volcengine': 'volcengine',
    'xai': 'custom:spacexsi',
    'yi': 'zeroone',
    'zai': 'zai',
    'zenmux': 'zenmux',
    # Zhipu's BigModel platform now carries the Z.ai mark.
    'zhipu': 'zai',
}

MODELS: dict[str, str] = {
    'aionlabs': 'aionlabs',
    'arcee': 'arcee',
    'aws': 'aws',
    'baai': 'baai',
    'baichuan': 'baichuan',
    'claude': 'claude',
    'codegeex': 'codegeex',
    'cohere': 'color:cohere',
    'copilot': 'copilot',
    'dbrx': 'dbrx',
    'deepseek': 'deepseek',
    'dolphin': 'custom:dolphin',
    'doubao': 'doubao',
    'flux': 'custom:bfl',
    'gemini': 'gemini',
    'gemma': 'gemma',
    'glm': 'zai',
    'google': 'google',
    'gpt': 'openai',
    'grok': 'grok',
    'groq': 'custom:groq',
    'hailuo': 'hailuo',
    'hunyuan': 'hunyuan',
    'ibm': 'ibm',
    'ideogram': 'custom:ideogram',
    'inception': 'custom:inception',
    'internlm': 'internlm',
    'jamba': 'ai21',
    'kimi': 'kimi',
    'kling': 'custom:kling',
    'ling': 'ling',
    'liquid': 'liquid',
    'llama': 'meta',
    'longcat': 'longcat',
    'microsoft': 'color:microsoft',
    'midjourney': 'midjourney',
    'mimo': 'xiaomimimo',
    'minimax': 'minimax',
    'mistral': 'color:mistral',
    'morph': 'morph',
    'muse': 'muse',
    'nous': 'nousresearch',
    'nova': 'nova',
    'nvidia': 'nvidia',
    'perplexity': 'perplexity',
    'poolside': 'poolside',
    'qwen': 'qwen',
    'recraft': 'recraft',
    'reka': 'reka',
    'rwkv': 'rwkv',
    'sakana': 'sakana',
    'spark': 'spark',
    'stability': 'stability',
    'stepfun': 'custom:stepfun',
    'thinkingmachines': 'custom:thinkingmachines',
    'upstage': 'upstage',
    'voyage': 'voyage',
    'wenxin': 'wenxin',
    'yi': 'yi',
}

# lobe-icons avatars whose mark reaches the circular edge: shrink the
# artwork around its center (on its solid background) by this factor.
SHRINK = {
    'grok': 0.86,
    'hailuo': 0.9,
    'midjourney': 0.9,
}

# Mobile bundles are flat (iOS resources are flattened by SwiftPM, Android
# uses a single assets folder), so model assets that share a name with a
# provider asset get a `model-` prefix there.
MOBILE_MODEL_PREFIX = 'model-'


def load_lobe(name: str) -> Image.Image:
    path = LOBE_AVATARS / f'{name}.webp'
    if not path.exists():
        raise SystemExit(f'lobe-icons avatar not found: {path}')
    img = Image.open(path).convert('RGB').resize((SIZE, SIZE), Image.LANCZOS)
    factor = SHRINK.get(name)
    if factor:
        inner = img.resize((round(SIZE * factor),) * 2, Image.LANCZOS)
        # Sample the edge midpoint: lobe avatars carry a faint border at the corners.
        canvas = Image.new('RGB', (SIZE, SIZE), img.getpixel((SIZE // 2, 2)))
        canvas.paste(inner, ((SIZE - inner.width) // 2, (SIZE - inner.height) // 2))
        img = canvas
    return img


def load_lobe_color(name: str, scale: float = 0.65) -> Image.Image:
    path = LOBE_PNG / f'{name}-color.png'
    if not path.exists():
        raise SystemExit(f'lobe-icons color icon not found: {path}')
    return place_mark(Image.open(path).convert('RGBA'), (255, 255, 255), scale)


def place_mark(mark: Image.Image, background: tuple[int, int, int], scale: float) -> Image.Image:
    """Center an RGBA mark on a solid background, fitting its bbox to `scale`."""
    bbox = mark.getchannel('A').getbbox()
    if bbox is None:
        raise SystemExit('mark is empty')
    mark = mark.crop(bbox)
    big = SIZE * SUPERSAMPLE
    target = big * scale
    ratio = target / max(mark.size)
    mark = mark.resize(
        (max(1, round(mark.width * ratio)), max(1, round(mark.height * ratio))), Image.LANCZOS
    )
    canvas = Image.new('RGBA', (big, big), background + (255,))
    canvas.alpha_composite(mark, ((big - mark.width) // 2, (big - mark.height) // 2))
    return canvas.convert('RGB').resize((SIZE, SIZE), Image.LANCZOS)


def extract_mark(
    src: Image.Image, background: tuple[int, int, int], threshold: float = 60.0
) -> Image.Image:
    """Turn pixels that differ from `background` into an RGBA mark.

    Alpha is derived from the color distance to the background, so
    anti-aliased edges are preserved instead of hard-thresholded.
    """
    src = src.convert('RGB')
    out = Image.new('RGBA', src.size)
    px_in = src.load()
    px_out = out.load()
    for y in range(src.height):
        for x in range(src.width):
            r, g, b = px_in[x, y]
            dist = math.dist((r, g, b), background)
            alpha = max(0.0, min(1.0, dist / threshold))
            if alpha == 0:
                px_out[x, y] = (0, 0, 0, 0)
                continue
            # Un-premultiply against the background to recover the mark color.
            cr = round(min(255, max(0, (r - background[0] * (1 - alpha)) / alpha)))
            cg = round(min(255, max(0, (g - background[1] * (1 - alpha)) / alpha)))
            cb = round(min(255, max(0, (b - background[2] * (1 - alpha)) / alpha)))
            px_out[x, y] = (cr, cg, cb, round(alpha * 255))
    return out


def official_mark(name: str, background: tuple[int, int, int], scale: float) -> Image.Image:
    """Center a transparent mark from `sources/` on its brand background.

    These sources are the brand's own icon artwork with the background shape
    removed (SVGs rasterized at 1024 px), so only the mark itself is stored.
    """
    return place_mark(Image.open(SOURCES / f'{name}.png').convert('RGBA'), background, scale)


def flat_mark(
    name: str, background: tuple[int, int, int], scale: float, threshold: float
) -> Image.Image:
    """Lift a mark off a raster icon drawn on a solid `background`."""
    src = Image.open(SOURCES / f'{name}.png').convert('RGBA')
    flat = Image.new('RGBA', src.size, background + (255,))
    flat.alpha_composite(src)
    return place_mark(extract_mark(flat, background, threshold), background, scale)


def custom_fireworks() -> Image.Image:
    # fireworks.ai/icon.svg: plum mark on off-white.
    return official_mark('fireworks', (249, 247, 245), 0.66)


def custom_groq() -> Image.Image:
    # groq.com/favicon.svg: white bolt on Groq orange.
    return official_mark('groq', (244, 62, 1), 0.56)


def custom_bfl() -> Image.Image:
    # Black Forest Labs (bfl.ai/icon0.svg): dark mountain mark on white.
    return official_mark('bfl', (255, 255, 255), 0.64)


def custom_galadriel() -> Image.Image:
    # galadriel.com/favicon.svg: cyan, pink and gold star on deep navy.
    return official_mark('galadriel', (13, 10, 31), 0.66)


def custom_stepfun() -> Image.Image:
    # stepfun.com/step_favicon.svg: black step blocks on white.
    return official_mark('stepfun', (255, 255, 255), 0.5)


def custom_dolphin() -> Image.Image:
    # dphn.ai/favicon.svg (an embedded 256 px PNG): white dolphin and sparkle
    # on a blue disc.
    return flat_mark('dolphin', (97, 129, 246), 0.64, threshold=200.0)


def custom_spacexsi() -> Image.Image:
    # SpaceX Super Intelligence, formerly xAI (spacexsi.com/icon.png): white
    # X with swoosh on black.
    return flat_mark('spacexsi', (0, 0, 0), 0.66, threshold=255.0)


def custom_venice() -> Image.Image:
    # venice.ai/favicon.png: navy crossed keys on cream.
    return flat_mark('venice', (255, 254, 250), 0.62, threshold=200.0)


def custom_kling() -> Image.Image:
    # kling.ai logo-180x180.png: white outlined loop on black.
    return flat_mark('kling', (0, 0, 0), 0.62, threshold=255.0)


def custom_inception() -> Image.Image:
    # Inception Labs' site icon: cream squares on deep teal-black.
    return flat_mark('inception', (4, 20, 20), 0.6, threshold=200.0)


def custom_ideogram() -> Image.Image:
    # ideogram.ai/favicon.svg (new brand, 2026-10): cream mark on charcoal.
    return official_mark('ideogram', (35, 36, 37), 0.64)


def custom_thinkingmachines() -> Image.Image:
    # Thinking Machines Lab's site icon is a charcoal rounded square on light
    # grey; drawn as vector geometry from its proportions.
    big = SIZE * SUPERSAMPLE
    img = Image.new('RGB', (big, big), (230, 231, 232))
    side = big * 0.56
    o = (big - side) / 2
    ImageDraw.Draw(img).rounded_rectangle(
        (o, o, o + side, o + side), radius=side * 0.12, fill=(49, 55, 61)
    )
    return img.resize((SIZE, SIZE), Image.LANCZOS)


def custom_baiducloud() -> Image.Image:
    # Baidu AI Cloud's current favicon (bce.bdstatic.com/img/newfavicon.ico,
    # 96 px; no larger copy is published): gradient cube on white.
    src = Image.open(SOURCES / 'baiducloud.png').convert('RGBA')
    src = src.resize((src.width * SUPERSAMPLE, src.height * SUPERSAMPLE), Image.LANCZOS)
    return place_mark(src, (255, 255, 255), 0.6)


def custom_mira() -> Image.Image:
    # Official apple-touch icon is 180px: rebuild the white mark at full size
    # on the brand's black background so edges stay crisp.
    src = Image.open(SOURCES / 'mira.png').convert('RGB')
    src = src.resize((src.width * SUPERSAMPLE, src.height * SUPERSAMPLE), Image.BICUBIC)
    mark = extract_mark(src, (0, 0, 0), threshold=255.0)
    return place_mark(mark, (0, 0, 0), 0.56)


def custom_gpustack() -> Image.Image:
    # Official org avatar has the gradient "G" mark on white.
    src = Image.open(SOURCES / 'gpustack.png').convert('RGBA')
    flat = Image.new('RGBA', src.size, (255, 255, 255, 255))
    flat.alpha_composite(src)
    mark = extract_mark(flat, (255, 255, 255), threshold=80.0)
    return place_mark(mark, (255, 255, 255), 0.62)


def custom_ovms() -> Image.Image:
    # OpenVINO Model Server: the OpenVINO "eye" mark (black ring, violet iris,
    # white highlight) redrawn as vector geometry from the official logo.
    big = SIZE * SUPERSAMPLE
    img = Image.new('RGB', (big, big), (255, 255, 255))
    draw = ImageDraw.Draw(img)
    c = big / 2
    outer = big * 0.31
    ring = outer * 0.24
    draw.ellipse((c - outer, c - outer, c + outer, c + outer), fill=(0, 0, 0))
    inner = outer - ring
    draw.ellipse((c - inner, c - inner, c + inner, c + inner), fill=(255, 255, 255))
    iris = outer * 0.47
    draw.ellipse((c - iris, c - iris, c + iris, c + iris), fill=(108, 36, 240))
    hr = iris * 0.3
    hx, hy = c + iris * 0.5, c - iris * 0.5
    draw.ellipse((hx - hr, hy - hr, hx + hr, hy + hr), fill=(255, 255, 255))
    return img.resize((SIZE, SIZE), Image.LANCZOS)


def custom_llamacpp() -> Image.Image:
    # llama.cpp's own macOS app icon (ui brand assets): white mark on a
    # charcoal rounded square. Drop the rounded square and re-center the mark
    # on the same charcoal so it fills the circle.
    bg = (63, 64, 64)
    src = Image.open(SOURCES / 'llamacpp.png').convert('RGBA')
    flat = Image.new('RGBA', src.size, bg + (255,))
    flat.alpha_composite(src)
    w, h = src.size
    inner = flat.crop((round(w * 0.2), round(h * 0.2), round(w * 0.8), round(h * 0.8)))
    mark = extract_mark(inner, bg, threshold=120.0)
    return place_mark(mark, bg, 0.58)


def convex_hull(points: list[tuple[int, int]]) -> list[tuple[int, int]]:
    """Andrew's monotone chain; returns the hull in counter-clockwise order."""
    pts = sorted(set(points))
    if len(pts) <= 2:
        return pts

    def cross(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])

    lower: list[tuple[int, int]] = []
    upper: list[tuple[int, int]] = []
    for p in pts:
        while len(lower) >= 2 and cross(lower[-2], lower[-1], p) <= 0:
            lower.pop()
        lower.append(p)
    for p in reversed(pts):
        while len(upper) >= 2 and cross(upper[-2], upper[-1], p) <= 0:
            upper.pop()
        upper.append(p)
    return lower[:-1] + upper[:-1]


def custom_doubleword() -> Image.Image:
    # Official GitHub org avatar: the black "DW" cube on a charcoal grid.
    # Cut the cube out along its outline and center it on plain charcoal,
    # dropping the grid lines.
    bg = (38, 38, 38)
    src = Image.open(SOURCES / 'doubleword.png').convert('RGB')
    px = src.load()
    cube = [
        (x, y)
        for y in range(src.height)
        for x in range(src.width)
        if max(px[x, y]) < 12
    ]
    mask = Image.new('L', src.size, 0)
    ImageDraw.Draw(mask).polygon(convex_hull(cube), fill=255)
    mark = src.convert('RGBA')
    mark.putalpha(mask)
    return place_mark(mark, bg, 0.64)


CUSTOM = {
    'baiducloud': custom_baiducloud,
    'bfl': custom_bfl,
    'dolphin': custom_dolphin,
    'fireworks': custom_fireworks,
    'galadriel': custom_galadriel,
    'groq': custom_groq,
    'ideogram': custom_ideogram,
    'inception': custom_inception,
    'kling': custom_kling,
    'spacexsi': custom_spacexsi,
    'stepfun': custom_stepfun,
    'thinkingmachines': custom_thinkingmachines,
    'venice': custom_venice,
    'mira': custom_mira,
    'gpustack': custom_gpustack,
    'ovms': custom_ovms,
    'llamacpp': custom_llamacpp,
    'doubleword': custom_doubleword,
}


def render(source: str) -> Image.Image:
    if source.startswith('custom:'):
        return CUSTOM[source.removeprefix('custom:')]()
    if source.startswith('color:'):
        return load_lobe_color(source.removeprefix('color:'))
    return load_lobe(source)


def circle_overflow(img: Image.Image) -> float:
    """Return the farthest foreground distance from center, as a fraction of the radius.

    Foreground is anything that differs noticeably from the corner (background)
    color. Values above ~0.95 mean the mark gets clipped by a circular mask.
    Gradient backgrounds are skipped (returns 0) since they have no single
    background color to compare against.
    """
    small = img.resize((128, 128), Image.LANCZOS)
    edges = [small.getpixel(p) for p in ((64, 1), (64, 126), (1, 64), (126, 64))]
    bg = edges[0]
    if any(math.dist(bg, other) > 24 for other in edges):
        return 0.0
    c = 63.5
    worst = 0.0
    px = small.load()
    for y in range(128):
        for x in range(128):
            if math.dist(px[x, y], bg) > 48:
                worst = max(worst, math.hypot(x - c, y - c) / 64)
    return worst


def save(img: Image.Image, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    img.quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).save(
        path, optimize=True
    )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--check', action='store_true', help='only report circle overflow')
    args = parser.parse_args()

    rendered: dict[tuple[str, str], Image.Image] = {}
    for kind, table in (('providers', PROVIDERS), ('models', MODELS)):
        for name, source in table.items():
            rendered[(kind, name)] = render(source)

    flagged = []
    for (kind, name), img in rendered.items():
        ratio = circle_overflow(img)
        if ratio > 0.95:
            flagged.append(f'{kind}/{name}: {ratio:.2f}')
    if flagged:
        print('Marks reaching the circular edge:\n  ' + '\n  '.join(flagged))
    if args.check:
        return 1 if flagged else 0

    # Output folders are fully owned by this script: drop stale assets first.
    for folder in (DESKTOP / 'providers', DESKTOP / 'models', IOS / 'providers', IOS / 'models', ANDROID):
        for old in folder.glob('*.png'):
            old.unlink()

    for (kind, name), img in rendered.items():
        save(img, DESKTOP / kind / f'{name}.png')
        if kind == 'providers':
            save(img, IOS / 'providers' / f'{name}.png')
            save(img, ANDROID / f'{name}.png')
        else:
            mobile = f'{MOBILE_MODEL_PREFIX}{name}' if name in PROVIDERS else name
            save(img, IOS / 'models' / f'{mobile}.png')
            save(img, ANDROID / f'{mobile}.png')

    print(f'Generated {len(rendered)} avatars.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
