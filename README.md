# Background remover on Vercel

```
api/remove.py     Python function: photo in, mask PNG out (onnxruntime, no PyTorch)
public/           the web page (index.html, style.css, app.js)
model/model.onnx  your trained model (you create this, see step 1)
vercel.json, requirements.txt
```

## How it works
1. The browser makes a reduced copy of the photo (longest side 1024 px, JPEG) and sends it to `/api/remove`.
2. The function runs the model and returns a PNG whose alpha channel is the mask.
3. The browser applies that mask to your full-resolution photo and builds the transparent PNG itself.

Because the server only receives a small copy and returns a small mask, this stays
well inside Vercel's request/response size limits, and the full-resolution photo
never leaves the browser. Nothing is written to disk by this code.

## 1. Convert your model to ONNX
Vercel's Python functions are limited to 500 MB, which rules out PyTorch, so the
model is converted to ONNX. Run this where PyTorch is installed (your training
project folder, or Colab):
```
pip install onnxruntime
python export_onnx.py --checkpoint checkpoints/best.pt --out model.onnx
```
It prints the maximum difference against PyTorch, which should be tiny (below 0.001).
Copy the result to `model/model.onnx` in this project.

## 2. Deploy
```
npm i -g vercel
vercel            # first run: log in and answer the prompts (preview deployment)
vercel --prod     # production deployment
```
Deploying with the CLI is recommended: `model.onnx` is about 90-100 MB, which is
right at GitHub's 100 MB per-file limit, so pushing it through Git can fail.

To test locally first: `vercel dev` (needs Python 3.12 on your machine).

## Things to know
- **First request is slower.** After the function has been idle it has to start up and
  load the model (a few seconds). Later requests are faster.
- **Plan limits.** Check Vercel's current Hobby plan terms (it is intended for
  personal, non-commercial projects) and function limits before relying on it.
- **Abuse.** Anyone can call a public endpoint. Consider Vercel's firewall or
  rate-limiting features before sharing the link widely.
- **Logs.** Photos are not stored by this code, but Vercel keeps normal request logs
  (time, path, status). They do not include the image contents.
