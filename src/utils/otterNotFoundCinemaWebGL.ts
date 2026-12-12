import {
  OTTER_NOT_FOUND_CONFUSED_SRC,
  OTTER_NOT_FOUND_CROSS_X_SRC,
  OTTER_NOT_FOUND_EMPTY_CHART_SRC,
  OTTER_NOT_FOUND_PEEK_SRC,
  OTTER_NOT_FOUND_SEARCH_SRC,
  OTTER_NOT_FOUND_SURPRISED_SRC,
  OTTER_NOT_FOUND_WAVE_NO_SRC,
  withRigVersion,
  type OtterKinematicsFrame,
  type OtterNotFoundPoseKey,
} from '../components/DoctorOtterLiveRig';

export const OTTER_CINEMA_VIEWBOX_W = 318;
export const OTTER_CINEMA_VIEWBOX_H = 420;

const DEG2RAD = Math.PI / 180;

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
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

export interface OtterNotFoundCinemaKinematics extends OtterKinematicsFrame {
  squashX?: number;
  squashY?: number;
}

/**
 * Continuous 2.5D/3D skin-weighted vertex deformer shared across the 7 HD Account-Not-Found
 * Doctor Otter acting poses (`318x420` rig coordinate space):
 * - Independent 3D spherical head yaw/pitch/roll & ear droop decoupled cleanly from torso/arms
 * - Pose-aware independent articulation for magnifying glass, head-scratch, crossed-arms pulse,
 *   waving palm, red-X clipboard tilt, and shrugging hand
 * - Continuous S-wave tail wagging anchored cleanly behind hip
 * - Volume-preserving Pixar squash-and-stretch with feet firmly grounded on the stage floor
 */
