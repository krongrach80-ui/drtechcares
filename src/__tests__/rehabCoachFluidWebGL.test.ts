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
  computeBiomechanicalEnvelope,
  computeNaturalBlink,
  deformFluidArmVertex,
  deformFluidBodyVertex,
  deformFluidBodyVertexInto,
  deformFluidLegVertex,
  deformFluidLegVertexInto,
  deformFluidPawVertex,
  deformFluidPawVertexInto,
  deformModularSegmentVertex,
  type FluidCoachMotionKind,
} from '../utils/rehabCoach3DWebGL';
import {
  AnimatedRehabCoachModel,
  getLiveSharedCoachElapsedSec,
  resetSharedCoachClockEpoch,
} from '../components/AnimatedRehabCoachModel';
import {
  buildAll15ClinicalExercisePrescriptions,
  type ExercisePrescriptionOption,
} from '../hooks/useKioskSocket';

const ALL_21_KINDS: FluidCoachMotionKind[] = [
  'shoulder_flexion',
  'shoulder_abduction',
  'shoulder_rotation',
  'cross_body_reach',
  'scap_protract',
  'elbow_flexion',
  'hand_to_head',
  'forearm_turn',
  'wrist_finger',
  'thumb_pinch',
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

  it('produces smooth continuous intermediate kinematics across all 21 exercise kinds and sides (including wrist/hand 3D paws)', () => {
    for (const kind of ALL_21_KINDS) {
      for (const side of ['LEFT', 'RIGHT', 'BOTH'] as const) {
        const p0 = buildFluidPoseRenderPlan(kind, side, 'auto', 0, 0);
        const pMid = buildFluidPoseRenderPlan(kind, side, 'auto', 0.5, 1.0);
        const p1 = buildFluidPoseRenderPlan(kind, side, 'auto', 1, 2.0);

        expect(COACH_3D_RIG_ASSETS[p0.bodyTex]).toBeTruthy();
        expect(COACH_3D_RIG_ASSETS[pMid.bodyTex]).toBeTruthy();
        expect(COACH_3D_RIG_ASSETS[p1.bodyTex]).toBeTruthy();

        if (p0.paws && p0.paws.length > 0 && pMid.paws && p1.paws) {
          // 3rd-bone articulated 3D paw exercises (#8 forearm_turn, #9 wrist_finger, #10 thumb_pinch)
          const [px0, py0] = deformFluidPawVertex(200, 120, p0.paws[0]);
          const [pxM, pyM] = deformFluidPawVertex(200, 120, pMid.paws[0]);
          const [px1, py1] = deformFluidPawVertex(200, 120, p1.paws[0]);
          expect(
            Math.hypot(px1 - px0, py1 - py0) + Math.hypot(pxM - px0, pyM - py0),
          ).toBeGreaterThan(5);
        } else if (p0.arms.length > 0) {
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

    // Every single one of the 15 clinical exercises (#1-#15 including #8, #9, #10 hand/wrist) MUST use the unified full-body 3D WebGL model!
    const all15 = buildAll15ClinicalExercisePrescriptions();
    expect(all15).toHaveLength(15);
    for (const item of all15) {
      const itemHtml = renderToStaticMarkup(
        React.createElement(AnimatedRehabCoachModel, {
          exercise: item,
          targetSide: item.prescribed_side,
          manualProgress: 0.7,
        }),
      );
      expect(itemHtml, `Exercise ${item.exercise_id} missing full-body WebGL engine`).toContain(
        'data-motion-engine="webgl-60-120fps"',
      );
      expect(itemHtml).toContain('data-testid="rehab-coach-webgl-canvas"');
      expect(itemHtml).not.toContain('otter-coach-head-front.png');
    }
  });

  it('enforces exact clinical biomechanics for all 15 master exercises (forward flexion vs abduction, clasped centerline, rotation vs curl, neutral neck starts)', () => {
    // #1 Shoulder Forward Flexion (RIGHT, side view): sweeps FORWARD in front of chest (+X, NEVER behind back!) then straight overhead
    const flexSideMid = buildFluidPoseRenderPlan('shoulder_flexion', 'RIGHT', 'auto', 0.5, 1.0);
    const flexSidePeak = buildFluidPoseRenderPlan('shoulder_flexion', 'RIGHT', 'auto', 1.0, 2.0);
    expect(flexSideMid.isSideView).toBe(true);
    expect(flexSideMid.arms[0].dst.W.x).toBeGreaterThan(flexSideMid.arms[0].dst.S.x + 80);
    expect(flexSidePeak.arms[0].dst.W.y).toBeLessThan(65);

    // #1 Shoulder Forward Flexion (BOTH, front view) vs #2 Shoulder Abduction (BOTH, front view):
    // Flexion foreshortens forward cleanly at mid-raise (without collapsing!) & finishes STRAIGHT VERTICAL overhead (| |);
    // Abduction spreads MUCH WIDER laterally both at mid-raise T-pose and peak!
    const flexBothMid = buildFluidPoseRenderPlan('shoulder_flexion', 'BOTH', 'auto', 0.5, 1.0);
    const flexBothPeak = buildFluidPoseRenderPlan('shoulder_flexion', 'BOTH', 'auto', 1.0, 2.0);
    const abdBothMid = buildFluidPoseRenderPlan('shoulder_abduction', 'BOTH', 'auto', 0.5, 1.0);
    const abdBothPeak = buildFluidPoseRenderPlan('shoulder_abduction', 'BOTH', 'auto', 1.0, 2.0);
    expect(flexBothMid.arms).toHaveLength(2);
    expect(flexBothMid.arms[0].dst.W.x).toBeLessThan(308);
    expect(flexBothPeak.arms[0].dst.W.x).toBeLessThan(292);
    expect(flexBothPeak.arms[0].dst.W.y).toBeLessThan(52);
    expect(abdBothMid.arms[0].dst.W.x).toBeGreaterThan(415);
    expect(abdBothMid.arms[0].dst.W.x - flexBothMid.arms[0].dst.W.x).toBeGreaterThan(110);
    expect(abdBothPeak.arms[0].dst.W.x - flexBothPeak.arms[0].dst.W.x).toBeGreaterThan(45);

    // #3 Cross-Body Reach (RIGHT): sweeps across chest right onto opposite shoulder (x ~ 154, y ~ 198)
    const crossPeak = buildFluidPoseRenderPlan('cross_body_reach', 'RIGHT', 'auto', 1.0, 2.0);
    expect(crossPeak.arms[0].dst.W.x).toBeLessThan(170);
    expect(crossPeak.arms[0].dst.W.y).toBeLessThan(215);

    // #4 Shoulder External Rotation (RIGHT): elbow pinned at waist, forearm sweeps HORIZONTALLY belly -> wide right
    const rotStart = buildFluidPoseRenderPlan('shoulder_rotation', 'RIGHT', 'auto', 0.0, 0.0);
    const rotPeak = buildFluidPoseRenderPlan('shoulder_rotation', 'RIGHT', 'auto', 1.0, 2.0);
    expect(Math.hypot(rotPeak.arms[0].dst.E.x - rotStart.arms[0].dst.E.x, rotPeak.arms[0].dst.E.y - rotStart.arms[0].dst.E.y)).toBeLessThan(4);
    expect(rotStart.arms[0].dst.W.x).toBeLessThan(235);
    expect(rotPeak.arms[0].dst.W.x).toBeGreaterThan(360);
    expect(Math.abs(rotPeak.arms[0].dst.W.y - rotStart.arms[0].dst.W.y)).toBeLessThan(25);

    // #5 Scapular Protraction (RIGHT): shoulder socket glides forward >= 20px horizontally at chest level
    const scapStart = buildFluidPoseRenderPlan('scap_protract', 'RIGHT', 'auto', 0.0, 0.0);
    const scapPeak = buildFluidPoseRenderPlan('scap_protract', 'RIGHT', 'auto', 1.0, 2.0);
    expect(scapPeak.arms[0].dst.S.x - scapStart.arms[0].dst.S.x).toBeGreaterThanOrEqual(20);
    expect(Math.abs(scapPeak.arms[0].dst.W.y - scapPeak.arms[0].dst.S.y)).toBeLessThan(20);

    // #6 Elbow Flexion (RIGHT): real single-piece bent Pixar elbow curls smoothly up beside shoulder (matching elbow_right.webp!)
    const elbPeak = buildFluidPoseRenderPlan('elbow_flexion', 'RIGHT', 'auto', 1.0, 2.0);
    expect(elbPeak.arms[0].texB).toBe('armFrontElbowR');
    expect(elbPeak.arms[0].dst.W.x).toBeLessThan(355);
    expect(elbPeak.arms[0].dst.W.y).toBeLessThan(215);

    // #7 Hand to Head (RIGHT): real single-piece Pixar arm reaches cleanly up to crown of head (matching hand_head_right.webp!)
    const headPeak = buildFluidPoseRenderPlan('hand_to_head', 'RIGHT', 'auto', 1.0, 2.0);
    expect(headPeak.arms[0].texB).toBe('armFrontHeadR');
    expect(headPeak.arms[0].dst.W.y).toBeLessThan(110);
    expect(headPeak.arms[0].dst.W.x).toBeLessThan(315);
    expect(Math.abs(headPeak.headGlanceDeg)).toBeLessThan(2);

    // #8 Forearm Turn, #9 Wrist & Finger, #10 Thumb Pinch
    const turnStart = buildFluidPoseRenderPlan('forearm_turn', 'RIGHT', 'auto', 0.0, 0.0);
    const turnMid = buildFluidPoseRenderPlan('forearm_turn', 'RIGHT', 'auto', 0.5, 1.0);
    const turnPeak = buildFluidPoseRenderPlan('forearm_turn', 'RIGHT', 'auto', 1.0, 2.0);
    expect(turnStart.paws?.[0].tex).toBe('pawBack3d');
    expect(turnPeak.paws?.[0].tex).toBe('pawFront3d');
    expect(turnMid.paws?.[0].rollScaleX).toBeLessThan(0.25);

    const wristStart = buildFluidPoseRenderPlan('wrist_finger', 'RIGHT', 'auto', 0.0, 0.0);
    const wristPeak = buildFluidPoseRenderPlan('wrist_finger', 'RIGHT', 'auto', 1.0, 2.0);
    expect(wristStart.paws?.[0].wristBendDeg).toBeGreaterThan(20);
    expect(wristPeak.paws?.[0].wristBendDeg).toBeLessThan(-60);

    const pinchStart = buildFluidPoseRenderPlan('thumb_pinch', 'RIGHT', 'auto', 0.0, 0.0);
    const pinchPeak = buildFluidPoseRenderPlan('thumb_pinch', 'RIGHT', 'auto', 1.0, 2.0);
    expect(pinchStart.paws?.[0].fingerMode).toBe('thumb_pinch');
    const [ix0, iy0] = deformFluidPawVertex(140, 68, pinchStart.paws![0]);
    const [th0, ty0] = deformFluidPawVertex(196, 126, pinchStart.paws![0]);
    const [ix1, iy1] = deformFluidPawVertex(140, 68, pinchPeak.paws![0]);
    const [th1, ty1] = deformFluidPawVertex(196, 126, pinchPeak.paws![0]);
    expect(Math.hypot(ix1 - th1, iy1 - ty1)).toBeLessThan(Math.hypot(ix0 - th0, iy0 - ty0) * 0.72);

    // #11 Clasped Arm Raise (BOTH): wrists stay CLASPED AT CENTERLINE (x ~ 216) across start, mid, and overhead peak!
    for (const [prog, minY, maxY] of [
      [0.0, 280, 320],
      [0.5, 150, 195],
      [1.0, 25, 60],
    ] as const) {
      const p = buildFluidPoseRenderPlan('clasped_arm_raise', 'BOTH', 'auto', prog, prog * 2);
      expect(p.arms).toHaveLength(2);
      expect(Math.abs(p.arms[0].dst.W.x - 216)).toBeLessThanOrEqual(12);
      expect(p.arms[0].dst.W.y).toBeGreaterThanOrEqual(minY);
      expect(p.arms[0].dst.W.y).toBeLessThanOrEqual(maxY);
    }

    // #12 Clasped Forward Push: extends straight forward horizontally by > 85px from bent chest position
    const pushStart = buildFluidPoseRenderPlan('clasped_forward_push', 'BOTH', 'auto', 0.0, 0.0);
    const pushPeak = buildFluidPoseRenderPlan('clasped_forward_push', 'BOTH', 'auto', 1.0, 2.0);
    expect(pushPeak.arms[0].dst.W.x - pushStart.arms[0].dst.W.x).toBeGreaterThan(85);
    expect(Math.abs(pushPeak.arms[0].dst.W.y - pushPeak.arms[0].dst.S.y)).toBeLessThan(20);

    // #13 Neck Tilt & #14 Neck Turn (BOTH): start STRICTLY UPRIGHT/CENTER (0) at t=0 and alternate cleanly across cycles!
    const tiltC0Start = buildFluidPoseRenderPlan('neck_tilt', 'BOTH', 'auto', 0.0, 0.0);
    const tiltC0Peak = buildFluidPoseRenderPlan('neck_tilt', 'BOTH', 'auto', 1.0, 2.0);
    const tiltC1Peak = buildFluidPoseRenderPlan('neck_tilt', 'BOTH', 'auto', 1.0, 8.0);
    expect(tiltC0Start.bodyParam).toBe(0);
    expect(Math.abs(tiltC0Peak.bodyParam)).toBeGreaterThanOrEqual(20);
    expect(Math.sign(tiltC1Peak.bodyParam)).toBe(-Math.sign(tiltC0Peak.bodyParam));

    const turnC0Start = buildFluidPoseRenderPlan('neck_turn', 'BOTH', 'auto', 0.0, 0.0);
    const turnC0Peak = buildFluidPoseRenderPlan('neck_turn', 'BOTH', 'auto', 1.0, 2.0);
    const turnC1Peak = buildFluidPoseRenderPlan('neck_turn', 'BOTH', 'auto', 1.0, 8.0);
    expect(turnC0Start.bodyParam).toBe(0);
    expect(Math.abs(turnC0Peak.bodyParam)).toBeGreaterThanOrEqual(24);
    expect(Math.sign(turnC1Peak.bodyParam)).toBe(-Math.sign(turnC0Peak.bodyParam));

    // #15 Shoulder Shrug & Roll: lifts shoulders >= 30px cleanly
    const shrugPeak = buildFluidPoseRenderPlan('shoulder_shrug_roll', 'BOTH', 'auto', 1.0, 2.0);
    expect(shrugPeak.bodyParam).toBeGreaterThanOrEqual(30);

    // Unified single-piece Pixar 3D continuous DQS arm integrity across ALL arm exercises (zero LEGO modular capsules!)
    const armKinds = [
      ['shoulder_flexion', 'BOTH'],
      ['shoulder_flexion', 'RIGHT'],
      ['shoulder_abduction', 'BOTH'],
      ['cross_body_reach', 'RIGHT'],
      ['shoulder_rotation', 'RIGHT'],
      ['scap_protract', 'RIGHT'],
      ['elbow_flexion', 'RIGHT'],
      ['hand_to_head', 'RIGHT'],
      ['forearm_turn', 'RIGHT'],
      ['wrist_finger', 'RIGHT'],
      ['thumb_pinch', 'RIGHT'],
      ['clasped_arm_raise', 'BOTH'],
      ['clasped_forward_push', 'BOTH'],
    ] as const;
    for (const [kind, side] of armKinds) {
      for (const prog of [0, 0.25, 0.5, 0.75, 1.0]) {
        const plan = buildFluidPoseRenderPlan(kind, side, 'auto', prog, prog * 2);
        for (const arm of plan.arms) {
          expect(arm.modular, `${kind}@${prog} must use unified single-piece Pixar arm (no LEGO modular capsules)`).toBeUndefined();
          expect(COACH_3D_RIG_ASSETS[arm.texA]).toBeTruthy();
          expect(COACH_3D_RIG_ASSETS[arm.texB]).toBeTruthy();
          const L1 = Math.hypot(arm.dst.E.x - arm.dst.S.x, arm.dst.E.y - arm.dst.S.y);
          const L2 = Math.hypot(arm.dst.W.x - arm.dst.E.x, arm.dst.W.y - arm.dst.E.y);
          expect(L1, `${kind}@${prog} upper arm degenerate`).toBeGreaterThanOrEqual(12);
          expect(L2, `${kind}@${prog} forearm degenerate`).toBeGreaterThanOrEqual(12);
          // Verify continuous 2-bone DQS arm deformation produces finite coordinates
          const [wx, wy] = deformFluidArmVertex(arm.srcA.W.x, arm.srcA.W.y, arm.srcA, arm.dst, arm.mirrorRigX);
          expect(Number.isFinite(wx) && Number.isFinite(wy)).toBe(true);
        }
      }
    }
    // Keep modular helper pure function sanity check intact
    const [capTopX, capTopY] = deformModularSegmentVertex(64, 13, { x: 100, y: 100 }, { x: 100, y: 200 }, 22);
    const [capCtrX, capCtrY] = deformModularSegmentVertex(64, 48, { x: 100, y: 100 }, { x: 100, y: 200 }, 22);
    expect(Math.hypot(capTopX - capCtrX, capTopY - capCtrY)).toBeCloseTo(22, 2);
  });

  it('drives 12-Principles Pixar overlapping follow-through, scapulohumeral clavicle sync, biological blink, eye-lead, and Zero-GC writers', () => {
    // 1. Biological blink: smooth 0..1 envelope, blinks cleanly near pulse peak (elapsedSec ~ 2.57 -> (2.57+1.35)%3.85 = 0.07)
    expect(computeNaturalBlink(0.5)).toBe(0);
    expect(computeNaturalBlink(2.57)).toBeGreaterThan(0.95);
    for (let s = 0; s < 15; s += 0.03) {
      const b = computeNaturalBlink(s);
      expect(b).toBeGreaterThanOrEqual(0);
      expect(b).toBeLessThanOrEqual(1);
    }

    // 2. Anticipation dip on late 'prepare', shoulder-lead & forearm-lag on 'move', and warm hold smile + ear perk
    const prepLate = computeBiomechanicalEnvelope(0, 1.0, {
      phase: 'prepare',
      phaseProgress: 0.82,
      velocity: 0,
    });
    expect(prepLate.anticipation).toBeGreaterThan(0.8);

    const midLift = computeBiomechanicalEnvelope(0.5, 2.1, {
      phase: 'move',
      phaseProgress: 0.5,
      velocity: 1.0,
    });
    expect(midLift.tLead).toBeGreaterThan(midLift.tUpper);
    expect(midLift.tForearm).toBeLessThan(midLift.tUpper);

    const midLower = computeBiomechanicalEnvelope(0.5, 5.6, {
      phase: 'lower',
      phaseProgress: 0.5,
      velocity: -1.0,
    });
    expect(midLower.tForearm).toBeGreaterThan(midLower.tUpper);

    const peakHold = computeBiomechanicalEnvelope(1.0, 4.0, {
      phase: 'hold',
      phaseProgress: 0.5,
      velocity: 0,
    });
    expect(peakHold.smile).toBeGreaterThan(0.7);
    expect(peakHold.earPerk).toBeGreaterThan(0.6);

    // 3. Scapulohumeral rhythm sync: shoulder girdle stays anchored <=90 deg, then elevates smoothly with arm socket >90 deg
    const flexMid = buildFluidPoseRenderPlan('shoulder_flexion', 'BOTH', 'auto', 0.45, 1.8);
    const flexPeak = buildFluidPoseRenderPlan('shoulder_flexion', 'BOTH', 'auto', 1.0, 3.8, {
      phase: 'hold',
      phaseProgress: 0.4,
      velocity: 0,
    });
    expect(flexMid.coupling.clavicleLiftR).toBe(0);
    expect(flexPeak.coupling.clavicleLiftR).toBeGreaterThan(6);
    expect(flexPeak.coupling.clavicleLiftL).toBeGreaterThan(6);
    expect(flexPeak.arms[0].dst.S.y).toBeLessThan(SRC_ARM_FRONT_REST_R.S.y - 5);
    // Forward-reaching depth key-light boosts at mid-raise
    const flexMidFwd = buildFluidPoseRenderPlan('shoulder_flexion', 'BOTH', 'auto', 0.5, 2.1);
    expect(flexMidFwd.arms[0].lightMul ?? 1).toBeGreaterThan(1.04);

    // 4. Neck turn eye-lead: eyes glance ahead of head turn
    const turnLead = buildFluidPoseRenderPlan('neck_turn', 'RIGHT', 'auto', 0.3, 1.7, {
      phase: 'move',
      phaseProgress: 0.35,
      velocity: 0.88,
    });
    expect(turnLead.coupling.eyeLookX).toBeGreaterThan(0.35);

    // 5. Zero-GC direct Float32Array writers match tuple helpers identically
    const scratch = new Float32Array(2);
    const [bx, by] = deformFluidBodyVertex(268, 198, flexPeak, 3.8);
    deformFluidBodyVertexInto(268, 198, flexPeak, 3.8, scratch, 0);
    expect(scratch[0]).toBeCloseTo(bx, 5);
    expect(scratch[1]).toBeCloseTo(by, 5);

    const wristPlan = buildFluidPoseRenderPlan('wrist_finger', 'RIGHT', 'auto', 0.65, 2.4);
    const [px, py] = deformFluidPawVertex(140, 82, wristPlan.paws![0]);
    deformFluidPawVertexInto(140, 82, wristPlan.paws![0], scratch, 0);
    expect(scratch[0]).toBeCloseTo(px, 5);
    expect(scratch[1]).toBeCloseTo(py, 5);

    const kneePlan = buildFluidPoseRenderPlan('knee_lift', 'RIGHT', 'auto', 0.7, 2.4);
    const [lx, ly] = deformFluidLegVertex(250, 510, kneePlan.leg!);
    deformFluidLegVertexInto(250, 510, kneePlan.leg!, scratch, 0);
    expect(scratch[0]).toBeCloseTo(lx, 5);
    expect(scratch[1]).toBeCloseTo(ly, 5);
  });
});
