"""Convert a trained checkpoint (best.pt) to ONNX so it can run without PyTorch.

  python export_onnx.py --checkpoint checkpoints/best.pt --out model.onnx

Run it from the training project folder (it needs model.py, predict.py, dataset.py).
"""
import argparse

import numpy as np
import torch

from predict import load_model


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--checkpoint", required=True)
    ap.add_argument("--out", default="model.onnx")
    args = ap.parse_args()

    model, size = load_model(args.checkpoint, "cpu")
    dummy = torch.randn(1, 3, size, size)
    kwargs = dict(input_names=["input"], output_names=["logits"], opset_version=17)
    try:
        torch.onnx.export(model, dummy, args.out, dynamo=False, **kwargs)   # stable exporter
    except TypeError:                                                         # older PyTorch
        torch.onnx.export(model, dummy, args.out, **kwargs)
    print(f"saved {args.out} (fixed input size {size}x{size})")

    try:
        import onnxruntime as ort
    except ImportError:
        print("Optional check skipped. To compare against PyTorch: pip install onnxruntime")
        return
    session = ort.InferenceSession(args.out, providers=["CPUExecutionProvider"])
    with torch.no_grad():
        expected = model(dummy).numpy()
    actual = session.run(None, {"input": dummy.numpy()})[0]
    print(f"max difference vs PyTorch: {np.abs(expected - actual).max():.6f} (should be tiny, e.g. < 0.001)")


if __name__ == "__main__":
    main()
