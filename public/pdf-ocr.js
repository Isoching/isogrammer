// Import the local worker and language data only after an explicit box selection.
let engine;
function getWorker() {
  if (!engine) engine = import('/pdf-lib/ocr.js').then(() => window.Tesseract.createWorker(['eng', 'chi_sim'], 1, {
    workerPath: '/pdf-lib/ocr.worker.js', workerBlobURL: false,
    corePath: '/pdf-lib/ocr-core.wasm.js', langPath: '/pdf-lib',
    cacheMethod: 'none', errorHandler: () => {}
  })).catch(error => { engine = undefined; throw error; });
  return engine;
}

export function releaseOCR() {
  const previous = engine;
  engine = undefined;
  previous?.then(worker => worker.terminate()).catch(() => {});
}

export async function recognizeCrop(page, viewport, area, signal) {
  // Render only the selected rectangle at reading resolution, independent of the zoom level.
  const zoom = Math.min(4 / viewport.scale, 4096 / Math.max(area.width, area.height),
    Math.sqrt(6500000 / (area.width * area.height)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(area.width * zoom) + 28;
  canvas.height = Math.ceil(area.height * zoom) + 28;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.beginPath();
  ctx.rect(14, 14, canvas.width - 28, canvas.height - 28);
  ctx.clip();
  const render = page.render({ canvasContext: ctx, viewport, transform: [zoom, 0, 0, zoom, 14-area.x*zoom, 14-area.y*zoom] });
  const cancel = () => render.cancel();
  signal.addEventListener('abort',cancel,{once:true});
  try {
    await render.promise;
    signal.throwIfAborted();
    const worker = await getWorker();
    signal.throwIfAborted();
    const { data } = await worker.recognize(canvas, { tessedit_pageseg_mode: '6' });
    signal.throwIfAborted();
    return data.text;
  } finally {
    signal.removeEventListener('abort',cancel);
    canvas.width = canvas.height = 0;
  }
}
