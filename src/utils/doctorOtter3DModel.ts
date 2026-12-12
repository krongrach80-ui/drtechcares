import * as THREE from 'three';

import {
  OTTER_CHOREOGRAPHY_ACT_DURATION_SEC,
  OTTER_CHOREOGRAPHY_GESTURES,
  type OtterChoreographyGesture,
  sampleOtterLipSync,
} from './otterKinematics';

export type DoctorOtter3DPose = 'auto' | 'waving' | 'walking' | 'wai' | 'cheer' | 'heart';

export interface DoctorOtter3DApplyParams {
  pose: DoctorOtter3DPose;
  timeSec: number;
  dtSec: number;
  speaking: boolean;
  energetic: boolean;
  /** Direction mascot faces horizontally in patrol mode: 1 = right, -1 = left, 0 = front. */
  facing?: -1 | 0 | 1;
}

export interface DoctorOtter3DRig {
  root: THREE.Group;
  groundShadow: THREE.Mesh;
  bones: {
    hips: THREE.Group;
    torso: THREE.Group;
    coatFlapL: THREE.Group;
    coatFlapR: THREE.Group;
    tailBase: THREE.Group;
    tailMid: THREE.Group;
    tailTip: THREE.Group;
    hipL: THREE.Group;
    kneeL: THREE.Group;
    ankleL: THREE.Group;
    hipR: THREE.Group;
    kneeR: THREE.Group;
    ankleR: THREE.Group;
    shoulderR: THREE.Group;
    elbowR: THREE.Group;
    wristR: THREE.Group;
    pawR: THREE.Group;
    shoulderL: THREE.Group;
    elbowL: THREE.Group;
    wristL: THREE.Group;
    pawL: THREE.Group;
    clipboard: THREE.Group;
    neck: THREE.Group;
    head: THREE.Group;
    jaw: THREE.Group;
    tongue: THREE.Group;
    muzzleL: THREE.Group;
    muzzleR: THREE.Group;
    whiskersL: THREE.Group;
    whiskersR: THREE.Group;
    browL: THREE.Group;
    browR: THREE.Group;
    upperLidL: THREE.Group;
    lowerLidL: THREE.Group;
    upperLidR: THREE.Group;
    lowerLidR: THREE.Group;
    noseTip: THREE.Mesh;
  };
  /** Smooth animation spring state persisted across frames. */
  state: {
    rootYaw: number;
    jawOpen: number;
    blinkAmount: number;
    happySquint: number;
    currentPose: DoctorOtter3DPose;
    activeGesture: OtterChoreographyGesture;
  };
  dispose: () => void;
}

interface TextureCache {
  brownFurColor: THREE.CanvasTexture | null;
  brownFurBump: THREE.CanvasTexture | null;
  creamFurColor: THREE.CanvasTexture | null;
  creamFurBump: THREE.CanvasTexture | null;
  scrubsColor: THREE.CanvasTexture | null;
  coatColor: THREE.CanvasTexture | null;
  clipboardChart: THREE.CanvasTexture | null;
  groundShadow: THREE.CanvasTexture | null;
}

let cachedTextures: TextureCache | null = null;

function createCanvas2D(width: number, height: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext('2d');
  } catch {
    ctx = null;
  }
  if (!ctx) return null;
  return { canvas, ctx };
}

function createFurTextures(
  baseHex: string,
  darkHex: string,
  lightHex: string,
  seed: number,
): { color: THREE.CanvasTexture | null; bump: THREE.CanvasTexture | null } {
  const colRes = createCanvas2D(256, 256);
  const bumpRes = createCanvas2D(256, 256);
  if (!colRes || !bumpRes) return { color: null, bump: null };

  const { canvas: cCanvas, ctx: cCtx } = colRes;
  const { canvas: bCanvas, ctx: bCtx } = bumpRes;

  cCtx.fillStyle = baseHex;
  cCtx.fillRect(0, 0, 256, 256);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, 256, 256);

  // Deterministic pseudo-random directional fur micro-strands (Pixar plush feel)
  let s = seed >>> 0;
  const rand = (): number => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };

  for (let i = 0; i < 4200; i += 1) {
    const x = rand() * 256;
    const y = rand() * 256;
    const len = 5 + rand() * 9;
    const dx = (rand() - 0.5) * 2.2;
    const toneRoll = rand();

    cCtx.strokeStyle = toneRoll < 0.45 ? darkHex : toneRoll < 0.85 ? lightHex : baseHex;
    cCtx.globalAlpha = 0.22 + rand() * 0.22;
    cCtx.lineWidth = 0.8 + rand() * 1.1;
    cCtx.beginPath();
    cCtx.moveTo(x, y);
    cCtx.lineTo(x + dx, y + len);
    cCtx.stroke();

    const lum = Math.round(95 + rand() * 130);
    bCtx.strokeStyle = `rgb(${lum},${lum},${lum})`;
    bCtx.globalAlpha = 0.35;
    bCtx.lineWidth = 1.0 + rand() * 0.9;
    bCtx.beginPath();
    bCtx.moveTo(x, y);
    bCtx.lineTo(x + dx, y + len);
    bCtx.stroke();
  }
  cCtx.globalAlpha = 1;
  bCtx.globalAlpha = 1;

  const color = new THREE.CanvasTexture(cCanvas);
  color.wrapS = THREE.RepeatWrapping;
  color.wrapT = THREE.RepeatWrapping;
  color.repeat.set(2, 2);
  color.colorSpace = THREE.SRGBColorSpace;

  const bump = new THREE.CanvasTexture(bCanvas);
  bump.wrapS = THREE.RepeatWrapping;
  bump.wrapT = THREE.RepeatWrapping;
  bump.repeat.set(2, 2);

  return { color, bump };
}

