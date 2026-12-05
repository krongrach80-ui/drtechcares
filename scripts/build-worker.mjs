import { existsSync } from 'node:fs';
import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'dist-worker');

await mkdir(outDir, { recursive: true });

const wasmSrc = path.join(root, 'public', 'wasm', 'drtech_face_wasm.wasm');
const wasmDest = path.join(outDir, 'drtech_face_wasm.wasm');
if (!existsSync(wasmSrc)) {
  console.error(
    `[build-worker] FATAL: Missing Rust SIMD128 WASM binary at ${wasmSrc}. Run "npm run build:rust" first.`,
  );
  process.exit(1);
}
await copyFile(wasmSrc, wasmDest);
console.log(`[build-worker] Copied Rust SIMD128 WASM module -> ${wasmDest}`);

await build({
  entryPoints: [path.join(root, 'scripts', 'worker.js')],
  outfile: path.join(outDir, 'worker.js'),
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2022',
  mainFields: ['module', 'main'],
  sourcemap: false,
  minify: true,
  legalComments: 'none',
  external: ['./drtech_face_wasm.wasm'],
  alias: {
    '@drtechcares/smart-biometric-core': path.join(root, 'packages/smart-biometric-core/src/index.ts'),
    '@drtechcares/api-client': path.join(root, 'packages/api-client/src/index.ts'),
    '@drtechcares/pose-engine': path.join(root, 'packages/pose-engine/src/index.ts'),
    '@drtechcares/clinical-i18n': path.join(root, 'packages/clinical-i18n/src/index.ts'),
  },
});

console.log(`[build-worker] Bundled Cloudflare Worker -> ${path.join(outDir, 'worker.js')}`);

