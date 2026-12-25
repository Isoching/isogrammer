import { createReadStream, readdirSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';

// Local-only assets. Never accept a filesystem path or a PDF URL from the client.
const modules = new URL('../node_modules/', import.meta.url);
export const pdfPolicy = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data: blob:; img-src 'self' data: blob:; connect-src 'self' blob: data:; base-uri 'none'; object-src 'none'; form-action 'none'; frame-ancestors 'none'";
const assets = new Map();
function allow(name, relative) {
  assets.set('/pdf-lib/' + name, new URL(relative, modules));
}
allow('pdf.mjs', 'pdfjs-dist/build/pdf.min.mjs');
allow('pdf.worker.mjs', 'pdfjs-dist/build/pdf.worker.min.mjs');
allow('pdf.LICENSE', 'pdfjs-dist/LICENSE');
for (const directory of ['cmaps','standard_fonts','wasm','iccs']) {
  const path = 'pdfjs-dist/' + directory + '/';
  for (const file of readdirSync(new URL(path, modules))) allow(directory + '/' + file, path + file);
}
allow('ocr.js','tesseract.js/dist/tesseract.min.js');
allow('ocr.worker.js','tesseract.js/dist/worker.min.js');
allow('ocr-core.wasm.js','tesseract.js-core/tesseract-core-lstm.wasm.js');
allow('ocr.LICENSE','tesseract.js/LICENSE.md');
allow('ocr-core.LICENSE','tesseract.js-core/LICENSE');
for (const lang of ['eng','chi_sim']) {
  allow(lang + '.traineddata.gz','@tesseract.js-data/' + lang + '/4.0.0_best_int/' + lang + '.traineddata.gz');
}

export async function pdfAsset(path, response) {
  const file = assets.get(path);
  if (!file) return false;
  const type = /\.m?js$/.test(path) ? 'text/javascript; charset=utf-8' :
    path.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream';
  response.setHeader('Content-Type', type);
  response.setHeader('Content-Security-Policy', pdfPolicy);
  await pipeline(createReadStream(file), response);
  return true;
}
