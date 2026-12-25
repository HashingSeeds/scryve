#!/usr/bin/env python3
"""
Renders the approved version 6 nine-tile store screenshot set across all 7 languages
and all store device sizes:
  - iphone-6.9  (1320 x 2868, RGB24 PNG)
  - iphone-6.3  (1206 x 2622, scaled from iphone-6.9, RGB24 PNG)
  - ipad-13     (2064 x 2752, RGB24 PNG)
  - pixel-10-pro (1080 x 1920, RGB24 PNG)

Reads raw captures from goldie/out/raw/<device>/<locale>/*.png and captions from
src/i18n/<lang>/storefront.ts. Writes upload-ready PNGs to
goldie/out/screenshots/<device>/<locale>/01-*.png .. 09-*.png and contact sheets to
goldie/out/strips/<device>-<locale>.png.
"""
import argparse
import html
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
GOLDIE_ASSETS = Path.home() / "oss/goldie/assets"
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

LOCALES = [
    ("en-US", "en", False),
    ("es-MX", "es", False),
    ("fr-FR", "fr", False),
    ("ja", "ja", False),
    ("ko", "ko", False),
    ("hi", "hi", False),
    ("ar-SA", "ar", True),
]

BR, IN, GR, OC, PU = "#B85636", "#41476E", "#39755C", "#94632D", "#7A4F8C"

# Balanced manual breaks for English to match approved v6 exactly; other locales wrap naturally
# with balanced text-wrap and font auto-fitting.
EN_BREAKS = {
    "everyGame": "One app,<br>every game",
    "scan": "Scan a card,<br>see its price",
    "binders": "Know what your<br>cards are worth",
    "deck": "See what a deck<br>still needs",
    "onePhone": "Every hit<br>on one phone",
    "everyPhone": "Or on every<br>phone",
    "events": "Run your<br>store's events",
    "history": "Every game,<br>saved",
    "tenPlayers": "Room for ten<br>players",
}

TILE_IDS = [
    "01-every-game",
    "02-scan",
    "03-binders",
    "04-deck",
    "05-one-phone",
    "06-every-phone",
    "07-event",
    "08-history",
    "09-ten-players",
]

