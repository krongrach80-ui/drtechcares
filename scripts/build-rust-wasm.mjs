import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'public', 'wasm');
mkdirSync(outDir, { recursive: true });

const crates = [
  { dir: 'rust/drtech-clinical-wasm', wasm: 'drtech_clinical_wasm.wasm', extraDests: [] },
  { dir: 'rust/drtech-pose-wasm', wasm: 'drtech_pose_wasm.wasm', extraDests: [] },
  {
    dir: 'rust/drtech-face-wasm',
    wasm: 'drtech_face_wasm.wasm',
    extraDests: ['dist-worker/drtech_face_wasm.wasm'],
  },
];

for (const crate of crates) {
  const crateDir = path.join(root, crate.dir);
  console.log(`[build-rust-wasm] Compiling ${crate.dir} (wasm32-unknown-unknown +simd128 release)...`);
  execFileSync(
    'cargo',
    ['build', '--release', '--target', 'wasm32-unknown-unknown'],
    { cwd: crateDir, stdio: 'inherit' },
  );
  const built = path.join(crateDir, 'target', 'wasm32-unknown-unknown', 'release', crate.wasm);
  const dest = path.join(outDir, crate.wasm);
  copyFileSync(built, dest);
  const kb = (statSync(dest).size / 1024).toFixed(1);
  console.log(`[build-rust-wasm] Ready: public/wasm/${crate.wasm} (${kb} KB)`);
  for (const extraRel of crate.extraDests) {
    const extraDest = path.join(root, extraRel);
    mkdirSync(path.dirname(extraDest), { recursive: true });
    copyFileSync(built, extraDest);
    const extraKb = (statSync(extraDest).size / 1024).toFixed(1);
    console.log(`[build-rust-wasm] Synced: ${extraRel} (${extraKb} KB)`);
  }
}

