# /// script
# requires-python = ">=3.11"
# dependencies = ["ai-edge-litert==2.5.0", "numpy"]
# ///
"""Encodes searches with the model the app ships and rules with its longer-input twin. Called by rule-vectors.ts: stdin {"entry", "tokens"}, stdout float32 rows."""

import json
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import local

import numpy as np
from ai_edge_litert.interpreter import Interpreter

ROOT = Path(__file__).parent.parent
MODELS = {
    "query": (ROOT / "modules/rule-encoder/ios/model/search-encoder.tflite", None),
    "rule": (ROOT / "scripts/rule-encoder.tflite", "rule"),
}
job = json.load(sys.stdin)
MODEL, SIGNATURE = MODELS[job["entry"]]
own = local()


def encode(tokens):
    if not hasattr(own, "run"):
        own.model = Interpreter(model_path=str(MODEL), num_threads=1)
        own.run = own.model.get_signature_runner(SIGNATURE)
    return own.run(args_0=np.array([tokens], np.int32))["output_0"][0]


with ThreadPoolExecutor(8) as pool:
    sys.stdout.buffer.write(np.stack(list(pool.map(encode, job["tokens"]))).astype("<f4").tobytes())