export function deformNotFoundCinemaVertex(
  rigX: number,
  rigY: number,
  kin: OtterNotFoundCinemaKinematics,
  poseKey: OtterNotFoundPoseKey,
): [number, number] {
  let x = rigX;
  let y = rigY;

  // 1. Continuous muscular otter tail S-wave (anchored at hip x=204, y=312..398)
  if (rigX >= 200 && rigY >= 306 && rigY <= 410) {
    const s = clamp01((rigX - 204) / 106);
    const tailV = quintic(306, 336, rigY) * (1 - quintic(390, 412, rigY));
    const wTail = s * tailV;
    if (wTail > 0.001) {
      const phase = kin.tailWavePhase * Math.PI * 2;
      const w1 = Math.sin(phase - 1.45 * s);
      const w2 = Math.sin(2 * phase - 2.2 * s);
      y += (-12.5 * w1 - 2.8 * w2) * wTail;
      x -= 2.2 * w1 * w1 * wTail;
    }
  }

  // 2. Pose-specific independent limb & prop skinning (prior to head/torso split)
  if (poseKey === 'search') {
    const wMag =
      (1 - quintic(86, 118, rigX)) *
      quintic(92, 124, rigY) *
      (1 - quintic(218, 246, rigY));
    if (wMag > 0.001) {
      [x, y] = rotate2D(x, y, 98, 200, kin.armRightRotateDeg * 0.38 * wMag);
      x += kin.armRightX * 0.5 * wMag;
      y += kin.armRightY * 0.5 * wMag;
    }
  } else if (poseKey === 'confused') {
    const wScratch =
      (1 - quintic(92, 124, rigX)) *
      quintic(42, 70, rigY) *
      (1 - quintic(186, 216, rigY));
    if (wScratch > 0.001) {
      [x, y] = rotate2D(x, y, 102, 178, kin.pawRightRotateDeg * 0.28 * wScratch);
    }
  } else if (poseKey === 'cross-x') {
    const wCross =
      quintic(88, 118, rigX) *
      (1 - quintic(202, 232, rigX)) *
      quintic(174, 198, rigY) *
      (1 - quintic(254, 280, rigY));
    if (wCross > 0.001) {
      const pulse = 1 + Math.sin(kin.tailWavePhase * Math.PI * 2) * 0.018 * wCross;
      x = 158 + (x - 158) * pulse;
      y = 224 + (y - 224) * pulse - Math.abs(kin.armRightX) * 0.85 * wCross;
    }
  } else if (poseKey === 'wave-no') {
    const wArm =
      (1 - quintic(94, 126, rigX)) *
      quintic(106, 134, rigY) *
      (1 - quintic(228, 256, rigY));
    if (wArm > 0.001) {
      const wWrist = 1 - quintic(62, 86, rigX);
      if (wWrist > 0.001) {
        [x, y] = rotate2D(x, y, 74, 194, kin.pawRightRotateDeg * 0.35 * wWrist * wArm);
      }
      [x, y] = rotate2D(x, y, 102, 206, kin.armRightRotateDeg * 0.55 * wArm);
    }
  } else if (poseKey === 'empty-chart') {
    const wShrug =
      (1 - quintic(90, 120, rigX)) *
      quintic(132, 160, rigY) *
      (1 - quintic(220, 248, rigY));
    if (wShrug > 0.001) {
      [x, y] = rotate2D(x, y, 104, 206, kin.pawRightRotateDeg * 0.25 * wShrug);
      y += kin.armRightY * 0.65 * wShrug;
    }
  } else if (poseKey === 'peek') {
    const wPeekPaws =
      (1 - quintic(110, 138, rigX) + quintic(182, 210, rigX)) *
      quintic(150, 174, rigY) *
      (1 - quintic(218, 246, rigY));
    if (wPeekPaws > 0.001) {
      y += kin.armRightY * 0.55 * Math.min(1, wPeekPaws);
    }
  }

  // Right-side medical clipboard subtle presentation tilt across search/wave-no/empty-chart
  if (poseKey === 'search' || poseKey === 'wave-no' || poseKey === 'empty-chart') {
    const wClip =
      quintic(178, 204, rigX) *
      quintic(178, 206, rigY) *
      (1 - quintic(328, 354, rigY));
    if (wClip > 0.001) {
      [x, y] = rotate2D(x, y, 214, 260, kin.clipboardWristDeg * 0.28 * wClip);
      x += kin.armLeftX * 0.45 * wClip;
      y += kin.armLeftY * 0.45 * wClip;
    }
  }

  // 3. Volumetric ribcage breathing centered on chest (158, 250)
  const dxB = (x - 158) / 58;
  const dyB = (y - 250) / 54;
  const r2B = dxB * dxB + dyB * dyB;
  if (r2B < 1.25) {
    const bw = Math.exp(-r2B * 2.1);
    x = 158 + (x - 158) * (1 + (kin.bodyScaleX - 1) * bw);
    y = 250 + (y - 250) * (1 + (kin.bodyScaleY - 1) * bw);
  }

  // 4. Independent 3D spherical head turn, tilt & ear articulation blended cleanly across neck
  const wHead = 1 - quintic(168, 206, rigY);
  if (wHead > 0.001) {
    let hx = x;
    let hy = y;

    // Ear wiggle / apologetic ear droop on upper skull corners
    if (rigY < 92) {
      const wEarL = (1 - quintic(106, 128, rigX)) * (1 - quintic(66, 92, rigY));
      const wEarR = quintic(190, 212, rigX) * (1 - quintic(66, 92, rigY));
      if (wEarL > 0.001) {
        [hx, hy] = rotate2D(hx, hy, 108, 62, kin.earLeftDeg * 0.55 * wEarL);
      }
      if (wEarR > 0.001) {
        [hx, hy] = rotate2D(hx, hy, 210, 62, -kin.earRightDeg * 0.55 * wEarR);
      }
    }

    const cx = 159;
    const cy = 108;
    const rx = 102;
    const ry = 84;
    const nx = (hx - cx) / rx;
    const ny = (hy - cy) / ry;
    const r2 = Math.min(0.985, nx * nx + ny * ny);
    const muzD2 = ((hx - 159) / 34) * ((hx - 159) / 34) + ((hy - 124) / 24) * ((hy - 124) / 24);
    const muzBump = Math.exp(-muzD2 * 1.8) * 14;
    const z = 48 * Math.sqrt(Math.max(0, 1 - r2)) + muzBump;

    const dx = hx - cx;
    const dy = hy - cy;
    const yaw = kin.headRotateY * 0.65 * DEG2RAD;
    const pitch = kin.headRotateX * 0.55 * DEG2RAD;

    const cyY = Math.cos(yaw);
    const syY = Math.sin(yaw);
    const x1 = dx * cyY + z * syY;
    const z1 = -dx * syY + z * cyY;

    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    const y2 = dy * cp - z1 * sp;
    const z2 = dy * sp + z1 * cp;

    const focal = 480;
    const persp0 = focal / Math.max(180, focal - z);
    const persp = focal / Math.max(180, focal - z2);
    const relP = persp / persp0;
    let px = cx + x1 * relP;
    let py = cy + y2 * relP;

    [px, py] = rotate2D(px, py, 159, 174, kin.headRotateZ);
    py += kin.headY;

    x += (px - x) * wHead;
    y += (py - y) * wHead;
  }

  // 5. Continuous waist bend, grounded floor rock, and Pixar squash-and-stretch
  const waistW = quintic(382, 316, rigY);
  if (waistW > 0.001) {
    [x, y] = rotate2D(x, y, 159, 326, kin.waistRotateDeg * waistW);
    y += kin.waistY * waistW;
  }

  [x, y] = rotate2D(x, y, 159, 404, kin.rootRotateDeg);
  y += kin.rootY;

  const footMask = quintic(408, 362, rigY);
  const sqX = kin.squashX ?? 1;
  const sqY = kin.squashY ?? 1;
  if (footMask > 0.001 && (Math.abs(sqX - 1) > 1e-4 || Math.abs(sqY - 1) > 1e-4)) {
    x = 159 + (x - 159) * (1 + (sqX - 1) * footMask);
    y = 406 + (y - 406) * (1 + (sqY - 1) * footMask);
  }

  return [x, y];
}