DEVICE_SPECS = {
    "iphone-6.9": {
        "css_w": 440,
        "css_h": 956,
        "dpr": 3,  # 1320 x 2868
        "bezel": GOLDIE_ASSETS / "17-pro-silver.png",
        "bezel_aspect": "606 / 1252",
        "screen_css": "left:2.97%;top:1.16%;width:93.9%;height:97.7%;border-radius:15.4%/7.2%;",
        "inset": 5,
        "card_radius": 46,
        "h1_pad_x": 32,
        "h1_top": 44,
        "h1_size": 47,
        "h1_lh": 50,
        "h1_bottom_top": 790,
        "opener_pad_x": 36,
        "opener_top": 46,
        "opener_size": 56,
        "opener_lh": 58,
        "seat_top": 196,
        "seat_step": 190,
        "seat_h": 186,
        "seat_r": 44,
        "phones": {
            "scan": (420, 5, 190, 0),
            "binders": (420, 5, 190, 0),
            "deck": (424, 3, -186, 0),
            "pair": [
                ("board-life", 372, 60, 250, 13),
                ("lobby", 300, 640, 205, 7),
                ("connected", 372, 452, 262, -13),
            ],
            "event": (410, 34, 212, 5),
            "history": (404, 13, -130, 0),
            "ten-players": (356, 37, 190, 0),
        },
    },
    "ipad-13": {
        "css_w": 516,
        "css_h": 688,
        "dpr": 4,  # 2064 x 2752
        "bezel": GOLDIE_ASSETS / "ipad-pro-13-silver.png",
        "bezel_aspect": "2247 / 2932",
        "screen_css": "left:4.0%;top:3.2%;width:92.0%;height:93.6%;border-radius:1.8%/1.4%;",
        "inset": 6,
        "card_radius": 38,
        "h1_pad_x": 34,
        "h1_top": 32,
        "h1_size": 42,
        "h1_lh": 46,
        "h1_bottom_top": 560,
        "opener_pad_x": 36,
        "opener_top": 30,
        "opener_size": 48,
        "opener_lh": 52,
        "seat_top": 152,
        "seat_step": 132,
        "seat_h": 127,
        "seat_r": 32,
        "seat_obj_pos": ["50% 50%", "50% 50%", "50% 34%", "50% 50%"],
        "phones": {
            "scan": (438, 33, 148, 0),
            "binders": (438, 33, 148, 0),
            "deck": (438, 33, -84, 0),
            "pair": [
                ("board-life", 406, 30, 186, 10),
                ("lobby", 324, 718, 144, 8),
                ("connected", 386, 512, 224, -10),
            ],
            "event": (424, 52, 162, 4),
            "history": (426, 39, -92, 0),
            "ten-players": (388, 58, 148, 0),
        },
    },
    "pixel-10-pro": {
        "css_w": 360,
        "css_h": 640,
        "dpr": 3,  # 1080 x 1920
        "bezel": GOLDIE_ASSETS / "pixel-10-pro.webp",
        "bezel_aspect": "1410 / 2968",
        "screen_css": "left:4.05%;top:1.9%;width:91.1%;height:96.5%;border-radius:11%/5.2%;",
        "inset": 4,
        "card_radius": 34,
        "h1_pad_x": 26,
        "h1_top": 30,
        "h1_size": 36,
        "h1_lh": 39,
        "h1_bottom_top": 526,
        "opener_pad_x": 28,
        "opener_top": 30,
        "opener_size": 42,
        "opener_lh": 45,
        "seat_top": 138,
        "seat_step": 124,
        "seat_h": 120,
        "seat_r": 30,
        "seat_obj_pos": ["50% 50%", "50% 50%", "50% 38%", "50% 50%"],
        "phones": {
            "scan": (286, 33, 134, 0),
            "binders": (286, 33, 134, 0),
            "deck": (286, 33, -162, 0),
            "pair": [
                ("board-life", 256, 38, 166, 12),
                ("lobby", 214, 514, 130, 7),
                ("connected", 256, 396, 178, -12),
            ],
            "event": (274, 48, 146, 5),
            "history": (276, 38, -128, 0),
            "ten-players": (228, 62, 130, 0),
        },
    },
}


def load_captions():
    """Loads translated screenshot captions for all 7 locales via scripts/i18n.cjs."""
    script = """
    const { loadTs, namespacePath, LOCALES, SOURCE_LOCALE } = require('./scripts/i18n.cjs');
    const out = {};
    for (const l of [SOURCE_LOCALE, ...Object.keys(LOCALES)]) {
      out[l] = loadTs(namespacePath(l, 'storefront')).screenshots;
    }
    console.log(JSON.stringify(out));
    """
    raw = subprocess.check_output(["node", "-e", script], cwd=ROOT, text=True)
    return json.loads(raw)


