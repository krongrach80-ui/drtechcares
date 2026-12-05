import { existsSync } from 'node:fs';
import { cp, copyFile, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nodeWasmSrc = path.join(root, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');
const mediapipeWasmDest = path.join(root, 'public', 'mediapipe', 'wasm');
const modelsWasmDest = path.join(root, 'public', 'models', 'wasm');
const modelsDest = path.join(root, 'public', 'models');

await mkdir(modelsDest, { recursive: true });

if (existsSync(nodeWasmSrc)) {
  for (const dest of [mediapipeWasmDest, modelsWasmDest]) {
    await rm(dest, { recursive: true, force: true });
    await mkdir(dest, { recursive: true });
    await cp(nodeWasmSrc, dest, { recursive: true });
  }
  console.log(`[copy-wasm] Copied MediaPipe WASM files to ${mediapipeWasmDest} and ${modelsWasmDest}`);
} else {
  console.warn('[copy-wasm] node_modules/@mediapipe/tasks-vision/wasm not found yet.');
}

const humanModelsSrc = path.join(root, 'node_modules', '@vladmandic', 'human', 'models');
const humanModelsDest = path.join(modelsDest, 'human');
const requiredHumanFiles = [
  'models.json',
  'blazeface.json',
  'blazeface.bin',
  'facemesh.json',
  'facemesh.bin',
  'iris.json',
  'iris.bin',
  'faceres.json',
  'faceres.bin',
];
if (existsSync(humanModelsSrc)) {
  await mkdir(humanModelsDest, { recursive: true });
  let copiedHuman = 0;
  for (const fileName of requiredHumanFiles) {
    const srcFile = path.join(humanModelsSrc, fileName);
    if (existsSync(srcFile)) {
      await copyFile(srcFile, path.join(humanModelsDest, fileName));
      copiedHuman += 1;
    }
  }
  console.log(`[copy-wasm] Copied @vladmandic/human face recognition models (${copiedHuman}/${requiredHumanFiles.length}) to ${humanModelsDest}`);
} else {
  console.warn('[copy-wasm] node_modules/@vladmandic/human/models not found yet.');
}

const envCacheDir = process.env.DRTECH_MODEL_CACHE_DIR?.trim();
const repoModelCacheDir = path.join(root, 'models-cache');

const buildCacheSources = (...fileNames) => {
  const dirs = [
    ...(envCacheDir ? [envCacheDir] : []),
    repoModelCacheDir,
  ];
  const out = [];
  for (const dir of dirs) {
    for (const fileName of fileNames) {
      out.push(path.join(dir, fileName));
    }
  }
  return out;
};

const candidateAssets = [
  {
    name: 'w600k_r50.onnx',
    sources: buildCacheSources('w600k_r50.onnx'),
    dest: path.join(modelsDest, 'w600k_r50.onnx'),
  },
  {
    name: 'det_10g.onnx',
    sources: buildCacheSources('det_10g.onnx'),
    dest: path.join(modelsDest, 'det_10g.onnx'),
  },
  {
    name: 'pose_landmarker_full.task',
    sources: buildCacheSources('pose_landmarker_full.task'),
    dest: path.join(modelsDest, 'pose_landmarker_full.task'),
  },
  {
    name: 'pose_landmarker.task',
    sources: [
      ...buildCacheSources('pose_landmarker.task', 'pose_landmarker_full.task'),
      path.join(modelsDest, 'pose_landmarker_full.task'),
    ],
    dest: path.join(modelsDest, 'pose_landmarker.task'),
  },
  {
    name: 'face_landmarker.task',
    sources: buildCacheSources('face_landmarker.task'),
    dest: path.join(modelsDest, 'face_landmarker.task'),
  },
  {
    name: 'hand_landmarker.task',
    sources: buildCacheSources('hand_landmarker.task'),
    dest: path.join(modelsDest, 'hand_landmarker.task'),
  },
];

const present = [];
const missing = [];

for (const asset of candidateAssets) {
  if (!existsSync(asset.dest)) {
    const matchedSrc = asset.sources.find((src) => existsSync(src));
    if (matchedSrc) {
      await copyFile(matchedSrc, asset.dest);
      console.log(`[copy-wasm] Provisioned local model asset: ${asset.name}`);
    }
  }
  if (existsSync(asset.dest)) {
    present.push(asset.name);
  } else {
    missing.push(asset.name);
  }
}

console.log(`[copy-wasm] Model inventory ready (${present.length}/${candidateAssets.length}): ${present.join(', ')}`);
if (missing.length > 0) {
  console.warn(
    `[copy-wasm] Optional missing model files in public/models (${missing.join(', ')}). Set DRTECH_MODEL_CACHE_DIR or VITE_ARCFACE_MODEL_URL if needed.`,
  );
}