export interface OtterNotFoundCinemaRenderer {
  isReady: () => boolean;
  resize: () => void;
  render: (
    kin: OtterNotFoundCinemaKinematics,
    primaryPose: OtterNotFoundPoseKey,
    secondaryPose: OtterNotFoundPoseKey | null,
    primaryWeight: number,
    secondaryWeight: number,
    clipboardSheenProgress: number,
    blinkOpacity: number,
  ) => void;
  dispose: () => void;
}

const VERT_SRC = `#version 300 es
in vec2 aPos;
in vec2 aUv;
uniform vec2 uViewSize;
out vec2 vUv;
out vec2 vRigPos;
void main() {
  vRigPos = aPos;
  vUv = aUv;
  float ndcX = (aPos.x / uViewSize.x) * 2.0 - 1.0;
  float ndcY = 1.0 - (aPos.y / uViewSize.y) * 2.0;
  gl_Position = vec4(ndcX, ndcY, 0.0, 1.0);
}`;

const FRAG_SRC = `#version 300 es
precision highp float;
in vec2 vUv;
in vec2 vRigPos;
uniform sampler2D uTex;
uniform float uOpacity;
uniform float uBlinkOpacity;
uniform vec3 uSheenParams; // x = sheenOffset, y = sheenOpacity, z = active (>0.5)
out vec4 outColor;

void main() {
  vec4 tex = texture(uTex, vUv);
  if (tex.a <= 0.004) {
    discard;
  }

  // Subtle curved fur-matched eyelid blink across upper eye sockets when blinking
  if (uBlinkOpacity > 0.02) {
    vec2 pL = (vUv * vec2(318.0, 420.0) - vec2(124.0, 99.0)) / vec2(16.0, 12.0);
    vec2 pR = (vUv * vec2(318.0, 420.0) - vec2(194.0, 99.0)) / vec2(16.0, 12.0);
    float dL = dot(pL, pL);
    float dR = dot(pR, pR);
    float inEye = max(smoothstep(1.05, 0.65, dL), smoothstep(1.05, 0.65, dR));
    if (inEye > 0.01) {
      float lidL = pL.y - (-0.8 + uBlinkOpacity * 1.55);
      float lidR = pR.y - (-0.8 + uBlinkOpacity * 1.55);
      float cover = max(
        smoothstep(0.25, -0.35, lidL) * smoothstep(1.05, 0.65, dL),
        smoothstep(0.25, -0.35, lidR) * smoothstep(1.05, 0.65, dR)
      );
      vec3 furLid = vec3(0.62, 0.43, 0.28) * tex.a;
      tex.rgb = mix(tex.rgb, furLid, clamp(cover * uBlinkOpacity, 0.0, 0.92));
    }
  }

  // Diagonal shimmer across medical clipboard paper while checking record
  if (uSheenParams.z > 0.5 && vRigPos.x > 176.0 && vRigPos.y > 196.0 && vRigPos.y < 340.0) {
    float cx = vRigPos.x - 220.0;
    float cy = vRigPos.y - 266.0;
    float diag = cx * 0.92 + cy * 0.38;
    float d = (diag - uSheenParams.x) / 14.0;
    float band = exp(-(d * d));
    float shine = band * uSheenParams.y * tex.a;
    tex.rgb = min(vec3(tex.a), tex.rgb + vec3(0.86, 0.96, 1.0) * shine);
  }

  outColor = tex * uOpacity;
}`;

