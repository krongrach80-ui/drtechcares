import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  COACH_3D_RIG_ASSETS,
  COACH_FLUID_STAGE_H,
  COACH_FLUID_STAGE_W,
  COACH_FLUID_TARGET_FPS,
  SRC_ARM_FRONT_REST_R,
  SRC_ARM_SIDE_REST,
  buildFluidPoseRenderPlan,
  deformFluidArmVertex,
  deformFluidBodyVertex,
  deformFluidLegVertex,
  type FluidCoachMotionKind,
} from '../utils/rehabCoach3DWebGL';
import {
  AnimatedRehabCoachModel,
  getLiveSharedCoachElapsedSec,
  resetSharedCoachClockEpoch,
} from '../components/AnimatedRehabCoachModel';
import type { ExercisePrescriptionOption } from '../hooks/useKioskSocket';

const WHOLE_BODY_KINDS: FluidCoachMotionKind[] = [
  'shoulder_flexion',
  'shoulder_abduction',
  'shoulder_rotation',
  'cross_body_reach',
  'scap_protract',
  'elbow_flexion',
  'hand_to_head',
  'clasped_arm_raise',
  'clasped_forward_push',
  'neck_tilt',
  'neck_turn',
  'shoulder_shrug_roll',
  'sit_to_stand',
  'knee_lift',
  'hip_abduction',
  'heel_toe_raise',
  'knee_extension',
  'trunk_reach',
];

const EMOJI_RE = /[\p{Extended_Pictographic}\u{FE0F}\u{2600}-\u{27BF}\u{23E9}-\u{23FA}]/u;