function createFabricTexture(
  baseHex: string,
  stripeHex: string,
  alpha: number,
  seed: number,
): THREE.CanvasTexture | null {
  const res = createCanvas2D(128, 128);
  if (!res) return null;
  const { canvas, ctx } = res;
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = stripeHex;
  ctx.globalAlpha = alpha;
  ctx.lineWidth = 1;
  for (let i = 0; i < 128; i += 4) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 128);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(128, i);
    ctx.stroke();
  }
  let s = seed >>> 0;
  for (let i = 0; i < 400; i += 1) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const x = (s & 127);
    const y = ((s >>> 8) & 127);
    ctx.fillStyle = (s & 1) === 0 ? '#ffffff' : '#000000';
    ctx.globalAlpha = 0.025;
    ctx.fillRect(x, y, 2, 2);
  }
  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createClipboardChartTexture(): THREE.CanvasTexture | null {
  const res = createCanvas2D(256, 340);
  if (!res) return null;
  const { canvas, ctx } = res;

  // Crisp paper background
  ctx.fillStyle = '#F8FBFF';
  ctx.fillRect(0, 0, 256, 340);

  // Subtle header tint bar
  ctx.fillStyle = '#E0F2FE';
  ctx.fillRect(16, 20, 224, 54);

  // Patient avatar circle
  ctx.fillStyle = '#0F766E';
  ctx.beginPath();
  ctx.arc(46, 47, 17, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.arc(46, 42, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(46, 56, 10, Math.PI, 0);
  ctx.fill();

  // Header lines
  ctx.fillStyle = '#0F172A';
  ctx.fillRect(74, 34, 110, 8);
  ctx.fillStyle = '#38BDF8';
  ctx.fillRect(74, 50, 76, 6);

  // Emerald medical plus badge top-right
  ctx.fillStyle = '#10B981';
  ctx.beginPath();
  ctx.arc(212, 47, 14, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(209, 39, 6, 16);
  ctx.fillRect(204, 44, 16, 6);

  // 3 Clinical Checklist rows with emerald checkmarks
  for (let row = 0; row < 3; row += 1) {
    const y = 96 + row * 48;
    ctx.fillStyle = '#ECFDF5';
    ctx.strokeStyle = '#10B981';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(38, y + 12, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Checkmark
    ctx.strokeStyle = '#059669';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(32, y + 12);
    ctx.lineTo(37, y + 17);
    ctx.lineTo(45, y + 7);
    ctx.stroke();

    // Line bars
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(62, y + 4, 140 - row * 18, 8);
    ctx.fillStyle = '#94A3B8';
    ctx.fillRect(62, y + 18, 96 + row * 12, 5);
  }

  // Bottom progress ROM mini bar chart
  ctx.fillStyle = '#EFF6FF';
  ctx.fillRect(18, 246, 220, 74);
  const barColors = ['#38BDF8', '#2DD4BF', '#10B981', '#0EA5E9', '#14B8A6'];
  const barHeights = [26, 36, 44, 40, 52];
  for (let b = 0; b < barColors.length; b += 1) {
    ctx.fillStyle = barColors[b];
    const bh = barHeights[b];
    ctx.fillRect(36 + b * 38, 306 - bh, 22, bh);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createGroundShadowTexture(): THREE.CanvasTexture | null {
  const res = createCanvas2D(128, 128);
  if (!res) return null;
  const { canvas, ctx } = res;
  const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 60);
  grad.addColorStop(0, 'rgba(6, 18, 34, 0.42)');
  grad.addColorStop(0.55, 'rgba(6, 18, 34, 0.16)');
  grad.addColorStop(1, 'rgba(6, 18, 34, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function getTextures(): TextureCache {
  if (cachedTextures) return cachedTextures;
  const brown = createFurTextures('#8C5D3D', '#6E452B', '#A87755', 104729);
  const cream = createFurTextures('#F2DFC8', '#DEC19E', '#FAF0E2', 224737);
  cachedTextures = {
    brownFurColor: brown.color,
    brownFurBump: brown.bump,
    creamFurColor: cream.color,
    creamFurBump: cream.bump,
    scrubsColor: createFabricTexture('#0F8E86', '#16A89D', 0.18, 3037),
    coatColor: createFabricTexture('#F6F9FC', '#CBD5E1', 0.14, 7919),
    clipboardChart: createClipboardChartTexture(),
    groundShadow: createGroundShadowTexture(),
  };
  return cachedTextures;
}

function createRoundedRectShape(width: number, height: number, radius: number): THREE.Shape {
  const shape = new THREE.Shape();
  const hw = width / 2;
  const hh = height / 2;
  const r = Math.min(radius, hw, hh);
  shape.moveTo(-hw + r, -hh);
  shape.lineTo(hw - r, -hh);
  shape.quadraticCurveTo(hw, -hh, hw, -hh + r);
  shape.lineTo(hw, hh - r);
  shape.quadraticCurveTo(hw, hh, hw - r, hh);
  shape.lineTo(-hw + r, hh);
  shape.quadraticCurveTo(-hw, hh, -hw, hh - r);
  shape.lineTo(-hw, -hh + r);
  shape.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return shape;
}

function createNoseShieldGeometry(): THREE.ExtrudeGeometry {
  // Iconic soft rounded triangular otter nose cushion
  const shape = new THREE.Shape();
  shape.moveTo(0, 0.042);
  shape.bezierCurveTo(0.055, 0.046, 0.072, 0.015, 0.056, -0.016);
  shape.bezierCurveTo(0.036, -0.044, 0.014, -0.048, 0, -0.048);
  shape.bezierCurveTo(-0.014, -0.048, -0.036, -0.044, -0.056, -0.016);
  shape.bezierCurveTo(-0.072, 0.015, -0.055, 0.046, 0, 0.042);

  return new THREE.ExtrudeGeometry(shape, {
    depth: 0.036,
    bevelEnabled: true,
    bevelThickness: 0.024,
    bevelSize: 0.018,
    bevelSegments: 5,
    curveSegments: 16,
  });
}

function createLabCoatFrontPanel(side: 1 | -1): THREE.BufferGeometry {
  // Curved sculpted open lab coat wing wrapping around the teal scrubs
  const points: THREE.Vector2[] = [
    new THREE.Vector2(0.32, -0.10),
    new THREE.Vector2(0.355, 0.02),
    new THREE.Vector2(0.35, 0.17),
    new THREE.Vector2(0.335, 0.34),
    new THREE.Vector2(0.285, 0.48),
  ];
  const startAngle = side === 1 ? Math.PI * 0.14 : Math.PI * 1.18;
  const sweepAngle = Math.PI * 0.68;
  return new THREE.LatheGeometry(points, 18, startAngle, sweepAngle);
}

/**
 * Builds the complete real-time Three.js 3D Doctor Sea Otter skeletal rig.
 * Pure procedural WebGL geometry + PBR fur/scrubs/coat/clipboard materials, safe in SSR (canvas textures omitted cleanly when document is absent).
 */
export function buildDoctorOtter3DRig(): DoctorOtter3DRig {
  const textures = getTextures();
  const geometriesToDispose: THREE.BufferGeometry[] = [];
  const materialsToDispose: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometriesToDispose.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materialsToDispose.push(m);
    return m;
  };

  // PBR Materials (velvety sheen on fur, woven scrubs, crisp white lab coat, glossy wet eyes/nose)
  const brownFurMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x996846,
      map: textures.brownFurColor ?? undefined,
      bumpMap: textures.brownFurBump ?? undefined,
      bumpScale: 0.008,
      roughness: 0.78,
      metalness: 0.0,
      sheen: 0.85,
      sheenRoughness: 0.65,
      sheenColor: new THREE.Color(0xf0d5b8),
    }),
  );

  const creamFurMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xf4e1ca,
      map: textures.creamFurColor ?? undefined,
      bumpMap: textures.creamFurBump ?? undefined,
      bumpScale: 0.006,
      roughness: 0.76,
      metalness: 0.0,
      sheen: 0.9,
      sheenRoughness: 0.58,
      sheenColor: new THREE.Color(0xfff6eb),
    }),
  );

  const darkFurAccentMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x5c3721,
      roughness: 0.85,
    }),
  );

  const innerEarMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xdca596,
      roughness: 0.68,
    }),
  );

  const pawPadMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xe69c92,
      roughness: 0.42,
      clearcoat: 0.2,
    }),
  );

  const noseMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x1d120d,
      roughness: 0.14,
      metalness: 0.05,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
    }),
  );

  const scleraMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfafcff,
      roughness: 0.2,
    }),
  );

  const corneaMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x160c07,
      roughness: 0.05,
      metalness: 0.0,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      reflectivity: 1.0,
    }),
  );

  const catchlightMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
    }),
  );

  const oralCavityMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x51151d,
      roughness: 0.55,
      side: THREE.DoubleSide,
    }),
  );

  const tongueMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xec6d7c,
      roughness: 0.36,
      clearcoat: 0.38,
      clearcoatRoughness: 0.25,
    }),
  );

  const toothMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xfffaf0,
      roughness: 0.25,
      clearcoat: 0.4,
    }),
  );

  const whiskerMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfef4e4,
      roughness: 0.35,
    }),
  );

  const scrubsMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x11938b,
      map: textures.scrubsColor ?? undefined,
      roughness: 0.72,
      metalness: 0.02,
      side: THREE.DoubleSide,
    }),
  );

  const scrubsDarkTrimMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x0b6c67,
      roughness: 0.68,
    }),
  );

  const coatMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      emissive: 0x0e2a47,
      emissiveIntensity: 0.06,
      map: textures.coatColor ?? undefined,
      roughness: 0.56,
      metalness: 0.02,
      sheen: 0.35,
      sheenColor: new THREE.Color(0xe0f2fe),
      side: THREE.DoubleSide,
    }),
  );

  const buttonMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xdbeafe,
      roughness: 0.32,
    }),
  );

  const stethTubeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.45,
      metalness: 0.15,
    }),
  );

  const chromeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xdce4ee,
      roughness: 0.18,
      metalness: 0.88,
    }),
  );

  const emeraldBadgeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x10b981,
      roughness: 0.28,
      metalness: 0.12,
    }),
  );

  const clipboardShellMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x0f766e,
      roughness: 0.34,
      clearcoat: 0.35,
    }),
  );

  const clipboardSheetMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: textures.clipboardChart ?? undefined,
      roughness: 0.48,
    }),
  );

  const shadowMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: textures.groundShadow ?? undefined,
      color: 0x081a30,
      transparent: true,
      opacity: textures.groundShadow ? 1.0 : 0.25,
      depthWrite: false,
    }),
  );

  // Root group
  const root = new THREE.Group();
  root.name = 'DoctorOtterRoot';

  const groundShadow = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(0.48, 32)), shadowMat);
  groundShadow.rotation.x = -Math.PI / 2;
  groundShadow.position.set(0, 0.004, 0);
  root.add(groundShadow);

  // Pelvis / Hips
  const hips = new THREE.Group();
  hips.position.set(0, 0.44, 0);
  root.add(hips);

  const pelvisMesh = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.28, 24, 18)), scrubsMat);
  pelvisMesh.scale.set(1.06, 0.56, 0.88);
  hips.add(pelvisMesh);

  // ---- 3-Bone Tapered 3D Sea Otter Tail ----
  const tailBase = new THREE.Group();
  tailBase.position.set(0, -0.04, -0.18);
  hips.add(tailBase);

  const tailSeg1Geo = trackGeo(new THREE.CylinderGeometry(0.098, 0.142, 0.26, 18));
  tailSeg1Geo.rotateX(Math.PI * 0.46);
  const tailSeg1 = new THREE.Mesh(tailSeg1Geo, brownFurMat);
  tailSeg1.position.set(0, -0.02, -0.11);
  tailBase.add(tailSeg1);

  const tailMid = new THREE.Group();
  tailMid.position.set(0, -0.035, -0.22);
  tailBase.add(tailMid);

  const tailSeg2Geo = trackGeo(new THREE.CylinderGeometry(0.064, 0.098, 0.25, 16));
  tailSeg2Geo.rotateX(Math.PI * 0.46);
  const tailSeg2 = new THREE.Mesh(tailSeg2Geo, brownFurMat);
  tailSeg2.position.set(0, -0.01, -0.11);
  tailMid.add(tailSeg2);

  const tailTip = new THREE.Group();
  tailTip.position.set(0, -0.015, -0.22);
  tailMid.add(tailTip);

  const tailTipGeo = trackGeo(new THREE.SphereGeometry(0.066, 16, 12));
  tailTipGeo.scale(0.95, 0.72, 2.05);
  const tailTipMesh = new THREE.Mesh(tailTipGeo, brownFurMat);
  tailTipMesh.position.set(0, 0, -0.09);
  tailTip.add(tailTipMesh);

  // ---- Helper: Articulated 3D Legs & 3-Toed Otter Feet ----
  const buildLeg = (side: 1 | -1) => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.135, -0.04, 0.01);
    hips.add(hip);

    const thigh = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.112, 0.095, 0.17, 18)),
      scrubsMat,
    );
    thigh.position.set(0, -0.07, 0);
    hip.add(thigh);

    const knee = new THREE.Group();
    knee.position.set(0, -0.145, 0);
    hip.add(knee);

    const kneeJoint = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.094, 16, 12)), scrubsMat);
    knee.add(kneeJoint);

    const shin = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.092, 0.086, 0.14, 18)),
      scrubsMat,
    );
    shin.position.set(0, -0.068, 0);
    knee.add(shin);

    // Neat scrubs pant cuff
    const cuff = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.084, 0.016, 10, 20)),
      scrubsDarkTrimMat,
    );
    cuff.rotation.x = Math.PI / 2;
    cuff.position.set(0, -0.132, 0);
    knee.add(cuff);

    const ankle = new THREE.Group();
    ankle.position.set(0, -0.145, 0);
    knee.add(ankle);

    // Furred ankle + rounded webbed otter paw
    const ankleFur = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.065, 14, 12)), brownFurMat);
    ankleFur.position.set(0, -0.02, 0);
    ankle.add(ankleFur);

    const footPad = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.092, 18, 14)), brownFurMat);
    footPad.scale.set(1.06, 0.56, 1.56);
    footPad.position.set(0, -0.06, 0.055);
    ankle.add(footPad);

    const toeOffsets = [-0.048, 0, 0.048];
    for (const tx of toeOffsets) {
      const toe = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.03, 12, 10)), brownFurMat);
      toe.scale.set(0.9, 0.72, 1.28);
      toe.position.set(tx, -0.072, 0.185 - Math.abs(tx) * 0.25);
      ankle.add(toe);
    }

    return { hip, knee, ankle };
  };

  const legL = buildLeg(1);
  const legR = buildLeg(-1);

  // ---- Torso, Teal Scrubs, Tailored White Lab Coat, Stethoscope & Badge ----
  const torso = new THREE.Group();
  torso.position.set(0, 0.06, 0);
  hips.add(torso);

  // Teal scrub shirt core silhouette (sculpted waist-to-hip pear profile)
  const scrubPoints = [
    new THREE.Vector2(0.28, -0.04),
    new THREE.Vector2(0.32, 0.06),
    new THREE.Vector2(0.31, 0.22),
    new THREE.Vector2(0.29, 0.36),
    new THREE.Vector2(0.24, 0.48),
    new THREE.Vector2(0.15, 0.52),
  ];
  const scrubGeo = trackGeo(new THREE.LatheGeometry(scrubPoints, 28));
  scrubGeo.scale(1.05, 1, 0.85);
  const scrubShirt = new THREE.Mesh(scrubGeo, scrubsMat);
  torso.add(scrubShirt);

  // Fluffy cream chest fur V-patch peeking cleanly inside scrub V-neck!
  const chestFurPatch = new THREE.Mesh(
    trackGeo(new THREE.SphereGeometry(0.125, 18, 14)),
    creamFurMat,
  );
  chestFurPatch.scale.set(0.95, 1.15, 0.45);
  chestFurPatch.position.set(0, 0.43, 0.165);
  torso.add(chestFurPatch);

  // Scrubs V-neck diagonal trim bars
  for (const s of [-1, 1] as const) {
    const vTrim = new THREE.Mesh(
      trackGeo(new THREE.CapsuleGeometry(0.015, 0.14, 6, 10)),
      scrubsDarkTrimMat,
    );
    vTrim.position.set(s * 0.065, 0.425, 0.205);
    vTrim.rotation.z = s * 0.52;
    vTrim.rotation.x = -0.34;
    torso.add(vTrim);
  }

  // Open tailored white doctor lab coat (Left front panel, Right front panel, Seamless back shell)
  const coatBackGeo = trackGeo(
    new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.315, -0.08),
        new THREE.Vector2(0.35, 0.04),
        new THREE.Vector2(0.342, 0.20),
        new THREE.Vector2(0.325, 0.36),
        new THREE.Vector2(0.265, 0.49),
      ],
      22,
      Math.PI * 0.55,
      Math.PI * 0.90,
    ),
  );
  coatBackGeo.scale(1.04, 1, 0.90);
  const coatBackMesh = new THREE.Mesh(coatBackGeo, coatMat);
  torso.add(coatBackMesh);

  for (const s of [-1, 1] as const) {
    const panelGeo = trackGeo(createLabCoatFrontPanel(s));
    panelGeo.scale(1.04, 1, 0.90);
    const panelMesh = new THREE.Mesh(panelGeo, coatMat);
    torso.add(panelMesh);

    // Tailored notched lapel collar on chest front
    const lapelShape = new THREE.Shape();
    lapelShape.moveTo(0, 0.22);
    lapelShape.lineTo(s * 0.11, 0.14);
    lapelShape.lineTo(s * 0.085, 0.05);
    lapelShape.lineTo(s * 0.125, -0.01);
    lapelShape.lineTo(s * 0.025, -0.17);
    lapelShape.lineTo(0, -0.17);
    const lapelGeo = trackGeo(
      new THREE.ExtrudeGeometry(lapelShape, {
        depth: 0.018,
        bevelEnabled: true,
        bevelSize: 0.006,
        bevelThickness: 0.006,
        bevelSegments: 2,
      }),
    );
    const lapel = new THREE.Mesh(lapelGeo, coatMat);
    lapel.position.set(s * 0.125, 0.33, 0.225);
    lapel.rotation.y = s * -0.34;
    lapel.rotation.x = -0.22;
    torso.add(lapel);

    // Coat pocket patch (flush along rounded coat surface)
    const pocketGeo = trackGeo(
      new THREE.ExtrudeGeometry(createRoundedRectShape(0.105, 0.11, 0.022), {
        depth: 0.005,
        bevelEnabled: true,
        bevelSize: 0.003,
        bevelThickness: 0.003,
      }),
    );
    const pocket = new THREE.Mesh(pocketGeo, coatMat);
    pocket.position.set(s * 0.245, 0.07, 0.218);
    pocket.rotation.y = s * 0.68;
    torso.add(pocket);
  }

  // Coat decorative buttons on right edge
  for (let i = 0; i < 3; i += 1) {
    const btn = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.014, 0.014, 0.008, 12)), buttonMat);
    btn.rotation.x = Math.PI / 2;
    btn.position.set(-0.125, 0.21 - i * 0.09, 0.285 - i * 0.003);
    btn.rotation.z = -0.22;
    torso.add(btn);
  }

  // Subtle hip coat skirt flare anchors (smooth curved coat arc segments instead of rigid flat flaps)
  const buildCoatFlap = (side: 1 | -1) => {
    const flapGroup = new THREE.Group();
    flapGroup.position.set(side * 0.17, -0.02, 0);
    torso.add(flapGroup);
    return flapGroup;
  };
  const coatFlapL = buildCoatFlap(1);
  const coatFlapR = buildCoatFlap(-1);

  // White lab coat collar ring around back of neck
  const collarCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.14, 0.47, 0.16),
    new THREE.Vector3(-0.20, 0.51, -0.02),
    new THREE.Vector3(0, 0.53, -0.19),
    new THREE.Vector3(0.20, 0.51, -0.02),
    new THREE.Vector3(0.14, 0.47, 0.16),
  ]);
  const collarMesh = new THREE.Mesh(trackGeo(new THREE.TubeGeometry(collarCurve, 24, 0.03, 10, false)), coatMat);
  torso.add(collarMesh);

  // ---- 3D Stethoscope Draped Proudly Outside Collar & Coat Lapels ----
  const stethNeckCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.185, 0.22, 0.268),
    new THREE.Vector3(-0.175, 0.37, 0.258),
    new THREE.Vector3(-0.195, 0.495, 0.06),
    new THREE.Vector3(0, 0.54, -0.17),
    new THREE.Vector3(0.195, 0.495, 0.06),
    new THREE.Vector3(0.175, 0.37, 0.258),
    new THREE.Vector3(0.185, 0.24, 0.268),
  ]);
  const stethTube = new THREE.Mesh(
    trackGeo(new THREE.TubeGeometry(stethNeckCurve, 40, 0.016, 10, false)),
    stethTubeMat,
  );
  torso.add(stethTube);

  // Stethoscope acoustic chest bell hanging clearly on character's left coat chest (+X)
  const stethBellRim = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.044, 0.048, 0.018, 22)),
    chromeMat,
  );
  stethBellRim.rotation.x = Math.PI / 2 - 0.1;
  stethBellRim.rotation.z = -0.26;
  stethBellRim.position.set(0.185, 0.225, 0.28);
  torso.add(stethBellRim);

  const stethDiaphragm = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.032, 0.032, 0.02, 18)),
    stethTubeMat,
  );
  stethDiaphragm.rotation.copy(stethBellRim.rotation);
  stethDiaphragm.position.set(0.185, 0.225, 0.284);
  torso.add(stethDiaphragm);

  // Sleek binaural Y-earpieces resting cleanly outside character's right lapel (-X)
  for (const offset of [-0.025, 0.025]) {
    const tipTube = new THREE.Mesh(
      trackGeo(new THREE.CapsuleGeometry(0.0075, 0.055, 4, 8)),
      chromeMat,
    );
    tipTube.position.set(-0.185 + offset, 0.195, 0.268);
    tipTube.rotation.z = offset > 0 ? 0.3 : -0.3;
    tipTube.rotation.y = -0.35;
    torso.add(tipTube);

    const earTip = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.014, 10, 8)), stethTubeMat);
    earTip.position.set(-0.185 + offset * 1.35, 0.16, 0.27);
    torso.add(earTip);
  }

  // ---- Emerald Heart-Plus Doctor Pin Badge on Left Chest ----
  const badgeGroup = new THREE.Group();
  badgeGroup.position.set(0.205, 0.38, 0.255);
  badgeGroup.rotation.y = 0.38;
  badgeGroup.rotation.x = -0.22;
  torso.add(badgeGroup);

  const badgeRim = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.056, 0.056, 0.014, 24)), coatMat);
  badgeRim.rotation.x = Math.PI / 2;
  badgeGroup.add(badgeRim);

  const badgeEmerald = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.044, 0.044, 0.016, 24)),
    emeraldBadgeMat,
  );
  badgeEmerald.rotation.x = Math.PI / 2;
  badgeGroup.add(badgeEmerald);

  const badgeCrossV = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.014, 0.044, 0.02)), coatMat);
  const badgeCrossH = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.044, 0.014, 0.02)), coatMat);
  badgeGroup.add(badgeCrossV, badgeCrossH);

  // ---- Helper: Articulated Arms, Coat Sleeves, Cuffs & Cute Rounded Paws w/ Rose Pads ----
  const buildArm = (side: 1 | -1) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.315, 0.41, 0.02);
    torso.add(shoulder);

    const shoulderSphere = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.095, 16, 14)), coatMat);
    shoulder.add(shoulderSphere);

    const upperArm = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.092, 0.084, 0.215, 18)),
      coatMat,
    );
    upperArm.position.set(0, -0.107, 0);
    shoulder.add(upperArm);

    const elbow = new THREE.Group();
    elbow.position.set(0, -0.215, 0);
    shoulder.add(elbow);

    const elbowCap = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.084, 14, 12)), coatMat);
    elbow.add(elbowCap);

    const forearmSleeve = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.082, 0.088, 0.17, 18)),
      coatMat,
    );
    forearmSleeve.position.set(0, -0.08, 0);
    elbow.add(forearmSleeve);

    const sleeveCuff = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.086, 0.014, 10, 20)),
      coatMat,
    );
    sleeveCuff.rotation.x = Math.PI / 2;
    sleeveCuff.position.set(0, -0.16, 0);
    elbow.add(sleeveCuff);

    const wrist = new THREE.Group();
    wrist.position.set(0, -0.175, 0);
    elbow.add(wrist);

    const paw = new THREE.Group();
    wrist.add(paw);

    // Furred wrist transition
    const furWrist = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.06, 14, 12)), brownFurMat);
    furWrist.position.set(0, 0.005, 0);
    paw.add(furWrist);

    // Soft rounded otter palm (angled downward from wrist)
    const palmMesh = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.074, 18, 14)), brownFurMat);
    palmMesh.scale.set(1.06, 1.18, 0.68);
    palmMesh.position.set(0, -0.065, 0);
    paw.add(palmMesh);

    // Rose heart palm pad on anterior palm face (+Z)
    const mainPad = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.036, 14, 12)), pawPadMat);
    mainPad.scale.set(1.1, 0.95, 0.35);
    mainPad.position.set(0, -0.065, 0.044);
    paw.add(mainPad);

    // 4 cute stubby otter fingers + inner thumb with micro rose toe-beans!
    const fingerSpecs = [
      { x: -0.045, y: -0.132, z: 0.005, r: 0.022, len: 0.046 },
      { x: -0.015, y: -0.146, z: 0.008, r: 0.024, len: 0.052 },
      { x: 0.017, y: -0.144, z: 0.008, r: 0.023, len: 0.05 },
      { x: 0.046, y: -0.128, z: 0.005, r: 0.02, len: 0.042 },
    ];
    for (const fs of fingerSpecs) {
      const fCap = new THREE.Mesh(
        trackGeo(new THREE.CapsuleGeometry(fs.r, fs.len * 0.5, 6, 10)),
        brownFurMat,
      );
      fCap.position.set(fs.x, fs.y, fs.z);
      paw.add(fCap);

      const bean = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(fs.r * 0.56, 10, 8)), pawPadMat);
      bean.scale.set(1, 1, 0.45);
      bean.position.set(fs.x, fs.y - 0.01, fs.z + fs.r * 0.78);
      paw.add(bean);
    }

    // Opposable thumb on medial side
    const thumb = new THREE.Mesh(trackGeo(new THREE.CapsuleGeometry(0.021, 0.03, 6, 10)), brownFurMat);
    thumb.position.set(-side * 0.064, -0.075, 0.022);
    thumb.rotation.z = side * 0.65;
    paw.add(thumb);

    return { shoulder, elbow, wrist, paw };
  };

  const armR = buildArm(-1); // Screen left (waves / wai / cheer / heart)
  const armL = buildArm(1); // Screen right (holds patient record clipboard / wai / cheer)

  // ---- Clinical Patient-Record Clipboard Attached to Left Paw ----
  const clipboard = new THREE.Group();
  clipboard.position.set(0.02, -0.12, 0.055);
  armL.paw.add(clipboard);

  const boardGeo = trackGeo(
    new THREE.ExtrudeGeometry(createRoundedRectShape(0.30, 0.40, 0.035), {
      depth: 0.018,
      bevelEnabled: true,
      bevelSize: 0.006,
      bevelThickness: 0.006,
      bevelSegments: 3,
    }),
  );
  const boardMesh = new THREE.Mesh(boardGeo, clipboardShellMat);
  boardMesh.position.set(0, -0.04, 0);
  clipboard.add(boardMesh);

  const paperMesh = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(0.245, 0.33)),
    clipboardSheetMat,
  );
  paperMesh.position.set(0, -0.045, 0.025);
  clipboard.add(paperMesh);

  const clipMetal = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.11, 0.036, 0.028)),
    chromeMat,
  );
  clipMetal.position.set(0, 0.145, 0.02);
  clipboard.add(clipMetal);

  // ---- Neck & Fluffy Articulated 3D Otter Head ----
  const neck = new THREE.Group();
  neck.position.set(0, 0.50, 0.01);
  torso.add(neck);

  const neckFur = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.16, 0.18, 0.14, 20)), creamFurMat);
  neckFur.position.set(0, 0.04, 0.02);
  neck.add(neckFur);

  const head = new THREE.Group();
  head.position.set(0, 0.30, 0.01);
  neck.add(head);

  // Broad, slightly flat Pixar otter skull
  const skull = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.41, 32, 26)), brownFurMat);
  skull.scale.set(1.13, 0.90, 0.96);
  head.add(skull);

  // Smooth soft cheek contour framing (tucked seamlessly into skull)
  for (const s of [-1, 1] as const) {
    const cheekFluff = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.135, 18, 14)), brownFurMat);
    cheekFluff.scale.set(0.96, 0.84, 0.88);
    cheekFluff.position.set(s * 0.295, -0.075, 0.055);
    head.add(cheekFluff);
  }

  // Tiny cute crown fur tufts
  const tuft1 = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.045, 0.085, 8)), brownFurMat);
  tuft1.position.set(-0.025, 0.37, 0.03);
  tuft1.rotation.z = 0.24;
  const tuft2 = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.036, 0.072, 8)), brownFurMat);
  tuft2.position.set(0.035, 0.36, 0.02);
  tuft2.rotation.z = -0.32;
  head.add(tuft1, tuft2);

  // ---- Low Side-Tucked Rounded River-Otter Ears ----
  for (const s of [-1, 1] as const) {
    const earGroup = new THREE.Group();
    earGroup.position.set(s * 0.435, 0.13, -0.04);
    earGroup.rotation.z = s * -0.58;
    earGroup.rotation.y = s * -0.22;
    head.add(earGroup);

    const earOuter = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.082, 18, 14)), brownFurMat);
    earOuter.scale.set(0.95, 1.05, 0.56);
    earGroup.add(earOuter);

    const earInner = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.052, 14, 12)), innerEarMat);
    earInner.scale.set(0.88, 0.95, 0.42);
    earInner.position.set(0, -0.005, 0.028);
    earGroup.add(earInner);
  }

  // ---- Warm Expressive Puppy-Otter Eyes w/ Curved Wrapping 3D Eyelids ----
  const buildEye = (side: 1 | -1) => {
    const eyeGroup = new THREE.Group();
    eyeGroup.position.set(side * 0.18, 0.052, 0.315);
    eyeGroup.rotation.y = side * 0.20;
    head.add(eyeGroup);

    // Subtle soft ambient fur socket cushion
    const rim = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.082, 0.013, 10, 24)), darkFurAccentMat);
    rim.position.z = 0.004;
    eyeGroup.add(rim);

    // Sclera slightly tucked at outer corner for expressive warmth
    const sclera = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.076, 20, 16)), scleraMat);
    eyeGroup.add(sclera);

    // Deep glossy espresso iris/pupil dome forward
    const cornea = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.073, 22, 18)), corneaMat);
    cornea.position.set(side * -0.004, 0.002, 0.009);
    eyeGroup.add(cornea);

    // Bright dual Pixar catchlight specular spheres
    const glintMain = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.020, 12, 10)), catchlightMat);
    glintMain.position.set(-0.024, 0.026, 0.074);
    eyeGroup.add(glintMain);

    const glintMini = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.009, 10, 8)), catchlightMat);
    glintMini.position.set(0.020, -0.018, 0.075);
    eyeGroup.add(glintMini);

    // Upper physically wrapping curved 3D eyelid dome (rests high so luminous awake eyes shine clearly)
    const upperLid = new THREE.Group();
    eyeGroup.add(upperLid);
    const upperShell = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.086, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.42)),
      brownFurMat,
    );
    upperLid.add(upperShell);
    upperLid.rotation.x = -0.88;

    const lowerLid = new THREE.Group();
    eyeGroup.add(lowerLid);
    const lowerShell = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.085, 20, 12, 0, Math.PI * 2, Math.PI * 0.60, Math.PI * 0.40)),
      brownFurMat,
    );
    lowerLid.add(lowerShell);
    lowerLid.rotation.x = 0.48;

    // Soft sculpted brow ridge hugging skull forehead sleekly
    const brow = new THREE.Group();
    brow.position.set(side * 0.175, 0.155, 0.312);
    brow.rotation.z = side * -0.15;
    brow.rotation.x = -0.32;
    head.add(brow);
    const browTuft = new THREE.Mesh(trackGeo(new THREE.CapsuleGeometry(0.012, 0.044, 6, 10)), darkFurAccentMat);
    browTuft.rotation.z = Math.PI / 2;
    brow.add(browTuft);

    return { upperLid, lowerLid, brow };
  };

  const eyeL = buildEye(1);
  const eyeR = buildEye(-1);

  // ---- Plump Cream-Beige Muzzle Pads, Wet Nose, Whisker Freckles & 3D Tapered Whiskers ----
  const bridgeFur = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.115, 18, 14)), creamFurMat);
  bridgeFur.scale.set(1.12, 0.85, 0.95);
  bridgeFur.position.set(0, -0.015, 0.345);
  head.add(bridgeFur);

  const buildMuzzleSide = (side: 1 | -1) => {
    const muz = new THREE.Group();
    muz.position.set(side * 0.105, -0.068, 0.348);
    head.add(muz);

    const pad = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.122, 22, 16)), creamFurMat);
    pad.scale.set(1.16, 0.78, 0.94);
    muz.add(pad);

    // Subtle dark upturned smile lip crease under each muzzle cushion (:3 otter smile)
    const smileCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, -0.088, 0.058),
      new THREE.Vector3(side * 0.045, -0.098, 0.045),
      new THREE.Vector3(side * 0.088, -0.072, 0.015),
    ]);
    const smileEdge = new THREE.Mesh(
      trackGeo(new THREE.TubeGeometry(smileCurve, 12, 0.0085, 6, false)),
      darkFurAccentMat,
    );
    muz.add(smileEdge);

    // Tiny cute dark brown whisker pore freckles
    const poreOffsets = [
      [0.035, 0.028, 0.115],
      [0.068, 0.015, 0.105],
      [0.052, -0.012, 0.112],
      [0.086, -0.016, 0.092],
    ];
    for (const [px, py, pz] of poreOffsets) {
      const pore = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.006, 8, 6)), darkFurAccentMat);
      pore.position.set(side * px, py, pz);
      muz.add(pore);
    }

    // Whiskers group attached cleanly to muzzle cheek!
    const whiskers = new THREE.Group();
    whiskers.position.set(side * 0.06, -0.004, 0.09);
    muz.add(whiskers);

    const whiskerAngles = [
      { dy: 0.035, dz: -0.02, reach: 0.25, arch: 0.025 },
      { dy: 0.012, dz: -0.03, reach: 0.29, arch: 0.014 },
      { dy: -0.012, dz: -0.025, reach: 0.28, arch: -0.008 },
      { dy: -0.032, dz: -0.015, reach: 0.23, arch: -0.024 },
    ];
    for (const wa of whiskerAngles) {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, wa.dy * 0.3, 0),
        new THREE.Vector3(side * wa.reach * 0.45, wa.dy + wa.arch, wa.dz * 0.4),
        new THREE.Vector3(side * wa.reach, wa.dy * 1.15 - 0.012, wa.dz - 0.045),
      ]);
      const wMesh = new THREE.Mesh(trackGeo(new THREE.TubeGeometry(curve, 10, 0.0042, 6, false)), whiskerMat);
      whiskers.add(wMesh);
    }

    return { muz, whiskers };
  };

  const muzL = buildMuzzleSide(1);
  const muzR = buildMuzzleSide(-1);

  // Wet Glossy Shield Diamond Otter Nose
  const noseGeo = trackGeo(createNoseShieldGeometry());
  const noseTip = new THREE.Mesh(noseGeo, noseMat);
  noseTip.position.set(0, -0.022, 0.435);
  head.add(noseTip);

  // ---- Recessed 3D Oral Cavity, Upper Teeth & Real Articulated Lower Jaw + 3D Tongue ----
  const upperMouthBack = new THREE.Mesh(
    trackGeo(new THREE.SphereGeometry(0.12, 20, 14)),
    oralCavityMat,
  );
  upperMouthBack.scale.set(1.15, 0.62, 0.88);
  upperMouthBack.position.set(0, -0.145, 0.30);
  head.add(upperMouthBack);

  // Cute tiny upper rounded canine tips tucked cleanly under muzzle pads
  for (const s of [-1, 1] as const) {
    const tooth = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.013, 0.022, 8)), toothMat);
    tooth.rotation.x = Math.PI;
    tooth.position.set(s * 0.058, -0.145, 0.372);
    head.add(tooth);
  }

  // Real Articulated Furry Lower Jaw Hinge (chin sits low beneath oral floor so tongue is clearly visible when speaking!)
  const jaw = new THREE.Group();
  jaw.position.set(0, -0.155, 0.21);
  head.add(jaw);

  const lowerChin = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.14, 22, 16)), creamFurMat);
  lowerChin.scale.set(1.12, 0.42, 0.96);
  lowerChin.position.set(0, -0.048, 0.11);
  jaw.add(lowerChin);

  const lowerInnerMouth = new THREE.Mesh(
    trackGeo(new THREE.SphereGeometry(0.095, 16, 10)),
    oralCavityMat,
  );
  lowerInnerMouth.scale.set(1.16, 0.34, 1.0);
  lowerInnerMouth.position.set(0, -0.018, 0.135);
  jaw.add(lowerInnerMouth);

  const tongue = new THREE.Group();
  tongue.position.set(0, -0.008, 0.145);
  jaw.add(tongue);

  const tonguePad = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.072, 18, 12)), tongueMat);
  tonguePad.scale.set(1.06, 0.36, 1.15);
  tonguePad.position.set(0, 0.004, 0.025);
  tongue.add(tonguePad);

  const rig: DoctorOtter3DRig = {
    root,
    groundShadow,
    bones: {
      hips,
      torso,
      coatFlapL,
      coatFlapR,
      tailBase,
      tailMid,
      tailTip,
      hipL: legL.hip,
      kneeL: legL.knee,
      ankleL: legL.ankle,
      hipR: legR.hip,
      kneeR: legR.knee,
      ankleR: legR.ankle,
      shoulderR: armR.shoulder,
      elbowR: armR.elbow,
      wristR: armR.wrist,
      pawR: armR.paw,
      shoulderL: armL.shoulder,
      elbowL: armL.elbow,
      wristL: armL.wrist,
      pawL: armL.paw,
      clipboard,
      neck,
      head,
      jaw,
      tongue,
      muzzleL: muzL.muz,
      muzzleR: muzR.muz,
      whiskersL: muzL.whiskers,
      whiskersR: muzR.whiskers,
      browL: eyeL.brow,
      browR: eyeR.brow,
      upperLidL: eyeL.upperLid,
      lowerLidL: eyeL.lowerLid,
      upperLidR: eyeR.upperLid,
      lowerLidR: eyeR.lowerLid,
      noseTip,
    },
    state: {
      rootYaw: 0,
      jawOpen: 0,
      blinkAmount: 0,
      happySquint: 0,
      currentPose: 'auto',
      activeGesture: 'welcome-wave',
    },
    dispose: () => {
      for (const g of geometriesToDispose) g.dispose();
      for (const m of materialsToDispose) m.dispose();
    },
  };

  return rig;
}

