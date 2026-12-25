# Third-party software and content

The packages include unmodified dependencies and data under their own terms. Consult the adjacent notices, package metadata and source files.

- Node.js 24.24.0 includes the notices in the runtime LICENSE file. The Apple silicon release includes the arm64 runtime only.
- nspell and is-buffer are MIT licensed. English dictionary packages contain dictionary-specific notices and source information in their readmes.
- citeproc-js by Frank Bennett provides citation formatting. See node_modules/citeproc/LICENSE and the source header for the CPAL and AGPL alternatives. The npm metadata and source header give different AGPL versions. Both notices are preserved. The distributed source header and LICENSE offer AGPL version 3 or later. See licenses/AGPL-3.0.txt and the exact implementation in node_modules/citeproc/citeproc_commonjs.js in the desktop packages.
- The CSL styles and US English locale in src/csl carry author and source metadata in each file. They are distributed under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/).
- PDF.js, Tesseract.js and Tesseract.js-core retain their package notices. See licenses/Apache-2.0.txt for the Apache License. See the PDF.js font, CMap, ICC and WebAssembly directories for additional terms. The English and Simplified Chinese OCR models use [tessdata_best](https://github.com/tesseract-ocr/tessdata_best) data via @tesseract.js-data packages.
- The research index includes bibliographic metadata from Crossref. No customer manuscripts are required to build these packages.

Ollama, Qwen language models, Microsoft Word, Office.js and Microsoft Dev Tunnels are not bundled with the installers. Users obtain them separately when enabling the corresponding features. Their own terms apply.