interface CinemaGridMesh {
  baseRig: Float32Array;
  uvs: Float32Array;
  positions: Float32Array;
  posBuffer: WebGLBuffer;
  uvBuffer: WebGLBuffer;
  indexBuffer: WebGLBuffer;
  indexCount: number;
}

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  src: string,
): WebGLShader | null {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

function createFullGridMesh(
  gl: WebGL2RenderingContext,
  cols: number,
  rows: number,
): CinemaGridMesh | null {
  const vxCount = (cols + 1) * (rows + 1);
  const baseRig = new Float32Array(vxCount * 2);
  const uvs = new Float32Array(vxCount * 2);
  const positions = new Float32Array(vxCount * 2);

  let k = 0;
  for (let r = 0; r <= rows; r += 1) {
    const v = r / rows;
    const ry = v * OTTER_CINEMA_VIEWBOX_H;
    for (let c = 0; c <= cols; c += 1) {
      const u = c / cols;
      const rx = u * OTTER_CINEMA_VIEWBOX_W;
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
  const stride = cols + 1;
  let p = 0;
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
    baseRig,
    uvs,
    positions,
    posBuffer,
    uvBuffer,
    indexBuffer,
    indexCount,
  };
}

/**
 * Instantiates a 60 FPS WebGL2 continuous skinned cinema renderer driving all 7 HD Doctor Otter
 * acting poses for the Account Not Found screen. Returns `null` if WebGL2 is unavailable.
 */
export function createOtterNotFoundCinemaWebGLRenderer(
  canvas: HTMLCanvasElement,
  callbacks: { onReady?: () => void; onContextLost?: () => void } = {},
): OtterNotFoundCinemaRenderer | null {
  let gl: WebGL2RenderingContext | null = null;
  try {
    gl =
      canvas.getContext('webgl2', {
        alpha: true,
        premultipliedAlpha: true,
        antialias: true,
        depth: false,
        stencil: false,
        powerPreference: 'high-performance',
      }) ?? canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true });
  } catch {
    return null;
  }
  if (!gl) return null;

  const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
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

  const mesh = createFullGridMesh(gl, 28, 38);
  if (!mesh) return null;

  const poseAssetMap: Record<OtterNotFoundPoseKey, string> = {
    peek: OTTER_NOT_FOUND_PEEK_SRC,
    search: OTTER_NOT_FOUND_SEARCH_SRC,
    confused: OTTER_NOT_FOUND_CONFUSED_SRC,
    surprised: OTTER_NOT_FOUND_SURPRISED_SRC,
    'cross-x': OTTER_NOT_FOUND_CROSS_X_SRC,
    'wave-no': OTTER_NOT_FOUND_WAVE_NO_SRC,
    'empty-chart': OTTER_NOT_FOUND_EMPTY_CHART_SRC,
  };
  const textures: Partial<Record<OtterNotFoundPoseKey, WebGLTexture>> = {};
  const entries = Object.entries(poseAssetMap) as [OtterNotFoundPoseKey, string][];
  let loadedCount = 0;
  let ready = false;
  let disposed = false;

  const resize = () => {
    if (!gl || disposed) return;
    const dpr = Math.min(2.5, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
    const rect =
      canvas.clientWidth > 0 && canvas.clientHeight > 0 ? null : canvas.getBoundingClientRect();
    const cssW = Math.max(120, Math.round(canvas.clientWidth || rect?.width || OTTER_CINEMA_VIEWBOX_W));
    const cssH = Math.max(160, Math.round(canvas.clientHeight || rect?.height || OTTER_CINEMA_VIEWBOX_H));
    const scale = Math.min(cssW / OTTER_CINEMA_VIEWBOX_W, cssH / OTTER_CINEMA_VIEWBOX_H);
    const targetW = Math.max(1, Math.round(cssW * dpr));
    const targetH = Math.max(1, Math.round(cssH * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const drawW = Math.round(OTTER_CINEMA_VIEWBOX_W * scale * dpr);
    const drawH = Math.round(OTTER_CINEMA_VIEWBOX_H * scale * dpr);
    const offsetX = Math.round((targetW - drawW) * 0.5);
    gl.viewport(offsetX, 0, drawW, drawH);
  };

  for (const [key, src] of entries) {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (!gl || disposed) return;
      const tex = gl.createTexture();
      if (!tex) return;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      textures[key] = tex;
      loadedCount += 1;
      if (loadedCount === entries.length) {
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

  const aPos = gl.getAttribLocation(prog, 'aPos');
  const aUv = gl.getAttribLocation(prog, 'aUv');
  const uViewSize = gl.getUniformLocation(prog, 'uViewSize');
  const uOpacity = gl.getUniformLocation(prog, 'uOpacity');
  const uBlinkOpacity = gl.getUniformLocation(prog, 'uBlinkOpacity');
  const uSheenParams = gl.getUniformLocation(prog, 'uSheenParams');
  const uTex = gl.getUniformLocation(prog, 'uTex');

  const drawPoseLayer = (
    poseKey: OtterNotFoundPoseKey,
    opacity: number,
    kin: OtterNotFoundCinemaKinematics,
    sheenProg: number,
    blinkOp: number,
  ) => {
    if (!gl) return;
    const tex = textures[poseKey];
    if (!tex || opacity <= 0.008) return;

    const n = mesh.baseRig.length;
    for (let i = 0; i < n; i += 2) {
      const [dx, dy] = deformNotFoundCinemaVertex(
        mesh.baseRig[i],
        mesh.baseRig[i + 1],
        kin,
        poseKey,
      );
      mesh.positions[i] = dx;
      mesh.positions[i + 1] = dy;
    }

    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.posBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, mesh.positions);
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.uvBuffer);
    gl.enableVertexAttribArray(aUv);
    gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.indexBuffer);

    gl.uniform2f(uViewSize, OTTER_CINEMA_VIEWBOX_W, OTTER_CINEMA_VIEWBOX_H);
    gl.uniform1f(uOpacity, opacity);
    gl.uniform1f(uBlinkOpacity, blinkOp);
    const sOp = sheenProg > 0.02 && sheenProg < 0.98 ? Math.sin(sheenProg * Math.PI) * 0.55 : 0;
    gl.uniform3f(uSheenParams, -42 + sheenProg * 84, sOp, sOp > 0.005 ? 1 : 0);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(uTex, 0);

    gl.drawElements(gl.TRIANGLES, mesh.indexCount, gl.UNSIGNED_SHORT, 0);
  };

  const render: OtterNotFoundCinemaRenderer['render'] = (
    kin,
    primaryPose,
    secondaryPose,
    primaryWeight,
    secondaryWeight,
    clipboardSheenProgress,
    blinkOpacity,
  ) => {
    if (!gl || !ready || disposed) return;
    resize();

    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    if (secondaryPose && secondaryPose !== primaryPose && secondaryWeight > 0.015) {
      drawPoseLayer(secondaryPose, secondaryWeight, kin, clipboardSheenProgress, blinkOpacity);
    }
    drawPoseLayer(primaryPose, primaryWeight, kin, clipboardSheenProgress, blinkOpacity);
  };

  const dispose = () => {
    disposed = true;
    ready = false;
    canvas.removeEventListener('webglcontextlost', handleContextLost);
    if (!gl) return;
    for (const tex of Object.values(textures)) {
      if (tex) gl.deleteTexture(tex);
    }
    gl.deleteBuffer(mesh.posBuffer);
    gl.deleteBuffer(mesh.uvBuffer);
    gl.deleteBuffer(mesh.indexBuffer);
    gl.deleteProgram(prog);
  };

  return {
    isReady: () => ready && !disposed,
    resize,
    render,
    dispose,
  };
}

