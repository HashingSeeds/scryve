# /// script
# requires-python = ">=3.11,<3.14"
# dependencies = ["ai-edge-litert==2.5.0", "numpy==2.2.6", "opencv-python-headless==4.12.0.88"]
# ///
"""Builds one game's card pictures for the scanner: every printing's catalog picture as the scan model sees it.

Called by workers/ygo-image-mirror/sync/scanModel.ts. stdin: {"printings": [[id, image url]], "previous": path or null, "out": path}. stdout: counts.

File: Int32 id count, Int32 row count, Int32 id offsets (count + 1), Int32 row of each id, the ids sorted by byte, then 256 signed bytes a row. Printings that share a picture share a row.
"""

import json
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import local

import cv2
import numpy as np
from ai_edge_litert.interpreter import Interpreter

SIZE = 256
WIDTH, HEIGHT = 320, 448
MODEL = Path(__file__).parent / "scan-model.tflite"
own = local()


def read(path):
    data = Path(path).read_bytes()
    count, rows = np.frombuffer(data, "<i4", 2)
    offsets = np.frombuffer(data, "<i4", count + 1, 8)
    row_of = np.frombuffer(data, "<i4", count, 8 + (count + 1) * 4)
    start = 8 + (2 * count + 1) * 4
    text = data[start : start + offsets[-1]]
    pictures = np.frombuffer(data, np.int8, rows * SIZE, start + offsets[-1]).reshape(rows, SIZE)
    ids = [text[a:b].decode() for a, b in zip(offsets, offsets[1:])]
    return {id: pictures[row] for id, row in zip(ids, row_of)}


def write(path, pictures):
    ids = sorted(pictures, key=str.encode)
    rows, row_of = {}, []
    for id in ids:
        row_of.append(rows.setdefault(pictures[id].tobytes(), len(rows)))
    names = [id.encode() for id in ids]
    header = [len(ids), len(rows), *np.cumsum([0, *map(len, names)]), *row_of]
    Path(path).write_bytes(np.array(header, "<i4").tobytes() + b"".join(names) + b"".join(rows))
    return len(rows)


def trim(image):
    """Shops pad some pictures with white, which the camera never sees."""
    ink = image.min(2) < 243
    ys, xs = np.where(ink.mean(1) > 0.02)[0], np.where(ink.mean(0) > 0.02)[0]
    if not len(ys) or not len(xs):
        return image
    (top, bottom), (left, right) = (ys[0], ys[-1] + 1), (xs[0], xs[-1] + 1)
    height, width = image.shape[:2]
    padded = height - (bottom - top) > 0.04 * height and width - (right - left) > 0.04 * width
    card_shaped = 0.64 < (right - left) / (bottom - top) < 0.78
    return image[top:bottom, left:right] if padded and card_shaped else image


def fetch(url):
    request = urllib.request.Request(url, headers={"User-Agent": "Scryve/1.0 (scan model)"})
    for wait in (1, 4, None):
        try:
            return urllib.request.urlopen(request, timeout=30).read()
        except urllib.error.HTTPError as error:
            # why: TCGplayer's storage answers 403 for a picture it doesn't have, while a host that blocks us answers 403 for them all.
            denied = error.code == 403 and b"<Code>AccessDenied</Code>" in error.read()
            if error.code == 404 or (denied and "tcgplayer" in url):
                return None
        except OSError:
            pass
        if wait is not None:
            time.sleep(wait)
    raise ConnectionError(url)


def picture(url):
    """None when the catalog links a picture that doesn't exist; an error when it couldn't be read."""
    data = fetch(url)
    if data is None:
        return None
    image = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR) if data else None
    if image is None:
        raise ConnectionError(url)
    card = cv2.resize(trim(image), (WIDTH, HEIGHT), interpolation=cv2.INTER_AREA)[:, :, ::-1]
    if not hasattr(own, "model"):
        own.model = Interpreter(model_path=str(MODEL), num_threads=1)
        own.model.allocate_tensors()
    own.model.set_tensor(own.model.get_input_details()[0]["index"], card[None].astype(np.float32))
    own.model.invoke()
    values = own.model.get_tensor(own.model.get_output_details()[0]["index"])[0]
    return np.round(values / np.abs(values).max() * 127).astype(np.int8)


def main():
    job = json.load(sys.stdin)
    known = read(job["previous"]) if job["previous"] else {}
    printings = dict(job["printings"])
    by_url = {url: known[id] for id, url in printings.items() if id in known}
    missing = sorted({url for url in printings.values() if url not in by_url})
    absent, failed = 0, set()
    with ThreadPoolExecutor(8) as pool:
        for url, reading in [(url, pool.submit(picture, url)) for url in missing]:
            try:
                found = reading.result()
            except ConnectionError:
                failed.add(url)
                continue
            if found is None:
                absent += 1
            else:
                by_url[url] = found
    pictures = {id: known.get(id, by_url.get(url)) for id, url in printings.items()}
    pictures = {id: found for id, found in pictures.items() if found is not None}
    rows = write(job["out"], pictures)
    lost = sum(id not in pictures and url in failed for id, url in printings.items())
    added = len(missing) - absent - len(failed)
    counts = {"wanted": len(printings), "printings": len(pictures), "pictures": rows}
    print(json.dumps({**counts, "added": added, "absent": absent, "failed": lost}))


main()
