import {
  OTTER_EYE_CLIP_LEFT,
  OTTER_EYE_CLIP_RIGHT,
  OTTER_RIG_BODY_SRC,
  OTTER_RIG_EAR_LEFT_SRC,
  OTTER_RIG_EAR_RIGHT_SRC,
  OTTER_RIG_EYE_PUPILS_SRC,
  OTTER_RIG_HEAD_BLINK_SRC,
  OTTER_RIG_HEAD_EYES_OPEN_SRC,
  OTTER_RIG_JAW_SRC,
  OTTER_RIG_MUZZLE_SRC,
  OTTER_RIG_TAIL_SRC,
  OTTER_RIG_TALK_SHEET_SRC,
  OTTER_RIG_VISEME_BOX,
  OTTER_RIG_VISEME_COUNT,
  OTTER_RIG_WINK_RIGHT_SRC,
  withRigVersion,
  type OtterKinematicsFrame,
  type OtterLipSyncFrame,
} from '../components/DoctorOtterLiveRig';

export const OTTER_RIG_VIEWBOX_W = 318;
export const OTTER_RIG_VIEWBOX_H = 420;

const DEG2RAD = Math.PI / 180;

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clampRange(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function quintic(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function rotate2D(
  x: number,
  y: number,
  cx: number,
  cy: number,
  deg: number,
): [number, number] {
  if (Math.abs(deg) < 1e-5) return [x, y];
  const th = deg * DEG2RAD;
  const c = Math.cos(th);
  const s = Math.sin(th);
  const dx = x - cx;
  const dy = y - cy;
  return [cx + dx * c - dy * s, cy + dx * s + dy * c];
}

/**
 * Shared grounded-feet -> knee-cushion -> continuous-waist bone chain.
 * Feet (`y >= 384`) remain solidly planted on the pedestal while waist and upper body sway smoothly.
 */
export function applyWaistBoneTransform(
  rigX: number,
  rigY: number,
  kin: OtterKinematicsFrame,
): [number, number] {
  // Subtle pedestal root weight rock + vertical cushion
  let [x, y] = rotate2D(rigX, rigY, 159, 399, kin.rootRotateDeg);
  y += kin.rootY;

  // Elastic knee squash on lower leg segment (`y = 335..385`), keeping soles (`y >= 398`) planted
  const kneeBand = quintic(334, 370, rigY) * (1 - quintic(390, 405, rigY));
  if (kneeBand > 0.001) {
    x = 159 + (x - 159) * (1 + (kin.legsScaleX - 1) * kneeBand);
    y = 399 + (y - 399) * (1 + (kin.legsScaleY - 1) * kneeBand);
  }

  // Smooth continuous waist bend weight (`0` on planted feet `y >= 384`, `1` above waist `y <= 322`)
  const waistW = quintic(384, 322, rigY);
  if (waistW > 0.001) {
    const [wx, wy] = rotate2D(x, y, 159, 329.7, kin.waistRotateDeg * waistW);
    x = wx;
    y = wy + kin.waistY * waistW;
  }

  return [x, y];
}

/**
 * Continuous 2D/2.5D skin-weighted mesh deformer for unified seamless `otter-rig-body.png`:
 * - Grounded feet & trousers stay anchored flat on the pedestal (`y >= 384`)
 * - Smooth C2 raised right arm & paw bend without tearing coat shoulder or cuff
 * - Smooth C2 left arm & clipboard presentation sway without disconnecting chest
 * - Continuous C2 coat-skirt cloth drape (`0` step discontinuities)
 * - Symmetrical fur-only neck dome smoothly blended `0.00px` into head mesh without pulling lapels
 */
export function deformBodyNeckVertex(
  rigX: number,
  rigY: number,
  kin: OtterKinematicsFrame,
  lip: OtterLipSyncFrame,
): [number, number] {
  let x = rigX;
  let y = rigY;

  // 1. Volumetric ribcage breathing centered on chest (`148, 246`)
  const dxBreath = (x - 148) / 56;
  const dyBreath = (y - 246) / 50;
  const breathR2 = dxBreath * dxBreath + dyBreath * dyBreath;
  if (breathR2 < 1.2) {
    const bw = Math.exp(-breathR2 * 2.2);
    x = 148 + (x - 148) * (1 + (kin.bodyScaleX - 1) * bw);
    y = 246 + (y - 246) * (1 + (kin.bodyScaleY - 1) * bw);
  }

  // 2. Smooth C2 raised right arm & paw bone weights on unified mature-adult mesh (0 bleed on lapels/chest!)
  const wArmR =
    (1 - quintic(106, 128, rigX)) * quintic(214, 160, rigY) * quintic(90, 108, rigY);
  if (wArmR > 0.001) {
    const cuffProj = (68 - rigX) * 0.64 + (152 - rigY) * 0.77;
    const wPawR = quintic(-2, 10, cuffProj);
    if (wPawR > 0.001) {
      [x, y] = rotate2D(x, y, 68, 152, kin.pawRightRotateDeg * 0.55 * wPawR * wArmR);
    }
    [x, y] = rotate2D(x, y, 116, 146, kin.armRightRotateDeg * 0.45 * wArmR);
    x += kin.armRightX * 0.45 * wArmR;
    y += kin.armRightY * 0.55 * wArmR;
  }

  // 3. Smooth C2 left arm & genuine 3D clinical clipboard sway (fades cleanly below clipboard y=292..310)
  const wArmL =
    quintic(160, 184, rigX) * quintic(150, 178, rigY) * (1 - quintic(292, 310, rigY));
  if (wArmL > 0.001) {
    const wClip = quintic(196, 222, rigY);
    if (wClip > 0.001) {
      [x, y] = rotate2D(x, y, 202, 240, kin.clipboardWristDeg * 0.16 * wClip * wArmL);
    }
    [x, y] = rotate2D(x, y, 208, 146, kin.armLeftRotateDeg * 0.22 * wArmL);
    x += kin.armLeftX * 0.3 * wArmL;
    y += kin.armLeftY * 0.55 * wArmL;
  }

  // 4. Continuous smooth left lab-coat hem drape (isolated from clipboard on right, zero step jumps)
  if (rigY >= 240 && rigY <= 338 && rigX <= 134) {
    const coatLat = 1 - quintic(106, 134, rigX);
    const flapV = quintic(240, 318, rigY) * (1 - quintic(328, 338, rigY));
    x -= kin.waistRotateDeg * 0.14 * flapV * coatLat;
  }

  // 5. Apply grounded-legs + continuous waist chain
  const [tx, ty] = applyWaistBoneTransform(x, y, kin);

  // 6. Symmetrical fur-only adult neck blend (`0.00px` head lock at `y=116`, `0.00px` lapel bleed outside `126..210`)
  const neckVertW = quintic(158, 116, rigY);
  const collarColW = quintic(126, 140, rigX) * (1 - quintic(196, 210, rigX));
  const wNeck = neckVertW * collarColW;
  if (wNeck > 0.001) {
    const [hx, hy] = deformHeadMeshVertex(rigX, rigY, kin, lip, 0);
    return [tx + (hx - tx) * wNeck, ty + (hy - ty) * wNeck];
  }

  return [tx, ty];
}

/**
 * True Live2D 3D Spherical Ellipsoid Head & Face Mesh Deformer:
 * Maps 2D skull/eye/eyelid/muzzle/mouth vertices onto a curved 3D ellipsoid (`cx=171, cy=70`),
 * applies real 3D yaw & pitch rotation with perspective foreshortening, plus Pixar cheek-puff smile elasticity
 * and brow-ridge arch lift — aligning 0.00px seamlessly onto the sculpted adult neck below.
 */
export function deformHeadMeshVertex(
  rigX: number,
  rigY: number,
  kin: OtterKinematicsFrame,
  lip: OtterLipSyncFrame,
  layerDepthOffset = 0,
): [number, number] {
  const cx = 171;
  const cy = 70;
  const rx = 64;
  const ry = 52;

  // 1. Plush symmetrical Duchenne cheek puff & brow ridge local skin elasticity (before 3D projection)
  let lx = rigX;
  let ly = rigY;

  const dCheekL = ((lx - 132) / 22) ** 2 + ((ly - 84) / 17) ** 2;
  const dCheekR = ((lx - 210) / 22) ** 2 + ((ly - 84) / 17) ** 2;
  const smilePuff = kin.cheekSmileLift * 0.95 + lip.cheekLift * 0.72;
  if (dCheekL < 1.3) {
    const cw = Math.exp(-dCheekL * 2.5);
    lx -= smilePuff * 0.58 * cw;
    ly -= smilePuff * 0.85 * cw;
  }
  if (dCheekR < 1.3) {
    const cw = Math.exp(-dCheekR * 2.5);
    lx += smilePuff * 0.58 * cw;
    ly -= smilePuff * 0.85 * cw;
  }

  // Subtle symmetrical eyebrow arch skin lift (`y = 42..62`)
  if (ly >= 42 && ly <= 64) {
    const browW = quintic(42, 50, ly) * (1 - quintic(56, 64, ly));
    ly += kin.browLiftY * 0.72 * browW;
  }

  // 2. Spherical 3D dome height z(x, y) centered on sculpted nose/muzzle (`muzzle` gets highest z for organic 2.5D depth!)
  const nx = (lx - cx) / rx;
  const ny = (ly - cy) / ry;
  const r2 = Math.min(0.985, nx * nx + ny * ny);
  const muzzleBump = Math.exp(-(((lx - 170) / 26) ** 2 + ((ly - 81) / 18) ** 2) * 1.8) * 14;
  const z = 44 * Math.sqrt(Math.max(0, 1 - r2)) + muzzleBump + layerDepthOffset;

  // 3. Rotate (dx, dy, z) in real 3D space around head center (`yaw`, anatomical `pitch`) & project
  // Screen space is +X right, +Y down, +Z toward viewer: +pitch (+headRotateX) nods the face DOWN (+Y)!
  const dx = lx - cx;
  const dy = ly - cy;
  const yaw = kin.headRotateY * 0.65 * DEG2RAD;
  const pitch = kin.headRotateX * 0.52 * DEG2RAD;

  const cyY = Math.cos(yaw);
  const syY = Math.sin(yaw);
  const x1 = dx * cyY + z * syY;
  const z1 = -dx * syY + z * cyY;

  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const y2 = dy * cp + z1 * sp;
  const z2 = -dy * sp + z1 * cp;

  const focal = 480;
  const persp0 = focal / Math.max(180, focal - z);
  const persp = focal / Math.max(180, focal - z2);
  const relPersp = persp / persp0;
  let px = cx + x1 * relPersp;
  let py = cy + y2 * relPersp;

  // Pin the occipital neck-skull socket (`171, 116`) vertically against pitch drift so nodding/looking up
  // pivots smoothly right on top of the adult neck without ever stretching it!
  const neckDy = 116 - cy;
  const neckZ0 = 28.0;
  const neckZ1 = neckZ0 * cyY;
  const neckY2 = neckDy * cp + neckZ1 * sp;
  const neckZ2 = -neckDy * sp + neckZ1 * cp;
  const neckPersp0 = focal / Math.max(180, focal - neckZ0);
  const neckPersp = focal / Math.max(180, focal - neckZ2);
  const neckPinDy = cy + neckY2 * (neckPersp / neckPersp0) - 116;
  py -= neckPinDy * 0.92;

  // 4. Head tilt around neck joint (`171, 116`) + compact non-stretching vertical nod offset, then chain through waist/legs!
  [px, py] = rotate2D(px, py, 171, 116, kin.headRotateZ);
  py += clampRange(kin.headY, -0.55, 2.35);

  return applyWaistBoneTransform(px, py, kin);
}

/**
 * Continuous 2-bone skin-weighted mesh deformer for waving right arm (`Shoulder -> Cuff -> Paw`)
 * and clipboard left arm (`Shoulder -> Cuff -> Clipboard Hand`).
 */
export function deformArmMeshVertex(
  side: 'right' | 'left',
  rigX: number,
  rigY: number,
  kin: OtterKinematicsFrame,
): [number, number] {
  let x = rigX;
  let y = rigY;

  if (side === 'right') {
    // Forearm + paw wrist bend blended smoothly across diagonal sleeve cuff (`x ~ 46, y ~ 160`)
    // Dist > 0 outward toward fingers -> full wrist follow-through; Dist <= -8 inside sleeve -> 0 wrist bend
    const cuffProj = (46 - rigX) * 0.64 + (160 - rigY) * 0.77;
    const wristW = quintic(-8, 10, cuffProj);
    if (wristW > 0.001) {
      [x, y] = rotate2D(x, y, 46, 160, kin.pawRightRotateDeg * wristW);
    }
    // Rotate entire right arm cleanly from shoulder socket (`78, 188`) + elliptical wave arc
    [x, y] = rotate2D(x, y, 78, 188, kin.armRightRotateDeg);
    x += kin.armRightX;
    y += kin.armRightY;
  } else {
    // Left arm clipboard wrist blend across cuff (`y >= 246`)
    const wristW = quintic(244, 266, rigY);
    if (wristW > 0.001) {
      [x, y] = rotate2D(x, y, 212, 260, kin.clipboardWristDeg * wristW);
    }
    [x, y] = rotate2D(x, y, 206, 204, kin.armLeftRotateDeg);
    x += kin.armLeftX;
    y += kin.armLeftY;
  }

  return applyWaistBoneTransform(x, y, kin);
}

/**
 * Infinite-FPS GPU travelling S-wave flexible rudder tail vertex deformer.
 * Locks hip anchor (`x <= 200`) cleanly behind trousers (`s=0`), waves along a constant-thickness
 * normal-preserving multi-harmonic curve, and preserves arc-length without stretching fur.
 */
export function deformTailMeshVertex(
  rigX: number,
  rigY: number,
  kin: OtterKinematicsFrame,
): [number, number] {
  const s = clamp01((rigX - 200) / 115);
  const phase = kin.tailWavePhase * Math.PI * 2;
  const w1 = Math.sin(phase - 1.5 * s);
  const w2 = Math.sin(2 * phase - 2.35 * s);

  const dyWave = -17.5 * Math.pow(s, 1.55) * w1 - 3.6 * Math.pow(s, 1.2) * w2;
  const dw1 = -1.5 * Math.cos(phase - 1.5 * s);
  const dw2 = -2.35 * Math.cos(2 * phase - 2.35 * s);
  const d1 = s > 1e-4 ? 1.55 * Math.pow(s, 0.55) * w1 + Math.pow(s, 1.55) * dw1 : 0;
  const d2 = s > 1e-4 ? 1.2 * Math.pow(s, 0.2) * w2 + Math.pow(s, 1.2) * dw2 : 0;
  const slope = (-17.5 * d1 - 3.6 * d2) / 115;
  const theta = Math.atan(slope);

  // Neutral midline spine across `x=194..315`
  const spineMidY = 362.5 - 5.5 * Math.pow(s, 1.8);
  const dyRel = rigY - spineMidY;
  const dxFore = -3.2 * Math.pow(s, 1.7) * (w1 * w1);

  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);
  const defX = rigX + dxFore - dyRel * sinT;
  const defY = spineMidY + dyWave + dyRel * cosT + kin.waistY * 0.25 * (1 - s * 0.6);

  // Subtle grounded pedestal follow on root (`1 - s*0.7`) so tail stays attached to hip
  const [rx, ry] = rotate2D(defX, defY, 159, 360, kin.rootRotateDeg * 0.65);
  return [rx, ry + kin.rootY * 0.45];
}

// ==============================================================================
// WebGL2 Real-Time Deformed Mesh Renderer
// ==============================================================================

interface GridMesh {
  cols: number;
  rows: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  baseRig: Float32Array; // interleaved (rigX, rigY)
  uvs: Float32Array;     // interleaved (u, v)
  positions: Float32Array;
  posBuffer: WebGLBuffer;
  uvBuffer: WebGLBuffer;
  indexBuffer: WebGLBuffer;
  indexCount: number;
}

export interface OtterWebGLRenderer {
  isReady: () => boolean;
  resize: () => void;
  render: (
    kin: OtterKinematicsFrame,
    lip: OtterLipSyncFrame,
    mouthState: {
      speaking: boolean;
      visemeIdxA: number;
      visemeIdxB: number;
      crossfadeAlpha: number;
      timeSec: number;
    },
  ) => void;
  dispose: () => void;
}

const VERT_SRC = `#version 300 es
in vec2 aPos;
in vec2 aUv;
uniform vec2 uViewSize;
uniform vec2 uUvScale;
uniform vec2 uUvOffset;
out vec2 vUv;
out vec2 vRigPos;
void main() {
  vRigPos = aPos;
  vUv = aUv * uUvScale + uUvOffset;
  float ndcX = (aPos.x / uViewSize.x) * 2.0 - 1.0;
  float ndcY = 1.0 - (aPos.y / uViewSize.y) * 2.0;
  gl_Position = vec4(ndcX, ndcY, 0.0, 1.0);
}`;

const FRAG_MESH_SRC = `#version 300 es
precision highp float;
in vec2 vUv;
in vec2 vRigPos;
uniform sampler2D uTex;
uniform float uOpacity;
uniform vec4 uClipRect;     // x0, y0, x1, y1 in source UV space (0..1)
uniform vec4 uSheenParams;  // x = sheenX (rig space), y = sheenOpacity, z = sheenActive (>0.5), w = eyelidFeatherActive (>0.5)
out vec4 outColor;
void main() {
  if (vUv.x < uClipRect.x || vUv.x > uClipRect.z || vUv.y < uClipRect.y) {
    discard;
  }
  float lidEdgeAlpha = 1.0;
  if (uSheenParams.w > 0.5) {
    // Plush arched anatomical eyelid sweep (gentle ~2.6px feather instead of a harsh flat horizontal cut)
    float eyeSpan = (vUv.x - 0.51) * 2.2;
    float archOffset = 0.0055 * (1.0 - min(1.0, eyeSpan * eyeSpan));
    float cutBottom = uClipRect.w + archOffset;
    lidEdgeAlpha = smoothstep(cutBottom + 0.0075, cutBottom - 0.0055, vUv.y);
    if (lidEdgeAlpha <= 0.004) discard;
  } else if (vUv.y > uClipRect.w) {
    discard;
  }
  vec4 tex = texture(uTex, vUv);
  // Subtle dynamic 2.5D sheen highlight strictly across the genuine 3D clinical clipboard chart paper!
  if (uSheenParams.z > 0.5 && tex.a > 0.4) {
    float cx = (vRigPos.x - 196.0);
    float cy = (vRigPos.y - 232.0);
    float rotX = cx * 0.743 + cy * 0.669;
    float rotY = -cx * 0.669 + cy * 0.743;
    if (abs(rotX) < 19.0 && abs(rotY) < 28.0) {
      float dSheen = (rotX - uSheenParams.x) / 8.5;
      float band = exp(-(dSheen * dSheen));
      float shine = band * uSheenParams.y * tex.a;
      tex.rgb = min(vec3(tex.a), tex.rgb + vec3(0.88, 0.95, 1.0) * shine);
    }
  }
  outColor = tex * (uOpacity * lidEdgeAlpha);
}`;

const FRAG_EYES_SRC = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform float uOpacity;
uniform vec2 uGazeOffset;     // in normalized UV (rigX/318, rigY/420)
uniform vec4 uLeftEye;        // cx, cy, rx, ry (in rig coordinates)
uniform vec4 uRightEye;       // cx, cy, rx, ry (in rig coordinates)
uniform vec4 uEyeSinCos;      // cosL, sinL, cosR, sinR
out vec4 outColor;

vec2 eyeLocal(vec2 p, vec2 c, vec2 r, float cs, float sn) {
  vec2 d = p - c;
  return vec2(d.x * cs + d.y * sn, -d.x * sn + d.y * cs) / r;
}

void main() {
  vec2 pRig = vUv * vec2(318.0, 420.0);
  vec2 locL = eyeLocal(pRig, uLeftEye.xy, uLeftEye.zw, uEyeSinCos.x, uEyeSinCos.y);
  vec2 locR = eyeLocal(pRig, uRightEye.xy, uRightEye.zw, uEyeSinCos.z, uEyeSinCos.w);
  float dl = length(locL);
  float dr = length(locR);
  bool isLeft = dl < dr;
  float dMin = isLeft ? dl : dr;
  vec2 loc = isLeft ? locL : locR;
  vec2 eyeRadius = isLeft ? uLeftEye.zw : uRightEye.zw;

  // Behind-the-eyelids eyeball sphere: safely extends slightly behind opaque eyelid fur (dMin <= 1.24)
  // so real 3D lashes on headOpen frame the eyeball with ZERO protruding border and ZERO gap!
  float mask = smoothstep(1.26, 1.12, dMin);
  if (mask <= 0.004) discard;

  // Soft spherical eyeball roll-off + gentle 3D corneal dome curvature (prevents rigid flat sliding)
  vec2 gazeRig = uGazeOffset * vec2(318.0, 420.0);
  float gLen = length(gazeRig);
  vec2 gazeSoft = gazeRig / (1.0 + 0.075 * gLen);
  float domeCurve = 1.0 + 0.045 * min(1.0, dot(loc, loc));
  vec2 curvedOffset = (gazeSoft * domeCurve) / vec2(318.0, 420.0);
  vec4 irisTex = texture(uTex, vUv - curvedOffset);

  // Dynamic gaze-coupled upper eyelid AO shadow + subtle spherical scleral perimeter depth
  float lidFollow = clamp(gazeSoft.y / max(eyeRadius.y, 1.0), -0.35, 0.45);
  float topFrac = clamp((-loc.y + 0.18 + lidFollow * 0.42) / 1.18, 0.0, 1.0);
  float topAo = 1.0 - 0.30 * (topFrac * topFrac);
  float rimAo = 1.0 - 0.14 * min(1.0, dMin * dMin);
  float ao = topAo * rimAo;

  // Warm Pixar studio ivory sclera behind pure circular 3D iris (irisTex is premultiplied RGBA!)
  vec3 scleraRgb = vec3(0.948, 0.932, 0.916) * ao;
  vec3 irisRgb = irisTex.rgb * ao;
  vec3 eyeballRgb = irisRgb + scleraRgb * (1.0 - irisTex.a);

  // Gentle world-anchored studio corneal key sheen (moves only ~0.22x with corneal dome)
  vec2 glintShift = gazeSoft * 0.22;
  float glL = smoothstep(1.95, 0.42, length(pRig - (vec2(145.4, 65.2) + glintShift)));
  float glR = smoothstep(1.95, 0.42, length(pRig - (vec2(196.2, 65.2) + glintShift)));
  float sheen = max(glL, glR) * 0.18 * irisTex.a;

  // Subtle warm lower-iris amber bounce glow opposite the studio key light
  float warmMask = clamp((loc.y + 0.15) * (1.0 - min(1.0, dMin) * 0.55), 0.0, 1.0);
  vec3 warmBounce = vec3(0.11, 0.06, 0.025) * warmMask * irisTex.a;

  vec3 finalRgb = min(vec3(1.0), eyeballRgb + vec3(sheen) + warmBounce);
  outColor = vec4(finalRgb, 1.0) * (mask * uOpacity);
}`;

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string,
): WebGLShader | null {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, source);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

function linkProgram(
  gl: WebGL2RenderingContext,
  vsSrc: string,
  fsSrc: string,
): WebGLProgram | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }
  const prog = gl.createProgram();
  if (!prog) return null;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

function createGridMesh(
  gl: WebGL2RenderingContext,
  cols: number,
  rows: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  uvBox?: { u0: number; v0: number; u1: number; v1: number },
): GridMesh | null {
  const vxCount = (cols + 1) * (rows + 1);
  const baseRig = new Float32Array(vxCount * 2);
  const uvs = new Float32Array(vxCount * 2);
  const positions = new Float32Array(vxCount * 2);

  const u0 = uvBox?.u0 ?? x0 / OTTER_RIG_VIEWBOX_W;
  const v0 = uvBox?.v0 ?? y0 / OTTER_RIG_VIEWBOX_H;
  const u1 = uvBox?.u1 ?? x1 / OTTER_RIG_VIEWBOX_W;
  const v1 = uvBox?.v1 ?? y1 / OTTER_RIG_VIEWBOX_H;

  let k = 0;
  for (let r = 0; r <= rows; r += 1) {
    const ty = r / rows;
    const ry = y0 + (y1 - y0) * ty;
    const v = v0 + (v1 - v0) * ty;
    for (let c = 0; c <= cols; c += 1) {
      const tx = c / cols;
      const rx = x0 + (x1 - x0) * tx;
      const u = u0 + (u1 - u0) * tx;
      baseRig[k] = rx;
      baseRig[k + 1] = ry;
      positions[k] = rx;
      positions[k + 1] = ry;
      uvs[k] = u;
      uvs[k + 1] = v;
      k += 2;
    }
  }

  const indexCount = cols * rows * 6;
  const indices = new Uint16Array(indexCount);
  let p = 0;
  const stride = cols + 1;
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const i0 = r * stride + c;
      const i1 = i0 + 1;
      const i2 = i0 + stride;
      const i3 = i2 + 1;
      indices[p++] = i0;
      indices[p++] = i2;
      indices[p++] = i1;
      indices[p++] = i1;
      indices[p++] = i2;
      indices[p++] = i3;
    }
  }

  const posBuffer = gl.createBuffer();
  const uvBuffer = gl.createBuffer();
  const indexBuffer = gl.createBuffer();
  if (!posBuffer || !uvBuffer || !indexBuffer) return null;

  gl.bindBuffer(gl.ARRAY_BUFFER, posBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, positions, gl.DYNAMIC_DRAW);

  gl.bindBuffer(gl.ARRAY_BUFFER, uvBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, uvs, gl.STATIC_DRAW);

  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);

  return {
    cols,
    rows,
    x0,
    y0,
    x1,
    y1,
    baseRig,
    uvs,
    positions,
    posBuffer,
    uvBuffer,
    indexBuffer,
    indexCount,
  };
}

function updateAndDrawMesh(
  gl: WebGL2RenderingContext,
  prog: WebGLProgram,
  mesh: GridMesh,
  deformFn: (rx: number, ry: number) => [number, number],
  tex: WebGLTexture,
  options: {
    opacity?: number;
    uvScale?: [number, number];
    uvOffset?: [number, number];
    clipRect?: [number, number, number, number];
    sheenParams?: [number, number, number, number];
    gazeOffset?: [number, number];
    isEyesProgram?: boolean;
  } = {},
) {
  const n = mesh.baseRig.length;
  for (let i = 0; i < n; i += 2) {
    const [dx, dy] = deformFn(mesh.baseRig[i], mesh.baseRig[i + 1]);
    mesh.positions[i] = dx;
    mesh.positions[i + 1] = dy;
  }

  gl.useProgram(prog);
  const aPos = gl.getAttribLocation(prog, 'aPos');
  const aUv = gl.getAttribLocation(prog, 'aUv');

  gl.bindBuffer(gl.ARRAY_BUFFER, mesh.posBuffer);
  gl.bufferSubData(gl.ARRAY_BUFFER, 0, mesh.positions);
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  gl.bindBuffer(gl.ARRAY_BUFFER, mesh.uvBuffer);
  gl.enableVertexAttribArray(aUv);
  gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 0, 0);

  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.indexBuffer);

  gl.uniform2f(gl.getUniformLocation(prog, 'uViewSize'), OTTER_RIG_VIEWBOX_W, OTTER_RIG_VIEWBOX_H);
  const uvs = options.uvScale ?? [1, 1];
  const uvo = options.uvOffset ?? [0, 0];
  gl.uniform2f(gl.getUniformLocation(prog, 'uUvScale'), uvs[0], uvs[1]);
  gl.uniform2f(gl.getUniformLocation(prog, 'uUvOffset'), uvo[0], uvo[1]);
  gl.uniform1f(gl.getUniformLocation(prog, 'uOpacity'), options.opacity ?? 1);

  if (options.isEyesProgram) {
    const g = options.gazeOffset ?? [0, 0];
    gl.uniform2f(gl.getUniformLocation(prog, 'uGazeOffset'), g[0], g[1]);
    gl.uniform4f(
      gl.getUniformLocation(prog, 'uLeftEye'),
      OTTER_EYE_CLIP_LEFT.cx,
      OTTER_EYE_CLIP_LEFT.cy,
      OTTER_EYE_CLIP_LEFT.rx,
      OTTER_EYE_CLIP_LEFT.ry,
    );
    gl.uniform4f(
      gl.getUniformLocation(prog, 'uRightEye'),
      OTTER_EYE_CLIP_RIGHT.cx,
      OTTER_EYE_CLIP_RIGHT.cy,
      OTTER_EYE_CLIP_RIGHT.rx,
      OTTER_EYE_CLIP_RIGHT.ry,
    );
    const lRad = OTTER_EYE_CLIP_LEFT.rotDeg * DEG2RAD;
    const rRad = OTTER_EYE_CLIP_RIGHT.rotDeg * DEG2RAD;
    gl.uniform4f(
      gl.getUniformLocation(prog, 'uEyeSinCos'),
      Math.cos(lRad),
      Math.sin(lRad),
      Math.cos(rRad),
      Math.sin(rRad),
    );
  } else {
    const cr = options.clipRect ?? [0, 0, 1, 1];
    gl.uniform4f(gl.getUniformLocation(prog, 'uClipRect'), cr[0], cr[1], cr[2], cr[3]);
    const sh = options.sheenParams ?? [0, 0, 0, 0];
    gl.uniform4f(gl.getUniformLocation(prog, 'uSheenParams'), sh[0], sh[1], sh[2], sh[3]);
  }

  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.uniform1i(gl.getUniformLocation(prog, 'uTex'), 0);

  gl.drawElements(gl.TRIANGLES, mesh.indexCount, gl.UNSIGNED_SHORT, 0);
}

/**
 * Instantiates a hardware-accelerated WebGL2 continuous skinned Live2D renderer over a `<canvas>`.
 * Returns `null` if WebGL2 is unavailable (e.g., Node/SSR or legacy driver) so the DOM fallback renders seamlessly.
 */
export function createOtterLive2DWebGLRenderer(
  canvas: HTMLCanvasElement,
  callbacks: { onReady?: () => void; onContextLost?: () => void } = {},
): OtterWebGLRenderer | null {
  let gl: WebGL2RenderingContext | null = null;
  const primaryOpts: WebGLContextAttributes = {
    alpha: true,
    premultipliedAlpha: true,
    antialias: true,
    depth: false,
    stencil: false,
    powerPreference: 'high-performance',
  };
  try {
    gl =
      canvas.getContext('webgl2', primaryOpts) ??
      canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true });
  } catch {
    return null;
  }
  if (!gl) return null;

  const meshProg = linkProgram(gl, VERT_SRC, FRAG_MESH_SRC);
  const eyeProg = linkProgram(gl, VERT_SRC, FRAG_EYES_SRC);
  if (!meshProg || !eyeProg) return null;

  // Build dense unified adult body mesh (`[34..260, 92..418]`) + clean symmetrical articulated youthful-cute facial meshes
  const tailMesh = createGridMesh(gl, 22, 8, 202, 326, 306, 390);
  const bodyNeckMesh = createGridMesh(gl, 40, 54, 34, 92, 260, 418);
  const earLeftMesh = createGridMesh(gl, 6, 6, 102, 36, 138, 72);
  const earRightMesh = createGridMesh(gl, 6, 6, 204, 36, 240, 72);
  const headMesh = createGridMesh(gl, 22, 20, 102, 14, 240, 128);
  const eyesMesh = createGridMesh(gl, 12, 10, 124, 52, 218, 84);
  const blinkMesh = createGridMesh(gl, 12, 8, 116, 46, 226, 90);
  const winkMesh = createGridMesh(gl, 8, 8, 174, 48, 226, 88);
  const muzzleMesh = createGridMesh(gl, 12, 10, 128, 75, 214, 100);
  const mouthMesh = createGridMesh(
    gl,
    20,
    14,
    OTTER_RIG_VISEME_BOX.x,
    OTTER_RIG_VISEME_BOX.y,
    OTTER_RIG_VISEME_BOX.x + OTTER_RIG_VISEME_BOX.width,
    OTTER_RIG_VISEME_BOX.y + OTTER_RIG_VISEME_BOX.height,
    { u0: 0, v0: 0, u1: 1, v1: 1 },
  );
  const jawMesh = createGridMesh(gl, 10, 8, 128, 92, 214, 124);

  if (
    !tailMesh ||
    !bodyNeckMesh ||
    !earLeftMesh ||
    !earRightMesh ||
    !headMesh ||
    !eyesMesh ||
    !blinkMesh ||
    !winkMesh ||
    !muzzleMesh ||
    !mouthMesh ||
    !jawMesh
  ) {
    return null;
  }

  const assetList = {
    tail: OTTER_RIG_TAIL_SRC,
    body: OTTER_RIG_BODY_SRC,
    earLeft: OTTER_RIG_EAR_LEFT_SRC,
    earRight: OTTER_RIG_EAR_RIGHT_SRC,
    headOpen: OTTER_RIG_HEAD_EYES_OPEN_SRC,
    pupils: OTTER_RIG_EYE_PUPILS_SRC,
    blink: OTTER_RIG_HEAD_BLINK_SRC,
    wink: OTTER_RIG_WINK_RIGHT_SRC,
    muzzle: OTTER_RIG_MUZZLE_SRC,
    talkSheet: OTTER_RIG_TALK_SHEET_SRC,
    jaw: OTTER_RIG_JAW_SRC,
  } as const;

  type AssetKey = keyof typeof assetList;
  const textures: Partial<Record<AssetKey, WebGLTexture>> = {};
  const totalCount = Object.keys(assetList).length;
  let loadedCount = 0;
  let ready = false;
  let disposed = false;

  const resize = () => {
    if (!gl || disposed) return;
    // Always supersample at >= 2x so 1080p (1x DPR) kiosk displays stay razor-sharp on eyes & speaking mouth!
    const dpr = Math.max(
      2,
      Math.min(2.5, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1),
    );
    const rect = canvas.clientWidth > 0 && canvas.clientHeight > 0 ? null : canvas.getBoundingClientRect();
    const cssW = Math.max(120, Math.round(canvas.clientWidth || rect?.width || OTTER_RIG_VIEWBOX_W));
    const cssH = Math.max(160, Math.round(canvas.clientHeight || rect?.height || OTTER_RIG_VIEWBOX_H));
    // Match SVG `preserveAspectRatio="xMidYMax meet"` inside `aspect-[318/420]`
    const scale = Math.min(cssW / OTTER_RIG_VIEWBOX_W, cssH / OTTER_RIG_VIEWBOX_H);
    const targetW = Math.max(1, Math.round(cssW * dpr));
    const targetH = Math.max(1, Math.round(cssH * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const drawW = Math.round(OTTER_RIG_VIEWBOX_W * scale * dpr);
    const drawH = Math.round(OTTER_RIG_VIEWBOX_H * scale * dpr);
    const offsetX = Math.round((targetW - drawW) * 0.5);
    const offsetY = 0; // pinned bottom (`YMax`) in WebGL coordinates (`y=0` is canvas bottom!)
    gl.viewport(offsetX, offsetY, drawW, drawH);
  };

  for (const [key, src] of Object.entries(assetList) as [AssetKey, string][]) {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (!gl || disposed) return;
      const tex = gl.createTexture();
      if (!tex) return;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      textures[key] = tex;
      loadedCount += 1;
      if (loadedCount === totalCount) {
        ready = true;
        resize();
        callbacks.onReady?.();
      }
    };
    img.src = withRigVersion(src);
  }

  const handleContextLost = (e: Event) => {
    e.preventDefault();
    ready = false;
    callbacks.onContextLost?.();
  };
  canvas.addEventListener('webglcontextlost', handleContextLost);

  const render: OtterWebGLRenderer['render'] = (kin, lip, mouthState) => {
    if (!gl || !ready || disposed) return;
    resize();

    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    const t = textures;
    if (
      !t.tail ||
      !t.body ||
      !t.earLeft ||
      !t.earRight ||
      !t.headOpen ||
      !t.pupils ||
      !t.blink ||
      !t.wink ||
      !t.muzzle ||
      !t.talkSheet ||
      !t.jaw
    ) {
      return;
    }

    // 1. Flexible GPU S-wave Tail (z=0)
    updateAndDrawMesh(gl, meshProg, tailMesh, (rx, ry) => deformTailMeshVertex(rx, ry, kin), t.tail);

    // 2. SINGLE UNIFIED SKINNED BODY + ARMS + CLIPBOARD + LEGS + SEAMLESS NECK (ZERO SEAMS!)
    const sheenP = kin.clipboardSheenProgress;
    const sheenOp = sheenP > 0.01 && sheenP < 0.99 ? Math.sin(sheenP * Math.PI) * 0.45 : 0;
    const sheenOffsetX = -32 + sheenP * 64;
    updateAndDrawMesh(
      gl,
      meshProg,
      bodyNeckMesh,
      (rx, ry) => deformBodyNeckVertex(rx, ry, kin, lip),
      t.body,
      { sheenParams: [sheenOffsetX, sheenOp, sheenOp > 0.005 ? 1 : 0, 0] },
    );

    // 5. Symmetrical Counter-Parallax Perspective Articulated Ears behind 3D Skull
    const defEarL = (rx: number, ry: number): [number, number] => {
      const [erx, ery] = rotate2D(rx, ry, 117, 51, kin.earLeftDeg);
      const sx = 117 + (erx - 117) * kin.earLeftScale;
      const sy = 51 + (ery - 51) * kin.earLeftScale;
      return deformHeadMeshVertex(sx, sy, kin, lip, -20);
    };
    const defEarR = (rx: number, ry: number): [number, number] => {
      const [erx, ery] = rotate2D(rx, ry, 224, 51, kin.earRightDeg);
      const sx = 224 + (erx - 224) * kin.earRightScale;
      const sy = 51 + (ery - 51) * kin.earRightScale;
      return deformHeadMeshVertex(sx, sy, kin, lip, -20);
    };
    updateAndDrawMesh(gl, meshProg, earLeftMesh, defEarL, t.earLeft);
    updateAndDrawMesh(gl, meshProg, earRightMesh, defEarR, t.earRight);

    // 6. True Behind-the-Eyelids 3D Spherical Eyeballs (Shaded Sclera + Moving Pure Irises)
    // Drawn BEFORE headOpen so real 3D lashes & furry eyelids physically frame the eyeballs with ZERO protruding border!
    const defHeadBase = (rx: number, ry: number) => deformHeadMeshVertex(rx, ry, kin, lip, 0);
    updateAndDrawMesh(gl, eyeProg, eyesMesh, defHeadBase, t.pupils, {
      isEyesProgram: true,
      gazeOffset: [
        (kin.eyeGazeX * 0.74) / OTTER_RIG_VIEWBOX_W,
        (kin.eyeGazeY * 0.70) / OTTER_RIG_VIEWBOX_H,
      ],
    });

    // 7. 3D Ellipsoid Deformed Head Base (Intact Real 3D Eyelashes Framing Pixel-Exact Eye Apertures!)
    updateAndDrawMesh(gl, meshProg, headMesh, defHeadBase, t.headOpen);

    // 8. Plush Curved Sliding Upper Eyelid Curtains (100% Opaque Close & Wink locked to skull surface!)
    if (kin.blinkOpacity > 0.015) {
      const sweep = quintic(0.02, 0.96, kin.blinkOpacity);
      const cutY = (46 + sweep * 44) / OTTER_RIG_VIEWBOX_H;
      updateAndDrawMesh(gl, meshProg, blinkMesh, defHeadBase, t.blink, {
        opacity: quintic(0, 0.08, kin.blinkOpacity),
        clipRect: [0, 0, 1, cutY],
        sheenParams: [0, 0, 0, 1],
      });
    }
    if (kin.winkRightOpacity > 0.015) {
      const sweep = quintic(0.02, 0.96, kin.winkRightOpacity);
      const cutY = (48 + sweep * 40) / OTTER_RIG_VIEWBOX_H;
      updateAndDrawMesh(gl, meshProg, winkMesh, defHeadBase, t.wink, {
        opacity: quintic(0, 0.08, kin.winkRightOpacity),
        clipRect: [0, 0, 1, cutY],
        sheenParams: [0, 0, 0, 1],
      });
    }

    // 9. Protruding 3D Muzzle + Zero-Bleed Razor-Sharp 16-Viseme Mouth + Jaw Mapped Onto Same Ellipsoid
    const defMuzzle = (rx: number, ry: number) => deformHeadMeshVertex(rx, ry, kin, lip, 4);
    updateAndDrawMesh(gl, meshProg, muzzleMesh, defMuzzle, t.muzzle);

    const speakingVis = mouthState.speaking && lip.mouthOpacity > 0.02;
    if (speakingVis) {
      const cellW = 1 / OTTER_RIG_VISEME_COUNT;
      const sx = 1 + (lip.mouthWidth - 1) * 0.024;
      const sy = 0.992 + Math.max(0, lip.jawOpen) * 0.018;
      const defMouth = (rx: number, ry: number) => {
        const fx = 170.0 + (rx - 170.0) * sx;
        const fy = 95.0 + (ry - 95.0) * sy;
        return defMuzzle(fx, fy);
      };
      const baseOp = quintic(0.02, 0.1, lip.mouthOpacity);
      const blendA = quintic(0.0, 1.0, clamp01(mouthState.crossfadeAlpha));
      const sameViseme = mouthState.visemeIdxA === mouthState.visemeIdxB || blendA >= 0.99;

      if (sameViseme) {
        // Single crisp pass at full opacity — zero double-exposure blur!
        updateAndDrawMesh(gl, meshProg, mouthMesh, defMouth, t.talkSheet, {
          opacity: baseOp,
          uvScale: [cellW, 1],
          uvOffset: [mouthState.visemeIdxA * cellW, 0],
        });
      } else {
        // Solid base coverage for outgoing viseme B (prevents premultiplied background bleed!),
        // then crisp rapid overlay of incoming viseme A over 22ms!
        updateAndDrawMesh(gl, meshProg, mouthMesh, defMouth, t.talkSheet, {
          opacity: baseOp,
          uvScale: [cellW, 1],
          uvOffset: [mouthState.visemeIdxB * cellW, 0],
        });
        if (blendA > 0.02) {
          updateAndDrawMesh(gl, meshProg, mouthMesh, defMouth, t.talkSheet, {
            opacity: baseOp * blendA,
            uvScale: [cellW, 1],
            uvOffset: [mouthState.visemeIdxA * cellW, 0],
          });
        }
      }
    }

    const jawOp = mouthState.speaking ? 1 - quintic(0.02, 0.1, lip.mouthOpacity) : 1;
    if (jawOp > 0.02) {
      updateAndDrawMesh(gl, meshProg, jawMesh, defMuzzle, t.jaw, { opacity: jawOp });
    }
  };

  const dispose = () => {
    disposed = true;
    ready = false;
    canvas.removeEventListener('webglcontextlost', handleContextLost);
    if (!gl) return;
    for (const tex of Object.values(textures)) {
      if (tex) gl.deleteTexture(tex);
    }
    for (const m of [
      tailMesh,
      bodyNeckMesh,
      earLeftMesh,
      earRightMesh,
      headMesh,
      eyesMesh,
      blinkMesh,
      winkMesh,
      muzzleMesh,
      mouthMesh,
      jawMesh,
    ]) {
      gl.deleteBuffer(m.posBuffer);
      gl.deleteBuffer(m.uvBuffer);
      gl.deleteBuffer(m.indexBuffer);
    }
    gl.deleteProgram(meshProg);
    gl.deleteProgram(eyeProg);
  };

  return {
    isReady: () => ready && !disposed,
    resize,
    render,
    dispose,
  };
}