function damp(current: number, target: number, lambda: number, dtSec: number): number {
  const alpha = 1 - Math.exp(-lambda * Math.min(0.08, Math.max(0.001, dtSec)));
  return current + (target - current) * alpha;
}

/**
 * Evaluates natural 3D blink envelope (smooth 140ms blink every ~3.2s with occasional double blink).
 */
function sampleBlinkEnvelope(timeSec: number): number {
  const cycle = 3.4;
  const phase = (timeSec + 0.7) % cycle;
  if (phase < 0.15) {
    return Math.sin((phase / 0.15) * Math.PI);
  }
  return 0;
}

/**
 * Applies smooth, exponentially-damped 60 FPS 3D skeletal pose, true bipedal gait walking stride,
 * authentic Thai Wai bow, speech jaw-hinge lip-sync, tail S-wave, and whisker micro-motion.
 */
export function applyDoctorOtter3DPose(
  rig: DoctorOtter3DRig,
  params: DoctorOtter3DApplyParams,
): void {
  const { pose, timeSec, dtSec, speaking, energetic, facing = 0 } = params;
  const { bones, state } = rig;
  const spring = dtSec > 0.04 ? 14 : 11;

  // Target joint angles (in radians)
  let targetRootY = 0;
  let targetRootYaw = 0;
  let targetHipY = 0.44;
  let targetHipX = 0;
  let targetHipZ = 0;
  let targetHipRotY = 0;
  let targetTorsoRotX = 0;
  let targetTorsoRotY = 0;
  let targetTorsoRotZ = 0;

  let targetHeadRotX = 0;
  let targetHeadRotY = 0;
  let targetHeadRotZ = 0;

  let hipLRotX = 0;
  let kneeLRotX = 0;
  let ankleLRotX = 0;
  let hipRRotX = 0;
  let kneeRRotX = 0;
  let ankleRRotX = 0;

  // Default relaxed friendly doctor stance
  // Clavicle slide protraction targets (pulls shoulders cleanly forward/inward during Thai Wai!)
  let shOffX = 0;
  let shOffZ = 0;

  let shRRotX = -0.15;
  let shRRotY = 0;
  let shRRotZ = -0.24;
  let elRRotX = -0.45;
  let elRRotZ = 0.12;
  let wrRRotX = 0;
  let wrRRotY = 0;
  let wrRRotZ = 0;

  let shLRotX = -0.35;
  let shLRotY = 0.12;
  let shLRotZ = 0.24;
  let elLRotX = -0.95;
  let elLRotZ = -0.18;
  let wrLRotX = 0.25;
  let wrLRotY = -0.12;
  let wrLRotZ = 0;

  let clipVisScale = 1;
  let clipRotX = 0;
  let clipRotY = 0;
  let clipRotZ = 0;

  let tailBaseX = -0.18;
  let tailBaseY = 0.44 + Math.sin(timeSec * 2.1) * 0.18;
  let tailMidY = 0.40 + Math.sin(timeSec * 2.1 - 0.65) * 0.24;
  let tailTipY = 0.36 + Math.sin(timeSec * 2.1 - 1.35) * 0.28;

  let happySquint = 0.18;

  // Lip-sync sample (drives 3D lower jaw + tongue + cheeks)
  const lip = sampleOtterLipSync(timeSec, speaking);
  const breath = Math.sin(timeSec * 2.4);

  // Subtle ambient chest breathing
  bones.torso.scale.set(1 + breath * 0.014, 1 - breath * 0.01, 1 + breath * 0.018);

  if (pose === 'walking') {
    // True 3D bipedal walking gait cycle!
    const gaitSpeed = energetic ? 6.2 : 5.2;
    const g = timeSec * gaitSpeed;
    const s = Math.sin(g);
    const c = Math.cos(g);

    // Turn character naturally 3/4 into travel direction so legs swing dynamically in perspective
    targetRootYaw = facing === -1 ? -0.92 : 0.92;
    targetRootY = Math.abs(s) * 0.042;
    targetHipX = c * 0.022;
    targetHipZ = 0;
    targetHipRotY = s * 0.18;
    targetTorsoRotX = 0.08 + Math.abs(c) * 0.03;
    targetTorsoRotY = -s * 0.20;
    targetTorsoRotZ = c * 0.06;

    // Right & Left leg alternating stride with real knee lift & ankle plantar/dorsiflexion
    const swingR = s;
    const swingL = -s;
    hipRRotX = swingR * 0.62;
    hipLRotX = swingL * 0.62;
    kneeRRotX = Math.max(0, c) * 0.85 + 0.08;
    kneeLRotX = Math.max(0, -c) * 0.85 + 0.08;
    ankleRRotX = -swingR * 0.35 - Math.max(0, c) * 0.25;
    ankleLRotX = -swingL * 0.35 - Math.max(0, -c) * 0.25;

    // Opposing arm swing (Right arm swings opposite right leg, Left holds clipboard steadily with gentle bounce)
    shRRotX = -swingR * 0.56 - 0.1;
    shRRotZ = -0.22;
    elRRotX = -0.45 - Math.max(0, -swingR) * 0.35;

    shLRotX = swingR * 0.28 - 0.38;
    elLRotX = -0.95 + s * 0.10;
    wrLRotX = 0.22;

    // Peek glance warmly toward the user slightly while walking!
    targetHeadRotY = (facing === -1 ? 0.34 : -0.34) + Math.sin(timeSec * 1.4) * 0.06;
    targetHeadRotZ = c * 0.05;
    targetHeadRotX = -0.04 + Math.abs(s) * 0.04;

    // Energetic walking tail counterweight sway
    tailBaseX = -0.12 + Math.abs(s) * 0.08;
    tailBaseY = -s * 0.32;
    tailMidY = -Math.sin(g - 0.55) * 0.38;
    tailTipY = -Math.sin(g - 1.1) * 0.44;
    happySquint = 0.28;
  } else if (pose === 'wai') {
    // Authentic palm-to-palm Thai Wai bow solved accurately with clavicle protraction!
    const breatheSlow = Math.sin(timeSec * 1.8);
    targetRootYaw = 0;
    targetTorsoRotX = 0.14 + breatheSlow * 0.025;
    targetHeadRotX = 0.12 + breatheSlow * 0.02;
    targetHeadRotZ = Math.sin(timeSec * 0.9) * 0.03;

    shOffX = 0.085;
    shOffZ = 0.065;

    shRRotX = -0.70;
    shRRotY = 0.10;
    shRRotZ = 0.40;
    elRRotX = -1.0;
    elRRotZ = 0.35;
    wrRRotX = -1.0;
    wrRRotY = 2.4;
    wrRRotZ = -0.4;

    shLRotX = -0.70;
    shLRotY = -0.10;
    shLRotZ = -0.40;
    elLRotX = -1.0;
    elLRotZ = -0.35;
    wrLRotX = -1.0;
    wrLRotY = -2.4;
    wrLRotZ = 0.4;

    clipVisScale = 0.001; // Cleanly tuck clipboard away during solemn palm-to-palm Wai
    happySquint = 0.36;
  } else if (pose === 'cheer') {
    // High-energy rehab motivation cheer!
    const bounce = Math.abs(Math.sin(timeSec * 4.4));
    const pump = Math.sin(timeSec * 8.2);
    targetRootY = bounce * 0.065;
    targetTorsoRotX = -0.06;
    targetTorsoRotZ = Math.sin(timeSec * 4.1) * 0.07;

    kneeRRotX = (1 - bounce) * 0.16;
    kneeLRotX = (1 - bounce) * 0.16;
    hipRRotX = -kneeRRotX * 0.5;
    hipLRotX = -kneeLRotX * 0.5;

    // Overhead joyful arm raise + pump!
    shRRotX = -0.35;
    shRRotZ = -2.35 + pump * 0.18;
    elRRotX = -0.28;
    wrRRotZ = pump * 0.14;

    shLRotX = -0.55;
    shLRotZ = 1.65 - pump * 0.14;
    elLRotX = -0.45;
    clipRotY = -0.25;

    targetHeadRotY = Math.sin(timeSec * 2.2) * 0.12;
    targetHeadRotZ = Math.sin(timeSec * 4.1) * 0.11;
    tailBaseY = Math.sin(timeSec * 6.5) * 0.32;
    tailMidY = Math.sin(timeSec * 6.5 - 0.6) * 0.42;
    tailTipY = Math.sin(timeSec * 6.5 - 1.2) * 0.48;
    happySquint = 0.55;
  } else if (pose === 'heart') {
    // Warm caring doctor empathy pose — hand lovingly over chest badge
    const sway = Math.sin(timeSec * 1.5);
    targetTorsoRotZ = sway * 0.04;
    targetHeadRotZ = 0.14 + sway * 0.04;
    targetHeadRotX = 0.04;

    shRRotX = -0.78;
    shRRotY = 0.62;
    shRRotZ = -0.05;
    elRRotX = -1.25;
    elRRotZ = -0.38;

    shLRotX = -0.42;
    elLRotX = -0.95;
    wrLRotX = 0.22;
    clipRotY = -0.18;
    happySquint = 0.44;
  } else {
    // 'waving' OR full 6-act 'auto' welcome/speaking choreography!
    const actIdx =
      pose === 'waving'
        ? 0
        : Math.floor((timeSec / OTTER_CHOREOGRAPHY_ACT_DURATION_SEC) % OTTER_CHOREOGRAPHY_GESTURES.length);
    const gesture = OTTER_CHOREOGRAPHY_GESTURES[actIdx];
    state.activeGesture = gesture;
    const localT = pose === 'waving' ? timeSec : timeSec % OTTER_CHOREOGRAPHY_ACT_DURATION_SEC;

    if (gesture === 'welcome-wave') {
      const wave = Math.sin(timeSec * 7.2);
      const bounce = energetic ? Math.abs(Math.sin(timeSec * 3.1)) * 0.028 : 0;
      targetRootY = bounce;
      targetRootYaw = Math.sin(timeSec * 1.2) * 0.12;
      targetTorsoRotZ = Math.sin(timeSec * 2.2) * 0.045;
      targetHeadRotZ = Math.sin(timeSec * 2.2 + 0.5) * 0.08;
      targetHeadRotY = Math.sin(timeSec * 1.3) * 0.10;

      // Raise right arm high & wave friendly paw toward viewer (+Z)
      shRRotX = -0.35;
      shRRotZ = -2.18 + wave * 0.24;
      elRRotX = -0.38;
      elRRotZ = -0.25 + wave * 0.28;
      wrRRotY = -0.15;
      wrRRotZ = wave * 0.22;

      // Left arm holds clipboard cleanly outward
      shLRotX = -0.45;
      shLRotY = 0.15;
      elLRotX = -0.92;
      happySquint = 0.40;
    } else if (gesture === 'present-clipboard') {
      // Turn slightly, extend left clipboard forward & gesture with right hand toward it
      const pulse = Math.sin(localT * 3.2);
      targetRootYaw = -0.24;
      targetTorsoRotX = 0.05;
      targetHeadRotY = 0.16;
      targetHeadRotZ = -0.07;

      shLRotX = -0.82;
      shLRotY = 0.18;
      elLRotX = -0.55;
      wrLRotX = 0.28;
      clipRotY = -0.22;

      shRRotX = -0.68 + pulse * 0.08;
      shRRotY = 0.34;
      elRRotX = -0.78;
      wrRRotY = 0.35;
      happySquint = 0.30;
    } else if (gesture === 'thai-bow-greet') {
      targetRootYaw = 0;
      targetTorsoRotX = 0.15;
      targetHeadRotX = 0.12;
      shOffX = 0.085;
      shOffZ = 0.065;
      shRRotX = -0.70;
      shRRotY = 0.10;
      shRRotZ = 0.40;
      elRRotX = -1.0;
      elRRotZ = 0.35;
      wrRRotX = -1.0;
      wrRRotY = 2.4;
      wrRRotZ = -0.4;
      shLRotX = -0.70;
      shLRotY = -0.10;
      shLRotZ = -0.40;
      elLRotX = -1.0;
      elLRotZ = -0.35;
      wrLRotX = -1.0;
      wrLRotY = -2.4;
      wrLRotZ = 0.4;
      clipVisScale = 0.001;
      happySquint = 0.40;
    } else if (gesture === 'energetic-cheer') {
      const bounce = Math.abs(Math.sin(localT * 4.8));
      const pump = Math.sin(localT * 9.0);
      targetRootY = bounce * 0.055;
      shRRotZ = -2.32 + pump * 0.2;
      elRRotX = -0.24;
      shLRotZ = 1.55 - pump * 0.15;
      elLRotX = -0.45;
      targetHeadRotZ = Math.sin(localT * 4.5) * 0.10;
      tailBaseY = Math.sin(localT * 7.2) * 0.30;
      happySquint = 0.52;
    } else if (gesture === 'attentive-head-tilt') {
      targetRootYaw = 0.15;
      targetHeadRotZ = 0.24;
      targetHeadRotY = -0.14;
      targetHeadRotX = -0.04;
      shRRotX = -0.95;
      shRRotY = 0.35;
      elRRotX = -1.32;
      shLRotX = -0.40;
      elLRotX = -0.98;
      happySquint = 0.22;
    } else {
      // 'warm-explaining'
      const sway = Math.sin(localT * 3.0);
      targetRootYaw = sway * 0.18;
      targetTorsoRotZ = sway * 0.05;
      targetHeadRotY = -sway * 0.10;
      targetHeadRotZ = Math.sin(localT * 2.4) * 0.08;
      shRRotX = -0.62 - Math.abs(sway) * 0.22;
      shRRotZ = -0.65 - sway * 0.22;
      elRRotX = -0.55;
      shLRotX = -0.48;
      elLRotX = -0.88 + sway * 0.08;
      happySquint = 0.34;
    }
  }

  // ---- Integrate Smooth Exponentially Damped Joint Transforms ----
  bones.hips.position.y = damp(bones.hips.position.y, targetHipY + targetRootY, spring, dtSec);
  bones.hips.position.x = damp(bones.hips.position.x, targetHipX, spring, dtSec);
  bones.hips.position.z = damp(bones.hips.position.z, targetHipZ, spring, dtSec);
  bones.hips.rotation.y = damp(bones.hips.rotation.y, targetHipRotY, spring, dtSec);

  rig.root.rotation.y = damp(rig.root.rotation.y, targetRootYaw, spring * 0.85, dtSec);
  state.rootYaw = rig.root.rotation.y;

  // Ground shadow softly shrinks when jumping
  const shadowScale = Math.max(0.74, 1 - targetRootY * 2.6);
  rig.groundShadow.scale.set(shadowScale, shadowScale, 1);

  bones.torso.rotation.x = damp(bones.torso.rotation.x, targetTorsoRotX, spring, dtSec);
  bones.torso.rotation.y = damp(bones.torso.rotation.y, targetTorsoRotY, spring, dtSec);
  bones.torso.rotation.z = damp(bones.torso.rotation.z, targetTorsoRotZ, spring, dtSec);

  // Coat flaps follow leg forward swings gracefully
  bones.coatFlapL.rotation.x = damp(bones.coatFlapL.rotation.x, Math.min(0, hipLRotX * 0.45), spring, dtSec);
  bones.coatFlapR.rotation.x = damp(bones.coatFlapR.rotation.x, Math.min(0, hipRRotX * 0.45), spring, dtSec);

  // Head & expressive speech head-nod modulation
  const speechNod = speaking ? (lip.jawOpen - 0.2) * 0.07 : 0;
  bones.head.rotation.x = damp(bones.head.rotation.x, targetHeadRotX + speechNod, spring, dtSec);
  bones.head.rotation.y = damp(bones.head.rotation.y, targetHeadRotY, spring, dtSec);
  bones.head.rotation.z = damp(bones.head.rotation.z, targetHeadRotZ, spring, dtSec);

  // Legs
  bones.hipL.rotation.x = damp(bones.hipL.rotation.x, hipLRotX, spring, dtSec);
  bones.kneeL.rotation.x = damp(bones.kneeL.rotation.x, kneeLRotX, spring, dtSec);
  bones.ankleL.rotation.x = damp(bones.ankleL.rotation.x, ankleLRotX, spring, dtSec);

  bones.hipR.rotation.x = damp(bones.hipR.rotation.x, hipRRotX, spring, dtSec);
  bones.kneeR.rotation.x = damp(bones.kneeR.rotation.x, kneeRRotX, spring, dtSec);
  bones.ankleR.rotation.x = damp(bones.ankleR.rotation.x, ankleRRotX, spring, dtSec);

  // Clavicle protraction slide + Arms & Wrists
  bones.shoulderR.position.x = damp(bones.shoulderR.position.x, -0.315 + shOffX, spring, dtSec);
  bones.shoulderR.position.z = damp(bones.shoulderR.position.z, 0.02 + shOffZ, spring, dtSec);
  bones.shoulderL.position.x = damp(bones.shoulderL.position.x, 0.315 - shOffX, spring, dtSec);
  bones.shoulderL.position.z = damp(bones.shoulderL.position.z, 0.02 + shOffZ, spring, dtSec);

  bones.shoulderR.rotation.x = damp(bones.shoulderR.rotation.x, shRRotX, spring, dtSec);
  bones.shoulderR.rotation.y = damp(bones.shoulderR.rotation.y, shRRotY, spring, dtSec);
  bones.shoulderR.rotation.z = damp(bones.shoulderR.rotation.z, shRRotZ, spring, dtSec);
  bones.elbowR.rotation.x = damp(bones.elbowR.rotation.x, elRRotX, spring, dtSec);
  bones.elbowR.rotation.z = damp(bones.elbowR.rotation.z, elRRotZ, spring, dtSec);
  bones.wristR.rotation.x = damp(bones.wristR.rotation.x, wrRRotX, spring, dtSec);
  bones.wristR.rotation.y = damp(bones.wristR.rotation.y, wrRRotY, spring, dtSec);
  bones.wristR.rotation.z = damp(bones.wristR.rotation.z, wrRRotZ, spring, dtSec);

  bones.shoulderL.rotation.x = damp(bones.shoulderL.rotation.x, shLRotX, spring, dtSec);
  bones.shoulderL.rotation.y = damp(bones.shoulderL.rotation.y, shLRotY, spring, dtSec);
  bones.shoulderL.rotation.z = damp(bones.shoulderL.rotation.z, shLRotZ, spring, dtSec);
  bones.elbowL.rotation.x = damp(bones.elbowL.rotation.x, elLRotX, spring, dtSec);
  bones.elbowL.rotation.z = damp(bones.elbowL.rotation.z, elLRotZ, spring, dtSec);
  bones.wristL.rotation.x = damp(bones.wristL.rotation.x, wrLRotX, spring, dtSec);
  bones.wristL.rotation.y = damp(bones.wristL.rotation.y, wrLRotY, spring, dtSec);
  bones.wristL.rotation.z = damp(bones.wristL.rotation.z, wrLRotZ, spring, dtSec);

  // Clipboard transform & scale hide during Thai Wai
  const nextClipScale = damp(bones.clipboard.scale.x, clipVisScale, spring, dtSec);
  bones.clipboard.scale.setScalar(nextClipScale);
  bones.clipboard.rotation.x = damp(bones.clipboard.rotation.x, clipRotX, spring, dtSec);
  bones.clipboard.rotation.y = damp(bones.clipboard.rotation.y, clipRotY, spring, dtSec);
  bones.clipboard.rotation.z = damp(bones.clipboard.rotation.z, clipRotZ, spring, dtSec);

  // Fluid 3-bone S-wave tail
  bones.tailBase.rotation.x = damp(bones.tailBase.rotation.x, tailBaseX, spring, dtSec);
  bones.tailBase.rotation.y = damp(bones.tailBase.rotation.y, tailBaseY, spring, dtSec);
  bones.tailMid.rotation.y = damp(bones.tailMid.rotation.y, tailMidY, spring, dtSec);
  bones.tailTip.rotation.y = damp(bones.tailTip.rotation.y, tailTipY, spring, dtSec);

  // ---- Real 3D Articulated Lower Jaw Lip-Sync & Muzzle / Whisker / Nose Dynamics ----
  // When silent (`speaking === false`), tuck jaw smoothly shut so smile shows clean `:3` lip contour without protruding tongue!
  const targetJawAngle = speaking ? 0.14 + lip.jawOpen * 0.46 : -0.07;
  state.jawOpen = damp(state.jawOpen, targetJawAngle, 22, dtSec);
  bones.jaw.rotation.x = state.jawOpen;

  // Dynamic lip spread & pucker on chin width
  const mouthSpreadX = 1 + (lip.mouthWidth - 1) * 0.25;
  bones.jaw.scale.set(mouthSpreadX, 1, 1);

  // Pink coral 3D tongue stays tucked behind muzzle when mouth is shut, lifts warmly while speaking!
  const tongueReveal = Math.max(0, Math.min(1, (state.jawOpen - 0.04) * 4.5));
  bones.tongue.scale.set(1, 0.35 + tongueReveal * 0.65, 0.55 + tongueReveal * 0.45);
  bones.tongue.position.y = -0.018 + tongueReveal * (0.014 + lip.tongueLift * 0.02);
  bones.tongue.rotation.x = -lip.tongueLift * 0.18 * tongueReveal;

  // Cheeks & nose micro-bounce with speech
  const muzScale = 1 + lip.cheekLift * 0.06;
  bones.muzzleL.scale.set(muzScale, 1 - lip.cheekLift * 0.03, 1);
  bones.muzzleR.scale.set(muzScale, 1 - lip.cheekLift * 0.03, 1);
  bones.noseTip.position.y = -0.018 + lip.noseTwitch * 0.006;

  // Springy curved whiskers bounce naturally during talk & walking
  const wFlex = Math.sin(timeSec * 3.8) * 0.03 + lip.whiskerFlex * 0.09;
  bones.whiskersL.rotation.z = wFlex;
  bones.whiskersR.rotation.z = -wFlex;

  // Physically curved 3D eyelids stay tucked wide open (-0.88) until brief 140ms blinks!
  const blink = sampleBlinkEnvelope(timeSec);
  state.blinkAmount = damp(state.blinkAmount, blink, 28, dtSec);
  state.happySquint = damp(state.happySquint, happySquint, 10, dtSec);

  const upperRot = -0.88 + state.blinkAmount * 1.65;
  const lowerRot = 0.48 - state.blinkAmount * 0.90 - state.happySquint * 0.24;
  bones.upperLidL.rotation.x = upperRot;
  bones.upperLidR.rotation.x = upperRot;
  bones.lowerLidL.rotation.x = lowerRot;
  bones.lowerLidR.rotation.x = lowerRot;

  // Expressive eyebrows lift gently with speech & cheer
  const browLift = state.happySquint * 0.012 + (speaking ? lip.cheekLift * 0.01 : 0);
  bones.browL.position.y = 0.155 + browLift;
  bones.browR.position.y = 0.155 + browLift;
}
