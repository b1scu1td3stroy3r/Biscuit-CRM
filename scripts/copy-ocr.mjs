// Puts the receipt reader's files where the site can serve them, so reading a
// receipt never fetches anything from another site. Runs before dev and build.
import { cpSync, mkdirSync, rmSync } from 'node:fs';

const to = 'public/ocr/7';
rmSync('public/ocr', { recursive: true, force: true });
mkdirSync(to, { recursive: true });
cpSync('node_modules/tesseract.js/dist/worker.min.js', `${to}/worker.min.js`);
for (const kind of ['', '-simd', '-relaxedsimd']) cpSync(`node_modules/tesseract.js-core/tesseract-core${kind}-lstm.wasm.js`, `${to}/tesseract-core${kind}-lstm.wasm.js`);
cpSync('node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', `${to}/eng.traineddata.gz`);
