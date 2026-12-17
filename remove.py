"""Vercel Python function: takes a photo, returns a mask as a PNG.

The mask PNG carries the foreground probability in its alpha channel. The browser
uses it to cut out the full-resolution photo locally, so the server only ever sees
a reduced-size copy. Everything is handled in memory; nothing is written to disk.
"""
import json
from http.server import BaseHTTPRequestHandler
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort

MODEL_PATH = Path(__file__).resolve().parent.parent / "model" / "model.onnx"
MAX_BYTES = 4 * 1024 * 1024            # Vercel rejects larger request bodies anyway
MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)   # same as training
STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)

_session = None                         # loaded once, reused while the function is warm


def get_session():
    global _session
    if _session is None:
        _session = ort.InferenceSession(str(MODEL_PATH), providers=["CPUExecutionProvider"])
    return _session


def make_mask_png(data: bytes) -> bytes:
    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError("not a readable image")
    h, w = img.shape[:2]

    session = get_session()
    inp = session.get_inputs()[0]
    in_h, in_w = inp.shape[2], inp.shape[3]

    # Same preprocessing as training: resize, scale to 0-1, ImageNet normalization.
    rgb = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)
    x = cv2.resize(rgb, (in_w, in_h), interpolation=cv2.INTER_LINEAR).astype(np.float32) / 255.0
    x = (x - MEAN) / STD
    x = np.ascontiguousarray(x.transpose(2, 0, 1)[None])

    logits = session.run(None, {inp.name: x})[0][0, 0]
    prob = 1.0 / (1.0 + np.exp(-np.clip(logits, -30, 30)))          # sigmoid
    prob = cv2.resize(prob, (w, h), interpolation=cv2.INTER_LINEAR)  # back to the upload size

    out = np.zeros((h, w, 4), dtype=np.uint8)
    out[..., 3] = np.clip(prob * 255.0 + 0.5, 0, 255).astype(np.uint8)
    ok, png = cv2.imencode(".png", out)
    if not ok:
        raise RuntimeError("could not encode PNG")
    return png.tobytes()


class handler(BaseHTTPRequestHandler):
    def _send(self, status, body, content_type):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _error(self, status, message):
        self._send(status, json.dumps({"error": message}).encode(), "application/json")

    def do_GET(self):
        self.send_response(405)
        self.send_header("Allow", "POST")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return self._error(400, "No image was received.")
        if length > MAX_BYTES:
            return self._error(413, "That image is too large to send.")
        data = self.rfile.read(length)
        try:
            png = make_mask_png(data)
        except ValueError:
            return self._error(422, "That file could not be read as an image. Try a different photo.")
        except Exception:
            return self._error(500, "The image could not be processed. Try again.")
        self._send(200, png, "image/png")
