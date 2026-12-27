# /// script
# requires-python = ">=3.11"
# dependencies = ["ai-edge-litert==2.5.0", "numpy"]
# ///
"""Encodes token lists with the app's own model. Called by rule-vectors.ts: stdin {"entry", "tokens"}, stdout float32 rows."""

import json
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import local

import numpy as np
from ai_edge_litert.interpreter import Interpreter

MODEL = Path(__file__).parent.parent / "modules/rule-encoder/model/rule-encoder.tflite"
job = json.load(sys.stdin)
own = local()


def encode(tokens):
    if not hasattr(own, "run"):
        own.model = Interpreter(model_path=str(MODEL), num_threads=1)
        own.run = own.model.get_signature_runner(job["entry"])
    return own.run(args_0=np.array([tokens], np.int32))["output_0"][0]


with ThreadPoolExecutor(8) as pool:
    sys.stdout.buffer.write(np.stack(list(pool.map(encode, job["tokens"]))).astype("<f4").tobytes())