def crop_seat(src_path: Path, quad: tuple[float, float, float, float], rot: int, out_path: Path, menu_corner: str):
    """Crops one quadrant of a 4-player board, masks the center menu-button cutout, and turns it upright."""
    im = Image.open(src_path).convert("RGB")
    W, H = im.size
    box = (int(quad[0] * W), int(quad[1] * H), int(quad[2] * W), int(quad[3] * H))
    crop = im.crop(box)
    cw, ch = crop.size
    # Sample plain seat background along the outer edge away from the menu button.
    bg = crop.getpixel((cw // 2, int(ch * 0.03)))
    d = ImageDraw.Draw(crop)
    # Mask the center menu-button corner (~7% of full screen width).
    m = int(W * 0.085)
    x0 = 0 if menu_corner[0] == "l" else cw - m
    y0 = 0 if menu_corner[1] == "t" else ch - m
    d.rectangle((x0, y0, x0 + m, y0 + m), fill=bg)
    # For Android navigation bar / iOS home indicator at bottom edge of bottom seats, trim 2% if needed.
    crop.rotate(rot, expand=True).save(out_path)


def render_one(device: str, locale: str, lang: str, rtl: bool, captions: dict):
    spec = DEVICE_SPECS[device]
    raw_dir = ROOT / "goldie/out/raw" / device / locale
    required = [
        "board-life", "board-points", "board-hp", "board-twenty",
        "scan", "binders", "deck", "lobby", "connected", "event", "history", "ten-players",
    ]
    missing = [n for n in required if not (raw_dir / f"{n}.png").exists()]
    if missing:
        raise FileNotFoundError(f"{device}/{locale}: missing raw captures: {', '.join(missing)}")

    work = Path(tempfile.mkdtemp(prefix=f"v6-{device}-{locale}-"))
    try:
        # Prepare 4 upright seats for opener tile (proportions match 4p 2x2 grid cleanly on all devices).
        crop_seat(raw_dir / "board-life.png", (0.0, 0.0, 0.494, 0.497), 90, work / "a1.png", "rb")
        crop_seat(raw_dir / "board-points.png", (0.506, 0.0, 1.0, 0.497), -90, work / "a2.png", "lb")
        crop_seat(raw_dir / "board-hp.png", (0.0, 0.503, 0.494, 1.0), 90, work / "a3.png", "rt")
        crop_seat(raw_dir / "board-twenty.png", (0.506, 0.503, 1.0, 1.0), -90, work / "a4.png", "lt")

        for name in ["scan", "binders", "deck", "lobby", "connected", "event", "history", "ten-players", "board-life"]:
            shutil.copyfile(raw_dir / f"{name}.png", work / f"{name}.png")

        bezel_ext = spec["bezel"].suffix
        bezel_name = f"bezel{bezel_ext}"
        shutil.copyfile(spec["bezel"], work / bezel_name)
        shutil.copyfile(ROOT / "assets/fonts/Rubik-Bold.ttf", work / "Rubik-Bold.ttf")
        shutil.copyfile(GOLDIE_ASSETS / "fonts/NotoSansArabic-700.ttf", work / "NotoSansArabic-700.ttf")

        def htext(key: str) -> str:
            if lang == "en" and key in EN_BREAKS:
                return EN_BREAKS[key]
            return html.escape(captions[key])

        cw, ch = spec["css_w"], spec["css_h"]
        ins = spec["inset"]

        def ph(name, w, x, y, r=0):
            return (
                f'<div class="p" style="width:{w}px;left:{x}px;top:{y}px;transform:rotate({r}deg)">'
                f'<div class="sc"><img src="{name}.png"></div>'
                f'<img class="b" src="{bezel_name}"></div>'
            )

        def tile(bg, key, body, bottom=False):
            hstyle = f"top:{spec['h1_bottom_top']}px" if bottom else ""
            return (
                f'<div class="t"><div class="s" style="background:{bg}">'
                f'<h1 class="fit" style="{hstyle}">{htext(key)}</h1>{body}'
                f'</div></div>'
            )

        p = spec["phones"]
        seat_pos = spec.get("seat_obj_pos", ["50% 50%"] * 4)
        seats_html = "".join(
            f'<div class="q" style="top:{spec["seat_top"] + spec["seat_step"] * i}px">'
            f'<img src="a{i + 1}.png" style="object-position:{seat_pos[i]}"></div>'
            for i in range(4)
        )
        opener = (
            f'<div class="t">'
            f'<h1 class="fit opener">{htext("everyGame")}</h1>'
            f'{seats_html}</div>'
        )
        pair_tiles = []
        for idx, (bg, key) in enumerate(((OC, "onePhone"), (PU, "everyPhone"))):
            body = "".join(
                ph(name, w, x - cw * idx - ins, y, r) for name, w, x, y, r in p["pair"]
            )
            pair_tiles.append(tile(bg, key, body))

        tiles_html = [
            opener,
            tile(IN, "scan", ph("scan", *p["scan"])),
            tile(GR, "binders", ph("binders", *p["binders"])),
            tile(PU, "deck", ph("deck", *p["deck"]), bottom=True),
            pair_tiles[0],
            pair_tiles[1],
            tile(IN, "events", ph("event", *p["event"])),
            tile(BR, "history", ph("history", *p["history"]), bottom=True),
            tile(GR, "tenPlayers", ph("ten-players", *p["ten-players"])),
        ]

        h_dir_attr = 'dir="rtl"' if rtl else 'dir="ltr"'
        align_css = "right" if rtl else "left"
        text_align = "right" if rtl else "left"
        # Render all 9 tiles in one horizontal strip with zero gap at exact device DPR!
        total_w = cw * 9
        max_h1_w = cw - 2 * ins - 2 * spec["h1_pad_x"]
        max_opener_w = cw - 2 * spec["opener_pad_x"]
        max_h1_h = int(spec["h1_lh"] * 2.15)
        max_opener_h = int(spec["opener_lh"] * 2.15)

        doc = f"""<!doctype html>
<html dir="ltr" lang="{locale}"><meta charset="utf-8"><style>
@font-face {{ font-family: 'RubikBold'; font-weight: 700; src: url('Rubik-Bold.ttf'); }}
@font-face {{ font-family: 'NotoArabicBold'; font-weight: 700; src: url('NotoSansArabic-700.ttf'); }}
* {{ box-sizing: border-box; margin: 0; }}
body {{
  background: #000;
  width: {total_w}px;
  height: {ch}px;
  display: flex;
  flex-direction: row;
  overflow: hidden;
  font-family: 'RubikBold', 'NotoArabicBold', 'Hiragino Kaku Gothic ProN', 'Apple SD Gothic Neo', 'Kohinoor Devanagari', sans-serif;
}}
.t {{ width: {cw}px; height: {ch}px; background: #000; position: relative; overflow: hidden; flex: none; }}
.s {{ position: absolute; inset: {ins}px; border-radius: {spec['card_radius']}px; overflow: hidden; }}
h1 {{
  direction: {'rtl' if rtl else 'ltr'};
  unicode-bidi: isolate;
  position: absolute;
  z-index: 2;
  {align_css}: {spec['h1_pad_x']}px;
  top: {spec['h1_top']}px;
  width: {max_h1_w}px;
  text-align: {text_align};
  font-weight: 700;
  font-size: {spec['h1_size']}px;
  line-height: {spec['h1_lh']}px;
  color: #fff;
  letter-spacing: {'0px' if lang in ('ar', 'hi', 'ja', 'ko') else '-0.8px'};
  text-wrap: balance;
  overflow-wrap: break-word;
  {'word-break: keep-all;' if lang == 'ko' else 'word-break: auto-phrase;' if lang == 'ja' else ''}
}}
h1.opener {{
  {align_css}: {spec['opener_pad_x']}px;
  top: {spec['opener_top']}px;
  width: {max_opener_w}px;
  font-size: {spec['opener_size']}px;
  line-height: {spec['opener_lh']}px;
}}
.p {{ position: absolute; aspect-ratio: {spec['bezel_aspect']}; }}
.p > img.b {{ position: absolute; inset: 0; width: 100%; height: 100%; }}
.sc {{ position: absolute; {spec['screen_css']} overflow: hidden; background: #000; }}
.sc > * {{ position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }}
.q {{
  position: absolute;
  left: {ins}px;
  right: {ins}px;
  height: {spec['seat_h']}px;
  border-radius: {spec['seat_r']}px;
  overflow: hidden;
}}
.q img {{ width: 100%; height: 100%; object-fit: cover; display: block; }}
</style><body>{"".join(tiles_html)}
<script>
// Auto-fit any headline that exceeds 2 lines in longer locales so nothing clips or collides with the bezel.
document.querySelectorAll('h1.fit').forEach((el) => {{
  const isOpener = el.classList.contains('opener');
  const maxH = isOpener ? {max_opener_h} : {max_h1_h};
  let fs = parseFloat(getComputedStyle(el).fontSize);
  let lh = parseFloat(getComputedStyle(el).lineHeight);
  const ratio = lh / fs;
  const minFs = fs * 0.62;
  while ((el.scrollHeight > fs * ratio * 2.2 || el.scrollWidth > el.clientWidth + 1) && fs > minFs) {{
    fs -= 1;
    el.style.fontSize = fs + 'px';
    el.style.lineHeight = (fs * ratio) + 'px';
  }}
}});
</script></body></html>"""
        html_path = work / "tiles.html"
        html_path.write_text(doc, encoding="utf-8")
        sheet_png = work / "sheet.png"

        # Chrome caps single screenshot dimensions at 16384px; 9 * 2064 = 18576 > 16384 on iPad!
        # So render in two rows (5 tiles on row 1, 4 tiles on row 2) so width is always <= 10320px!
        cols = 5
        rows = 2
        grid_w = cw * cols
        grid_h = ch * rows
        grid_doc = doc.replace(
            f"width: {total_w}px;\n  height: {ch}px;\n  display: flex;\n  flex-direction: row;",
            f"width: {grid_w}px;\n  height: {grid_h}px;\n  display: flex;\n  flex-wrap: wrap;\n  align-content: flex-start;",
        )
        html_path.write_text(grid_doc, encoding="utf-8")

        subprocess.run(
            [
                CHROME,
                "--headless=new",
                "--disable-gpu",
                "--hide-scrollbars",
                "--allow-file-access-from-files",
                f"--force-device-scale-factor={spec['dpr']}",
                f"--window-size={grid_w},{grid_h}",
                f"--screenshot={sheet_png}",
                f"file://{html_path}",
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )

        full = Image.open(sheet_png).convert("RGB")
        tw = cw * spec["dpr"]
        th = ch * spec["dpr"]
        out_dir = ROOT / "goldie/out/screenshots" / device / locale
        out_dir.mkdir(parents=True, exist_ok=True)
        for old in out_dir.glob("*.png"):
            old.unlink()

        tile_imgs = []
        for idx, tid in enumerate(TILE_IDS):
            col = idx % cols
            row = idx // cols
            crop = full.crop((col * tw, row * th, (col + 1) * tw, (row + 1) * th))
            out_file = out_dir / f"{tid}.png"
            crop.save(out_file, format="PNG")
            tile_imgs.append(crop)

        # Also scale iphone-6.9 (1320x2868) -> iphone-6.3 (1206x2622)
        if device == "iphone-6.9":
            out_63 = ROOT / "goldie/out/screenshots/iphone-6.3" / locale
            out_63.mkdir(parents=True, exist_ok=True)
            for old in out_63.glob("*.png"):
                old.unlink()
            for tid, img in zip(TILE_IDS, tile_imgs):
                img.resize((1206, 2622), Image.Resampling.LANCZOS).save(out_63 / f"{tid}.png", format="PNG")

        # Save a compact contact sheet (5x2 grid with gray gutter) for fast visual inspection.
        strips_dir = ROOT / "goldie/out/strips"
        strips_dir.mkdir(parents=True, exist_ok=True)
        pw = 360
        ph_s = int(round(pw * th / tw))
        gap = 16
        contact = Image.new("RGB", (cols * pw + (cols + 1) * gap, rows * ph_s + (rows + 1) * gap), (110, 110, 110))
        for idx, img in enumerate(tile_imgs):
            col = idx % cols
            row = idx // cols
            thumb = img.resize((pw, ph_s), Image.Resampling.LANCZOS)
            contact.paste(thumb, (gap + col * (pw + gap), gap + row * (ph_s + gap)))
        contact.save(strips_dir / f"{device}-{locale}.png", format="PNG")
        print(f"rendered {device}/{locale}: 9 tiles ({tw}x{th} RGB24)")
    finally:
        shutil.rmtree(work, ignore_errors=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--device", help="comma-separated device keys (iphone-6.9,ipad-13,pixel-10-pro)")
    parser.add_argument("--locale", help="comma-separated locales")
    args = parser.parse_args()

    wanted_devices = args.device.split(",") if args.device else list(DEVICE_SPECS.keys())
    wanted_locales = args.locale.split(",") if args.locale else [loc for loc, _, _ in LOCALES]
    captions = load_captions()

    for device in wanted_devices:
        for locale, lang, rtl in LOCALES:
            if locale not in wanted_locales:
                continue
            render_one(device, locale, lang, rtl, captions[lang])


if __name__ == "__main__":
    main()