describe('60-120 FPS GPU WebGL Fluid Rehab Coach Engine', () => {
  it('ships all 16 Pixar 3D rig WebP textures on disk and stays free of emojis, preserve-3d, and -pow(', () => {
    expect(COACH_FLUID_STAGE_W).toBe(520);
    expect(COACH_FLUID_STAGE_H).toBe(620);
    expect(COACH_FLUID_TARGET_FPS).toBe(120);

    for (const [key, assetUrl] of Object.entries(COACH_3D_RIG_ASSETS)) {
      const cleanRel = assetUrl.split('?')[0].replace(/^\/+/, '');
      const fullPath = path.resolve(process.cwd(), 'public', cleanRel);
      expect(fs.existsSync(fullPath), `Missing rig texture ${key}: ${cleanRel}`).toBe(true);
      expect(fs.statSync(fullPath).size, `Empty rig texture ${key}`).toBeGreaterThan(1500);
    }

    const webglSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/utils/rehabCoach3DWebGL.ts'),
      'utf8',
    );
    expect(EMOJI_RE.test(webglSrc)).toBe(false);
    expect(webglSrc).not.toContain('preserve-3d');
    expect(webglSrc).not.toContain('-pow(');
    expect(webglSrc).not.toMatch(/\.shadowBlur\s*=\s*[1-9]/);
  });

  it('produces smooth continuous intermediate kinematics across all 18 whole-body exercise kinds and sides', () => {
    for (const kind of WHOLE_BODY_KINDS) {
      for (const side of ['LEFT', 'RIGHT', 'BOTH'] as const) {
        const p0 = buildFluidPoseRenderPlan(kind, side, 'auto', 0, 0);
        const pMid = buildFluidPoseRenderPlan(kind, side, 'auto', 0.5, 1.0);
        const p1 = buildFluidPoseRenderPlan(kind, side, 'auto', 1, 2.0);

        expect(COACH_3D_RIG_ASSETS[p0.bodyTex]).toBeTruthy();
        expect(COACH_3D_RIG_ASSETS[pMid.bodyTex]).toBeTruthy();
        expect(COACH_3D_RIG_ASSETS[p1.bodyTex]).toBeTruthy();

        if (p0.arms.length > 0) {
          const w0 = p0.arms[0].dst.W;
          const wMid = pMid.arms[0].dst.W;
          const w1 = p1.arms[0].dst.W;
          // Intermediate frame must genuinely move along the arc (not sit stuck at start or end!)
          expect(Math.hypot(wMid.x - w0.x, wMid.y - w0.y)).toBeGreaterThan(18);
          expect(Math.hypot(w1.x - wMid.x, w1.y - wMid.y)).toBeGreaterThan(18);
        } else if (p0.leg && pMid.leg && p1.leg) {
          const [lx0, ly0] = deformFluidLegVertex(250, 520, p0.leg);
          const [lxM, lyM] = deformFluidLegVertex(250, 520, pMid.leg);
          const [lx1, ly1] = deformFluidLegVertex(250, 520, p1.leg);
          expect(
            Math.hypot(lx1 - lx0, ly1 - ly0) + Math.hypot(lxM - lx0, lyM - ly0),
          ).toBeGreaterThan(12);
        } else {
          // Whole-body C2 motion (neck_tilt, neck_turn, shrug, heel_raise, sit_to_stand)
          const probePt: [number, number] =
            kind === 'neck_tilt' || kind === 'neck_turn'
              ? [216, 100]
              : kind === 'shoulder_shrug_roll'
                ? [300, 210]
                : [216, 260];
          const [bx0, by0] = deformFluidBodyVertex(probePt[0], probePt[1], p0, 0);
          const [bxM, byM] = deformFluidBodyVertex(probePt[0], probePt[1], pMid, 0);
          const [bx1, by1] = deformFluidBodyVertex(probePt[0], probePt[1], p1, 0);
          expect(Math.hypot(bx1 - bx0, by1 - by0)).toBeGreaterThan(8);
          expect(Math.hypot(bxM - bx0, byM - by0)).toBeGreaterThan(3);
        }
      }
    }
  });

  it('keeps shoulder root pinned while smoothly sweeping elbow and paw via Forward 2-Bone DQS skinning', () => {
    const planMid = buildFluidPoseRenderPlan('shoulder_flexion', 'RIGHT', 'side', 0.5, 1.0);
    const armCmd = planMid.arms[0];
    // Shoulder socket vertex stays anchored cleanly inside shoulder cap
    const [sx, sy] = deformFluidArmVertex(
      SRC_ARM_SIDE_REST.S.x,
      SRC_ARM_SIDE_REST.S.y,
      armCmd.srcA,
      armCmd.dst,
    );
    expect(Math.hypot(sx - SRC_ARM_SIDE_REST.S.x, sy - SRC_ARM_SIDE_REST.S.y)).toBeLessThan(2);

    // Wrist vertex moves cleanly onto interpolated destination wrist
    const [wx, wy] = deformFluidArmVertex(
      SRC_ARM_SIDE_REST.W.x,
      SRC_ARM_SIDE_REST.W.y,
      armCmd.srcA,
      armCmd.dst,
    );
    expect(Math.hypot(wx - armCmd.dst.W.x, wy - armCmd.dst.W.y)).toBeLessThan(6);

    // Tight 135-deg elbow curl preserves elbow volume with finite non-NaN coordinates
    const curlPeak = buildFluidPoseRenderPlan('elbow_flexion', 'RIGHT', 'front', 1.0, 2.0);
    const curlArm = curlPeak.arms[0];
    const [ex, ey] = deformFluidArmVertex(
      SRC_ARM_FRONT_REST_R.E.x,
      SRC_ARM_FRONT_REST_R.E.y,
      curlArm.srcA,
      curlArm.dst,
    );
    expect(Number.isFinite(ex) && Number.isFinite(ey)).toBe(true);
    expect(Math.hypot(ex - curlArm.dst.E.x, ey - curlArm.dst.E.y)).toBeLessThan(4);
  });

  it('renders 60-120 FPS WebGL canvas markup and exposes unquantized live shared coach clock', () => {
    resetSharedCoachClockEpoch();
    const baseMs = performance.now() + 100;
    const tA = getLiveSharedCoachElapsedSec(baseMs);
    const tB = getLiveSharedCoachElapsedSec(baseMs + 8.333);
    expect(tB - tA).toBeCloseTo(0.008333, 4);

    const ex: ExercisePrescriptionOption = {
      exercise_id: 'ex_sh_flex',
      name_th: 'ยกแขนตรงขึ้นด้านหน้า',
      name_en: 'Shoulder Flexion',
      target_joint: 'right_shoulder',
      target_rom_deg: 180,
      hold_sec: 1.5,
      prescribed_side: 'RIGHT',
      expected_plane: 'flexion',
      target_reps: 8,
      target_sets: 2,
    };
    const html = renderToStaticMarkup(
      React.createElement(AnimatedRehabCoachModel, {
        exercise: ex,
        targetSide: 'RIGHT',
        manualProgress: 0.5,
      }),
    );
    expect(html).toContain('data-motion-engine="webgl-60-120fps"');
    expect(html).toContain('data-testid="rehab-coach-webgl-canvas"');
    expect(html).toContain('data-target-fps="120"');
    expect(html).toContain('data-testid="mascot-coach-character"');
    expect(EMOJI_RE.test(html)).toBe(false);
  });
});
