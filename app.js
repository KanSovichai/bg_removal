(() => {
  'use strict';

  // The server only gets a reduced copy (small and fast to upload). It returns a mask,
  // and the cutout itself is made here in the browser from your full-resolution photo.
  const MAX_FILE_BYTES = 25 * 1024 * 1024;
  const UPLOAD_SIDE = 1024;       // longest side of the copy sent to the server
  const OUTPUT_SIDE = 4096;       // longest side of the downloaded PNG (browser canvas limit)
  const JPEG_QUALITY = 0.9;
  const TYPES = ['image/jpeg', 'image/png', 'image/webp'];
  const $ = (id) => document.getElementById(id);

  const els = {
    drop: $('drop'), file: $('file'), busy: $('busy'),
    error: $('error'), errorText: $('errorText'), retry: $('retry'),
    result: $('result'), before: $('before'), after: $('after'),
    cutFrame: $('cutFrame'), download: $('download'), again: $('again'),
  };
  let beforeURL = null;
  let afterURL = null;

  function show(state) {
    els.drop.hidden = state !== 'idle';
    els.busy.hidden = state !== 'busy';
    els.error.hidden = state !== 'error';
    els.result.hidden = state !== 'result';
  }

  function cleanup() {
    if (beforeURL) URL.revokeObjectURL(beforeURL);
    if (afterURL) URL.revokeObjectURL(afterURL);
    beforeURL = afterURL = null;
    els.before.removeAttribute('src');
    els.after.removeAttribute('src');
  }

  function fail(message) {
    cleanup();
    els.errorText.textContent = message;
    show('error');
  }

  const baseName = (name) => (name || 'photo').replace(/\.[^.]+$/, '') || 'photo';

  function fitSize(w, h, maxSide) {
    const scale = Math.min(1, maxSide / Math.max(w, h));
    return [Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale))];
  }

  function canvasToBlob(canvas, type, quality) {
    return new Promise((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The image could not be prepared.'))), type, quality));
  }

  async function cutOut(file) {
    let bitmap;
    try {
      bitmap = await createImageBitmap(file);      // also applies the photo's rotation
    } catch (_) {
      throw new Error('That image could not be opened. Try a JPG, PNG or WebP photo.');
    }
    try {
      const [uw, uh] = fitSize(bitmap.width, bitmap.height, UPLOAD_SIDE);
      const [fw, fh] = fitSize(bitmap.width, bitmap.height, OUTPUT_SIDE);

      // 1. Reduced copy for the server (white behind any transparency).
      const small = document.createElement('canvas');
      small.width = uw; small.height = uh;
      const sctx = small.getContext('2d');
      sctx.fillStyle = '#fff';
      sctx.fillRect(0, 0, uw, uh);
      sctx.imageSmoothingQuality = 'high';
      sctx.drawImage(bitmap, 0, 0, uw, uh);
      const upload = await canvasToBlob(small, 'image/jpeg', JPEG_QUALITY);

      // 2. The server returns a PNG whose alpha channel is the mask.
      const res = await fetch('/api/remove', {
        method: 'POST',
        headers: { 'Content-Type': 'image/jpeg' },
        body: upload,
      });
      if (!res.ok) {
        let message = 'The image could not be processed. Try again.';
        try { message = (await res.json()).error || message; } catch (_) { /* keep default */ }
        throw new Error(message);
      }
      const mask = await createImageBitmap(await res.blob());

      // 3. Cut out the full-resolution photo with that mask, right here.
      const full = document.createElement('canvas');
      full.width = fw; full.height = fh;
      const fctx = full.getContext('2d');
      fctx.imageSmoothingQuality = 'high';
      fctx.drawImage(bitmap, 0, 0, fw, fh);
      fctx.globalCompositeOperation = 'destination-in';   // keep the photo only where the mask is opaque
      fctx.drawImage(mask, 0, 0, fw, fh);
      mask.close();
      return await canvasToBlob(full, 'image/png');
    } finally {
      bitmap.close();
    }
  }

  async function handleFile(file) {
    if (!file) return;
    if (!TYPES.includes(file.type)) {
      return fail('That file type is not supported. Choose a JPG, PNG or WebP image.');
    }
    if (file.size > MAX_FILE_BYTES) {
      return fail('That image is larger than 25 MB. Choose a smaller one.');
    }

    cleanup();
    show('busy');
    try {
      const blob = await cutOut(file);
      beforeURL = URL.createObjectURL(file);
      afterURL = URL.createObjectURL(blob);
      els.before.src = beforeURL;
      els.after.src = afterURL;
      els.download.href = afterURL;
      els.download.download = baseName(file.name) + '-cutout.png';
      setPreview('checker');
      show('result');
    } catch (err) {
      fail(err instanceof TypeError
        ? 'Could not reach the server. Check your connection and try again.'
        : err.message);
    }
  }

  function reset() {
    cleanup();
    els.file.value = '';
    show('idle');
  }

  function setPreview(bg) {
    if (bg === 'checker') {
      els.cutFrame.classList.add('checker');
      els.cutFrame.style.background = '';
    } else {
      els.cutFrame.classList.remove('checker');
      els.cutFrame.style.background = bg;
    }
    document.querySelectorAll('.swatch').forEach((s) =>
      s.setAttribute('aria-pressed', String(s.dataset.bg === bg)));
  }

  els.file.addEventListener('change', () => handleFile(els.file.files[0]));

  ['dragenter', 'dragover'].forEach((t) =>
    document.addEventListener(t, (e) => {
      e.preventDefault();
      if (!els.drop.hidden) els.drop.classList.add('over');
    }));
  ['dragleave', 'drop'].forEach((t) =>
    document.addEventListener(t, (e) => {
      e.preventDefault();
      els.drop.classList.remove('over');
    }));
  document.addEventListener('drop', (e) => {
    const file = e.dataTransfer && e.dataTransfer.files[0];
    if (file) handleFile(file);
  });

  document.addEventListener('paste', (e) => {
    const items = e.clipboardData ? Array.from(e.clipboardData.items) : [];
    const item = items.find((i) => i.kind === 'file' && i.type.startsWith('image/'));
    if (item) handleFile(item.getAsFile());
  });

  document.querySelectorAll('.swatch').forEach((s) =>
    s.addEventListener('click', () => setPreview(s.dataset.bg)));
  els.again.addEventListener('click', reset);
  els.retry.addEventListener('click', reset);

  show('idle');
})();
