import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  MOR_TECH_MASCOT_MESSAGES,
  MOR_TECH_MASCOT_WIDTH_PX,
  MOR_TECH_OTTER_3D_CHEER_SRC,
  MOR_TECH_OTTER_3D_HEART_SRC,
  MOR_TECH_OTTER_3D_TALKING_SRC,
  MOR_TECH_OTTER_3D_WAI_SRC,
  MOR_TECH_OTTER_3D_WALKING_SRC,
  MOR_TECH_OTTER_3D_WAVING_SRC,
  MOR_TECH_OTTER_WALK_SHEET_SRC,
  MOR_TECH_WALK_CYCLE_FPS,
  MOR_TECH_WALK_FRAME_COUNT,
  MorTechMascot,
  OtterFrameByFrameWalker,
  computeMascotPatrolBounds,
  computeSpeechBubbleLayout,
  computeWalkCycleFrameIndex,
  getMorTechMascotMessages,
  type MorTechMascotMode,
} from '../components/MorTechMascot';
import { DrTechCareMascot } from '../components/DrTechCareMascot';
import {
  DoctorOtterLiveRig,
  OTTER_CHOREOGRAPHY_ACT_DURATION_SEC,
  OTTER_CHOREOGRAPHY_GESTURES,
  OTTER_NOT_FOUND_CROSS_X_SRC,
  OTTER_NOT_FOUND_EMPTY_CHART_SRC,
  OTTER_NOT_FOUND_LOOP_SEC,
  OTTER_NOT_FOUND_PHASES,
  OTTER_NOT_FOUND_SEARCH_SRC,
  OTTER_RIG_ASSET_VERSION,
  OTTER_RIG_ARM_LEFT_SLEEVE_SRC,
  OTTER_RIG_ARM_RIGHT_PAW_SRC,
  OTTER_RIG_ARM_RIGHT_UPPER_SRC,
  OTTER_RIG_CLIPBOARD_HAND_SRC,
  OTTER_RIG_EAR_LEFT_SRC,
  OTTER_RIG_EAR_RIGHT_SRC,
  OTTER_RIG_EYE_PUPILS_SRC,
  OTTER_RIG_HEAD_EYES_OPEN_SRC,
  OTTER_RIG_JAW_SRC,
  OTTER_RIG_LAYERS_COUNT,
  OTTER_RIG_LEGS_SRC,
  OTTER_RIG_MUZZLE_SRC,
  OTTER_RIG_TAIL_FRAME_COUNT,
  OTTER_RIG_TAIL_SHEET_SRC,
  OTTER_RIG_TALK_SHEET_SRC,
  OTTER_RIG_TARGET_FPS,
  OTTER_RIG_TORSO_SRC,
  OTTER_RIG_VISEME_COUNT,
  OTTER_RIG_WINK_RIGHT_SRC,
  buildOtterMouthSvgGeometry,
  getActiveOtterGesture,
  sampleOtterKinematics,
  sampleOtterLipSync,
  sampleOtterNotFoundKinematics,
  selectOtterVisemeIndex,
  stepSpring1D,
} from '../components/DoctorOtterLiveRig';
import {
  deformArmMeshVertex,
  deformBodyNeckVertex,
  deformHeadMeshVertex,
  deformTailMeshVertex,
} from '../utils/otterLive2DWebGL';

const EMOJI_RE = /[\p{Extended_Pictographic}\u{FE0F}\u{2600}-\u{27BF}\u{23E9}-\u{23FA}]/u;

const ALL_MODES: readonly MorTechMascotMode[] = [
  'standby',
  'face-login',
  'rehab',
  'patient-portal',
];

describe('MorTechMascot (Nong MorTech Sea Otter Companion)', () => {
  it('renders custom context-matched 3D sea otter pose per screen mode with elderly-friendly speech bubble across all 4 modes', () => {
    for (const mode of ALL_MODES) {
      const html = renderToStaticMarkup(React.createElement(MorTechMascot, { mode }));
      expect(html).toContain('data-testid="mortech-mascot-companion"');
      expect(html).toContain(`data-mode="${mode}"`);
      expect(html).toContain('data-testid="mortech-otter-svg"');
      expect(html).toContain('data-render-style="3d"');
      if (mode === 'standby') {
        expect(html).toContain('data-idle-pose="waving"');
        expect(html).toContain('data-testid="doctor-otter-live-rig"');
        expect(html).toContain('data-testid="otter-rig-arm-right"');
        expect(html).toContain('data-testid="otter-rig-head"');
        expect(html).toContain('data-testid="otter-rig-blink-layer"');
      } else if (mode === 'face-login') {
        expect(html).toContain('data-idle-pose="wai"');
        expect(html).toContain(MOR_TECH_OTTER_3D_WAI_SRC);
      } else if (mode === 'rehab') {
        expect(html).toContain('data-idle-pose="cheer"');
        expect(html).toContain(MOR_TECH_OTTER_3D_CHEER_SRC);
      } else if (mode === 'patient-portal') {
        expect(html).toContain('data-idle-pose="heart"');
        expect(html).toContain(MOR_TECH_OTTER_3D_HEART_SRC);
      }
      expect(html).toContain('data-testid="mortech-mascot-speech-bubble"');
      expect(html).toContain('data-testid="mortech-mascot-close-bubble"');
      expect(html).toContain('น้องหมอเทค');
      expect(html).toContain(MOR_TECH_MASCOT_MESSAGES[mode][0].text);
      expect(html).toContain('fixed bottom-3');
      expect(html).toContain('z-40');
      expect(html).toContain('pointer-events-auto');
      expect(html).toContain('text-lg sm:text-xl');
      expect(html).toContain('border-emerald-400');
      expect(EMOJI_RE.test(html)).toBe(false);
    }
  });

  it('supports minimized speech bubble state, custom message override, hidden mode, and EN/CN i18n without emojis', () => {
    const minimizedHtml = renderToStaticMarkup(
      React.createElement(MorTechMascot, { mode: 'rehab', defaultSpeechVisible: false }),
    );
    expect(minimizedHtml).not.toContain('data-testid="mortech-mascot-speech-bubble"');
    expect(minimizedHtml).toContain('data-testid="mortech-mascot-minimized-pill"');

    const customHtml = renderToStaticMarkup(
      React.createElement(MorTechMascot, {
        mode: 'rehab',
        customMessage: 'ยกแขนขวาช้าๆ ตามหุ่นสาธิตนะครับ',
      }),
    );
    expect(customHtml).toContain('ยกแขนขวาช้าๆ ตามหุ่นสาธิตนะครับ');

    const hiddenHtml = renderToStaticMarkup(
      React.createElement(MorTechMascot, { mode: 'face-login', hidden: true }),
    );
    expect(hiddenHtml).toBe('');

    for (const lang of ['th', 'en', 'cn'] as const) {
      for (const mode of ALL_MODES) {
        const list = getMorTechMascotMessages(mode, lang);
        expect(list.length).toBeGreaterThanOrEqual(2);
        for (const item of list) {
          expect(item.text.trim().length).toBeGreaterThan(8);
          expect(EMOJI_RE.test(item.text)).toBe(false);
        }
      }
    }
  });

  it('keeps patrol bounds and speech bubble strictly inside every viewport width with zero horizontal overflow', () => {
    const widths = [360, 480, 540, 768, 1024, 1440, 1920];
    for (const vw of widths) {
      for (const mode of ALL_MODES) {
        const bounds = computeMascotPatrolBounds(vw, mode, MOR_TECH_MASCOT_WIDTH_PX);
        expect(bounds.minX).toBeGreaterThanOrEqual(10);
        expect(bounds.maxX).toBeGreaterThanOrEqual(bounds.minX);
        expect(bounds.maxX + MOR_TECH_MASCOT_WIDTH_PX).toBeLessThanOrEqual(vw);

        for (const sampleX of [bounds.minX, bounds.midX, bounds.maxX]) {
          const layout = computeSpeechBubbleLayout(sampleX, vw, MOR_TECH_MASCOT_WIDTH_PX);
          const bubbleLeft = sampleX + layout.relativeLeftPx;
          const bubbleRight = bubbleLeft + layout.bubbleWidthPx;
          expect(bubbleLeft).toBeGreaterThanOrEqual(12);
          expect(bubbleRight).toBeLessThanOrEqual(vw - 12);
          expect(layout.tailLeftPx).toBeGreaterThanOrEqual(22);
          expect(layout.tailLeftPx).toBeLessThanOrEqual(layout.bubbleWidthPx - 22);
        }
      }
    }

    // Rehab mode reserves extra right-edge safety clearance for emergency & settings buttons
    const standbyBounds = computeMascotPatrolBounds(1024, 'standby');
    const rehabBounds = computeMascotPatrolBounds(1024, 'rehab');
    expect(rehabBounds.maxX).toBeLessThan(standbyBounds.maxX);
  });

  it('contains zero Unicode emojis in source and is integrated across all 4 screen modes', () => {
    const root = process.cwd();
    const mascotSrc = fs.readFileSync(path.join(root, 'src/components/MorTechMascot.tsx'), 'utf8');
    const liveRigSrc = fs.readFileSync(path.join(root, 'src/components/DoctorOtterLiveRig.tsx'), 'utf8');
    expect(EMOJI_RE.test(mascotSrc)).toBe(false);
    expect(EMOJI_RE.test(liveRigSrc)).toBe(false);
    expect(liveRigSrc).not.toContain('preserve-3d');
    expect(liveRigSrc).toContain('z-[5]');
    expect(liveRigSrc).toContain('z-[3]');
    expect(mascotSrc).toContain('scaleX');
    expect(mascotSrc).toContain('fixed bottom-3');
    expect(mascotSrc).toContain('pointer-events-auto');
    // Must stay animated even on Windows kiosks with OS prefers-reduced-motion enabled
    expect(mascotSrc).toContain('reducedMotion="never"');
    expect(mascotSrc).not.toContain('useReducedMotion');

    const standbySrc = fs.readFileSync(path.join(root, 'src/components/KioskStandbyScreen.tsx'), 'utf8');
    const faceLoginSrc = fs.readFileSync(path.join(root, 'src/components/KioskBiometricLoginView.tsx'), 'utf8');
    const rehabSrc = fs.readFileSync(path.join(root, 'src/components/SmartRehabKioskUI.tsx'), 'utf8');
    const portalSrc = fs.readFileSync(path.join(root, 'src/PatientPersonalPortal.tsx'), 'utf8');

    expect(standbySrc).toContain('<MorTechMascot mode="standby"');
    expect(faceLoginSrc).toContain('mode="face-login"');
    expect(rehabSrc).toContain('mode="rehab"');
    expect(portalSrc).toContain('<MorTechMascot mode="patient-portal"');
  });

  it('unifies DrTechCareMascot into the same Nong MorTech sea otter character across all poses and burrow pop-up with zero emojis', () => {
    for (const pose of ['idle', 'explaining', 'celebrating', 'encouraging', 'speaking', 'greeting'] as const) {
      const html = renderToStaticMarkup(
        React.createElement(DrTechCareMascot, { pose, isSpeaking: pose === 'speaking', size: 'md' }),
      );
      expect(html).toContain('data-testid="drtechcare-mascot"');
      expect(html).toContain('data-character="mortech-sea-otter"');
      expect(html).toContain('data-render-style="3d"');
      expect(html).toContain(`data-pose="${pose}"`);
      const expected3dSrc =
        pose === 'greeting'
          ? MOR_TECH_OTTER_3D_WAI_SRC
          : pose === 'celebrating'
            ? MOR_TECH_OTTER_3D_CHEER_SRC
            : pose === 'encouraging'
              ? MOR_TECH_OTTER_3D_HEART_SRC
              : MOR_TECH_OTTER_3D_WAVING_SRC;
      expect(html).toContain(expected3dSrc);
      expect(html).toContain('น้องหมอเทค');
      expect(EMOJI_RE.test(html)).toBe(false);
    }

    const burrowHtml = renderToStaticMarkup(
      React.createElement(DrTechCareMascot, {
        pose: 'greeting',
        popFromBurrow: true,
        isSpeaking: true,
        size: 'md',
      }),
    );
    expect(burrowHtml).toContain('data-testid="drtechcare-mascot"');
    expect(burrowHtml).toContain('data-render-style="3d"');
    expect(burrowHtml).toContain(MOR_TECH_OTTER_3D_WAVING_SRC);
    expect(burrowHtml).toContain('data-burrow="true"');
    expect(burrowHtml).toContain('data-testid="mascot-burrow-popup"');
    expect(burrowHtml).toContain('data-testid="mascot-burrow-hole"');
    expect(burrowHtml).toContain('data-testid="mascot-burrow-otter-pop"');
    expect(burrowHtml).toContain('data-testid="mascot-burrow-waving-arm"');
    expect(burrowHtml).toContain('<clipPath');
    expect(EMOJI_RE.test(burrowHtml)).toBe(false);

    const rootDir = process.cwd();
    for (const assetSrc of [
      MOR_TECH_OTTER_3D_WAVING_SRC,
      MOR_TECH_OTTER_3D_WALKING_SRC,
      MOR_TECH_OTTER_WALK_SHEET_SRC,
      MOR_TECH_OTTER_3D_TALKING_SRC,
      MOR_TECH_OTTER_3D_WAI_SRC,
      MOR_TECH_OTTER_3D_CHEER_SRC,
      MOR_TECH_OTTER_3D_HEART_SRC,
      '/mascot/rig/otter-rig-tail.png',
      OTTER_RIG_TAIL_SHEET_SRC,
      '/mascot/rig/otter-rig-body.png',
      OTTER_RIG_LEGS_SRC,
      OTTER_RIG_TORSO_SRC,
      '/mascot/rig/otter-rig-arm-right.png',
      OTTER_RIG_ARM_RIGHT_UPPER_SRC,
      OTTER_RIG_ARM_RIGHT_PAW_SRC,
      '/mascot/rig/otter-rig-arm-left.png',
      OTTER_RIG_ARM_LEFT_SLEEVE_SRC,
      OTTER_RIG_CLIPBOARD_HAND_SRC,
      '/mascot/rig/otter-rig-head.png',
      OTTER_RIG_HEAD_EYES_OPEN_SRC,
      OTTER_RIG_MUZZLE_SRC,
      OTTER_RIG_EYE_PUPILS_SRC,
      OTTER_RIG_EAR_LEFT_SRC,
      OTTER_RIG_EAR_RIGHT_SRC,
      '/mascot/rig/otter-rig-head-talk.png',
      '/mascot/rig/otter-rig-talk-sheet.png',
      '/mascot/rig/otter-rig-head-blink.png',
      OTTER_RIG_WINK_RIGHT_SRC,
      OTTER_NOT_FOUND_SEARCH_SRC,
      OTTER_NOT_FOUND_CROSS_X_SRC,
      OTTER_NOT_FOUND_EMPTY_CHART_SRC,
      '/mascot/rig/otter-rig-jaw.png',
    ]) {
      expect(fs.existsSync(path.join(rootDir, 'public', assetSrc.replace(/^\//, '')))).toBe(true);
    }

    const loginSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/components/KioskBiometricLoginView.tsx'),
      'utf8',
    );
    expect(loginSrc).toContain('data-testid="verified-centered-mascot-stage"');
    expect(loginSrc).toContain('popFromBurrow');
  });

  it('drives true 60 FPS 15-layer 2nd-order spring physics, 24-frame flexible tail, 2.5D head parallax, sliding lids, and dual-viseme crossfade in DoctorOtterLiveRig', () => {
    expect(OTTER_RIG_TARGET_FPS).toBe(60);
    expect(OTTER_RIG_LAYERS_COUNT).toBe(15);
    expect(OTTER_RIG_TAIL_FRAME_COUNT).toBe(24);
    expect(OTTER_RIG_JAW_SRC).toBe('/mascot/rig/otter-rig-jaw.png');

    // 2nd-order harmonic spring physics exhibits smooth velocity buildup & stable convergence
    let sp = { value: 0, velocity: 0 };
    sp = stepSpring1D(sp, 18, 160, 13, 1 / 60);
    expect(sp.velocity).toBeGreaterThan(0);
    expect(sp.value).toBeGreaterThan(0);
    for (let step = 0; step < 180; step++) {
      sp = stepSpring1D(sp, 18, 160, 13, 0.05); // worst-case 50ms clamped dt stays finite
    }
    expect(Number.isFinite(sp.value)).toBe(true);
    expect(Math.abs(sp.value - 18)).toBeLessThan(0.05);

    // Non-speaking frame keeps jaw completely closed
    const silent = sampleOtterLipSync(0.35, false);
    expect(silent.jawOpen).toBe(0);
    expect(silent.mouthOpacity).toBe(0);

    // Sampling 60 sequential frames (1 second @ 60 FPS) produces continuous non-stepped viseme & whisker curves
    const jawSet = new Set<string>();
    const widthSet = new Set<string>();
    const tailSet = new Set<string>();
    const blinkSamples: number[] = [];

    for (let f = 0; f < 60; f++) {
      const t = f / 60;
      const lip = sampleOtterLipSync(t, true);
      const kin = sampleOtterKinematics(t, true, true);
      expect(lip.jawOpen).toBeGreaterThanOrEqual(0);
      expect(lip.jawOpen).toBeLessThanOrEqual(1);
      expect(lip.mouthWidth).toBeGreaterThanOrEqual(0.65);
      expect(lip.mouthWidth).toBeLessThanOrEqual(1.26);
      jawSet.add(lip.jawOpen.toFixed(4));
      widthSet.add(lip.mouthWidth.toFixed(4));
      tailSet.add(kin.tailRotateDeg.toFixed(4));
      blinkSamples.push(kin.blinkOpacity);
      const geom = buildOtterMouthSvgGeometry(lip);
      expect(geom.cavityD).toContain('M ');
      expect(geom.tongueD).toContain('Q ');
    }

    expect(jawSet.size).toBeGreaterThanOrEqual(30);
    expect(widthSet.size).toBeGreaterThanOrEqual(30);
    expect(tailSet.size).toBeGreaterThanOrEqual(40);
    expect(Math.max(...blinkSamples)).toBe(0); // First 1s avoids initial blink; check blink peaks around t=1.55s
    expect(sampleOtterKinematics(1.55, true, true).blinkOpacity).toBeGreaterThan(0.8);

    // Exercise all 15-layer Live2D expressive kinematics channels across the 6 choreographed acts
    const wavePeak = sampleOtterKinematics(0.45, true, true);
    const clipPose = sampleOtterKinematics(OTTER_CHOREOGRAPHY_ACT_DURATION_SEC + 1.05, false, true);
    const bowPeak = sampleOtterKinematics(2 * OTTER_CHOREOGRAPHY_ACT_DURATION_SEC + 1.0, false, true);
    const tiltWink = sampleOtterKinematics(4 * OTTER_CHOREOGRAPHY_ACT_DURATION_SEC + 0.9, false, true);
    expect(Math.abs(wavePeak.pawRightRotateDeg)).toBeGreaterThan(3);
    expect(Math.abs(wavePeak.armRightX)).toBeGreaterThan(0.1);
    expect(Math.max(Math.abs(clipPose.waistRotateDeg), Math.abs(tiltWink.waistRotateDeg))).toBeGreaterThan(2.0);
    expect(Math.abs(wavePeak.earLeftDeg)).toBeGreaterThan(2);
    expect(clipPose.eyeGazeX).toBeGreaterThan(1.0);
    expect(clipPose.eyeGazeY).toBeGreaterThan(0.5);
    expect(clipPose.clipboardSheenProgress).toBeGreaterThan(0.1);
    expect(Math.abs(clipPose.clipboardWristDeg)).toBeGreaterThan(2);
    // 2.5D Volumetric Head Depth Parallax across turning poses + flexible curvilinear S-wave tail
    expect(clipPose.muzzleParallaxX).toBeGreaterThan(1.5);
    expect(clipPose.eyesParallaxX).toBeGreaterThan(0.5);
    expect(clipPose.earLeftParallaxX).toBeLessThan(-1.0);
    expect(wavePeak.tailWavePhase).toBeGreaterThanOrEqual(0);
    expect(wavePeak.tailWavePhase).toBeLessThan(1);
    // Physical sliding bow blink reaches 100% solid close (zero ghostly 0.45 partial eye opacity)
    expect(bowPeak.blinkOpacity).toBeGreaterThan(0.95);
    expect(tiltWink.winkRightOpacity).toBeGreaterThan(0.8);
    expect(Math.abs(tiltWink.earLeftDeg - tiltWink.earRightDeg)).toBeGreaterThan(2);

    const rigHtml = renderToStaticMarkup(
      React.createElement(DoctorOtterLiveRig, {
        speaking: true,
        energetic: true,
        mouthTestId: 'test-rig-mouth',
      }),
    );
    expect(rigHtml).toContain('data-rig-fps="60"');
    expect(rigHtml).toContain('data-rig-layers="15"');
    expect(rigHtml).toContain('data-rig-physics="spring-2nd-order"');
    expect(rigHtml).toContain('data-rig-mesh="webgl2-live2d-skinned"');
    expect(rigHtml).toContain(`data-rig-version="${OTTER_RIG_ASSET_VERSION}"`);
    expect(rigHtml).toContain(`/mascot/rig/otter-rig-body.png?v=${OTTER_RIG_ASSET_VERSION}`);
    expect(rigHtml).toContain('data-testid="otter-live2d-webgl-canvas"');
    expect(rigHtml).toContain('data-render-engine="webgl2-live2d-mesh"');
    expect(rigHtml).toContain('data-testid="otter-live2d-whiskers-overlay"');
    expect(rigHtml).toContain('data-tail-style="curvilinear-wave-24"');
    expect(rigHtml).toContain(OTTER_RIG_TAIL_SHEET_SRC);
    expect(rigHtml).toContain(`data-rig-gestures="${OTTER_CHOREOGRAPHY_GESTURES.length}"`);
    expect(rigHtml).toContain('data-testid="otter-rig-legs"');
    expect(rigHtml).toContain('data-testid="otter-rig-waist"');
    expect(rigHtml).toContain('data-testid="otter-rig-arm-right-paw"');
    expect(rigHtml).toContain('data-testid="otter-rig-clipboard-hand"');
    expect(rigHtml).toContain('data-testid="otter-rig-clipboard-sheen"');
    expect(rigHtml).toContain('data-testid="otter-rig-ear-left"');
    expect(rigHtml).toContain('data-testid="otter-rig-ear-right"');
    expect(rigHtml).toContain('data-testid="otter-rig-eyes"');
    expect(rigHtml).toContain('data-testid="otter-rig-muzzle"');
    expect(rigHtml).toContain(OTTER_RIG_MUZZLE_SRC);
    expect(rigHtml).toContain('data-testid="otter-rig-blink-layer"');
    expect(rigHtml).toContain('data-testid="otter-rig-wink-right"');
    expect(rigHtml).toContain('data-testid="test-rig-mouth"');
    expect(rigHtml).toContain('data-mouth-style="real-3d-visemes"');
    expect(rigHtml).toContain(`data-viseme-count="${OTTER_RIG_VISEME_COUNT}"`);
    expect(rigHtml).toContain(OTTER_RIG_TALK_SHEET_SRC);
    expect(rigHtml).toContain('data-testid="otter-rig-jaw"');
    expect(rigHtml).toContain('data-testid="otter-rig-whiskers"');
    expect(rigHtml).toContain('/mascot/rig/otter-rig-jaw.png');
    expect(rigHtml).not.toContain('preserve-3d');
    expect(EMOJI_RE.test(rigHtml)).toBe(false);

    // Real-3D viseme selector spans closed, micro-part, open AA, wide EE, and tight rounded OO states
    const visemes = new Set<number>([
      selectOtterVisemeIndex({ ...silent, jawOpen: 0 }),
      selectOtterVisemeIndex({ ...silent, jawOpen: 0.22, mouthWidth: 0.96, lipRound: 0 }),
      selectOtterVisemeIndex({ ...silent, jawOpen: 0.95, mouthWidth: 1.0, lipRound: 0 }),
      selectOtterVisemeIndex({ ...silent, jawOpen: 0.65, mouthWidth: 1.12, lipRound: 0 }),
      selectOtterVisemeIndex({ ...silent, jawOpen: 0.42, mouthWidth: 0.72, lipRound: 0.8 }),
    ]);
    expect(visemes.size).toBe(5);

    // Multi-act C2-blended choreography exercises all 6 distinct expressive gestures cleanly
    const seenGestures = new Set<string>();
    for (let i = 0; i < OTTER_CHOREOGRAPHY_GESTURES.length; i++) {
      const sampleT = i * OTTER_CHOREOGRAPHY_ACT_DURATION_SEC + 0.5;
      seenGestures.add(getActiveOtterGesture(sampleT));
      seenGestures.add(sampleOtterKinematics(sampleT, true, true).activeGesture);
    }
    expect(seenGestures.size).toBe(6);

    // Frame-by-frame 16-cell walk cycle sheet & walker playback contracts
    expect(MOR_TECH_WALK_FRAME_COUNT).toBe(16);
    expect(MOR_TECH_WALK_CYCLE_FPS).toBe(24);
    const frameIndices = new Set<number>();
    for (let i = 0; i < 16; i++) {
      frameIndices.add(computeWalkCycleFrameIndex(i / MOR_TECH_WALK_CYCLE_FPS));
    }
    expect(frameIndices.size).toBe(16);

    const walkHtml = renderToStaticMarkup(React.createElement(OtterFrameByFrameWalker));
    expect(walkHtml).toContain('data-testid="mortech-walk-frame-viewport"');
    expect(walkHtml).toContain('data-testid="mortech-walk-step-puffs"');
    expect(walkHtml).toContain('data-testid="mortech-walk-sprite-sheet"');
    expect(walkHtml).toContain('data-walk-frames="16"');
    expect(walkHtml).toContain(MOR_TECH_OTTER_WALK_SHEET_SRC);
    expect(walkHtml).toContain('width:1600%');
    expect(EMOJI_RE.test(walkHtml)).toBe(false);
  });

  it('deforms body neck, 3D spherical head, limbs, and tail continuously via WebGL2 Live2D solvers', () => {
    const baseKin = sampleOtterKinematics(0, false, false);
    const neutralKin = {
      ...baseKin,
      rootRotateDeg: 0,
      rootY: 0,
      rootScaleX: 1,
      rootScaleY: 1,
      legsScaleX: 1,
      legsScaleY: 1,
      waistRotateDeg: 0,
      waistY: 0,
      bodyScaleX: 1,
      bodyScaleY: 1,
      armRightRotateDeg: 0,
      armRightX: 0,
      armRightY: 0,
      pawRightRotateDeg: 0,
      armLeftRotateDeg: 0,
      armLeftX: 0,
      armLeftY: 0,
      clipboardWristDeg: 0,
      headRotateZ: 0,
      headRotateY: 0,
      headRotateX: 0,
      headY: 0,
      browLiftY: 0,
      cheekSmileLift: 0,
    };
    const silentLip = sampleOtterLipSync(0, false);

    // 1. Zero-distortion identity at rest on both skull (z=0) and muzzle (z=+4) depth layers
    const [h0x, h0y] = deformHeadMeshVertex(155, 122, neutralKin, silentLip, 0);
    const [m0x, m0y] = deformHeadMeshVertex(155, 122, neutralKin, silentLip, 4);
    expect(Math.abs(h0x - 155)).toBeLessThan(1e-4);
    expect(Math.abs(h0y - 122)).toBeLessThan(1e-4);
    expect(Math.abs(m0x - 155)).toBeLessThan(1e-4);
    expect(Math.abs(m0y - 122)).toBeLessThan(1e-4);

    // 2. True 3D spherical projection: nose center shifts further than outer cheek under yaw
    const yawKin = { ...neutralKin, headRotateY: 12 };
    const [noseYawX] = deformHeadMeshVertex(155, 122, yawKin, silentLip, 4);
    const [cheekYawX] = deformHeadMeshVertex(72, 122, yawKin, silentLip, 0);
    expect(Math.abs(noseYawX - 155)).toBeGreaterThan(Math.abs(cheekYawX - 72));

    // 3. Seamless neck-to-chest skinning & firmly grounded feet
    const neckKin = { ...neutralKin, headRotateZ: 8, headRotateY: 10 };
    const [footX, footY] = deformBodyNeckVertex(155, 400, neckKin, silentLip);
    expect(Math.abs(footX - 155)).toBeLessThan(0.2);
    expect(Math.abs(footY - 400)).toBeLessThan(0.2);
    const [neckTopX] = deformBodyNeckVertex(155, 166, neckKin, silentLip);
    const [neckMidX] = deformBodyNeckVertex(155, 188, neckKin, silentLip);
    const [sternumX] = deformBodyNeckVertex(155, 210, neckKin, silentLip);
    expect(Math.abs(neckTopX - 155)).toBeGreaterThan(Math.abs(neckMidX - 155));
    expect(Math.abs(neckMidX - 155)).toBeGreaterThanOrEqual(Math.abs(sternumX - 155));

    // 4. Two-bone arm skinning: distal paw bends cleanly relative to shoulder sleeve
    const armKin = { ...neutralKin, armRightRotateDeg: 10, pawRightRotateDeg: 22 };
    const [pawX, pawY] = deformArmMeshVertex('right', 20, 125, armKin);
    const [pawRigidX, pawRigidY] = deformArmMeshVertex('right', 20, 125, {
      ...armKin,
      pawRightRotateDeg: 0,
    });
    const [shoulderX] = deformArmMeshVertex('right', 78, 188, armKin);
    const [shoulderNoWristX] = deformArmMeshVertex('right', 78, 188, {
      ...armKin,
      pawRightRotateDeg: 0,
    });
    expect(Number.isFinite(pawX)).toBe(true);
    expect(Math.hypot(pawX - pawRigidX, pawY - pawRigidY)).toBeGreaterThan(2);
    expect(Math.abs(shoulderX - shoulderNoWristX)).toBeLessThan(1e-4);
    const [clipX, clipY] = deformArmMeshVertex('left', 195, 320, {
      ...neutralKin,
      clipboardWristDeg: 14,
    });
    expect(Number.isFinite(clipX) && Number.isFinite(clipY)).toBe(true);

    // 4b. Unified seamless mesh guarantees zero neck gap, symmetrical untouched coat lapels,
    // continuous raised-arm bend, and tear-free coat skirt draping
    const neckPitchKin = { ...neutralKin, headRotateZ: 8, headRotateY: 10, headRotateX: 6 };
    const [nbx, nby] = deformBodyNeckVertex(155, 166, neckPitchKin, silentLip);
    const [nhx, nhy] = deformHeadMeshVertex(155, 166, neckPitchKin, silentLip, 0);
    expect(Math.hypot(nbx - nhx, nby - nhy)).toBeLessThan(0.5);

    const [ll0x, ll0y] = deformBodyNeckVertex(104, 186, neutralKin, silentLip);
    const [ll1x, ll1y] = deformBodyNeckVertex(104, 186, neckPitchKin, silentLip);
    const [rl0x, rl0y] = deformBodyNeckVertex(202, 186, neutralKin, silentLip);
    const [rl1x, rl1y] = deformBodyNeckVertex(202, 186, neckPitchKin, silentLip);
    expect(Math.hypot(ll1x - ll0x, ll1y - ll0y)).toBeLessThan(1e-4);
    expect(Math.hypot(rl1x - rl0x, rl1y - rl0y)).toBeLessThan(1e-4);

    const waveBodyKin = { ...neutralKin, armRightRotateDeg: 18, pawRightRotateDeg: 16 };
    const [wp0x, wp0y] = deformBodyNeckVertex(32, 134, neutralKin, silentLip);
    const [wp1x, wp1y] = deformBodyNeckVertex(32, 134, waveBodyKin, silentLip);
    const [st0x, st0y] = deformBodyNeckVertex(148, 220, neutralKin, silentLip);
    const [st1x, st1y] = deformBodyNeckVertex(148, 220, waveBodyKin, silentLip);
    expect(Math.hypot(wp1x - wp0x, wp1y - wp0y)).toBeGreaterThan(4);
    expect(Math.hypot(st1x - st0x, st1y - st0y)).toBeLessThan(1e-4);

    const waistSkirtKin = { ...neutralKin, waistRotateDeg: 8 };
    const [skAx, skAy] = deformBodyNeckVertex(106, 320, waistSkirtKin, silentLip);
    const [skBx, skBy] = deformBodyNeckVertex(110, 320, waistSkirtKin, silentLip);
    expect(Math.hypot(skBx - skAx - 4, skBy - skAy)).toBeLessThan(5);

    // 5. Tail root locked at hip (x=198) while tip (x=312) sweeps across wave phases
    const tailA = { ...neutralKin, tailWavePhase: 0.0 };
    const tailB = { ...neutralKin, tailWavePhase: 0.5 };
    const [rootAx, rootAy] = deformTailMeshVertex(198, 362, tailA);
    const [rootBx, rootBy] = deformTailMeshVertex(198, 362, tailB);
    expect(Math.hypot(rootAx - rootBx, rootAy - rootBy)).toBeLessThan(1e-4);
    const [, tipAy] = deformTailMeshVertex(312, 357, tailA);
    const [, tipBy] = deformTailMeshVertex(312, 357, tailB);
    expect(Math.abs(tipAy - tipBy)).toBeGreaterThan(20);

    // 6. Strict source guards: zero preserve-3d and zero Unicode emojis in mascot engine/component
    const webglSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/utils/otterLive2DWebGL.ts'),
      'utf8',
    );
    const rigSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/components/DoctorOtterLiveRig.tsx'),
      'utf8',
    );
    expect(webglSrc).toContain('withRigVersion');
    expect(webglSrc).not.toContain('-pow(');
    expect(webglSrc).not.toContain('preserve-3d');
    expect(rigSrc).not.toContain('preserve-3d');
    expect(EMOJI_RE.test(webglSrc)).toBe(false);
    expect(EMOJI_RE.test(rigSrc)).toBe(false);
  });

  it('drives smooth peek-a-boo rise, multi-pose detective search, crossed-arms X shake, and empty chart shrug in not-found-peekaboo mode', () => {
    const seenPhases = new Set<string>();
    const seenPoses = new Set<string>();
    let maxPeekOffset = 0;
    for (let t = 0; t < OTTER_NOT_FOUND_LOOP_SEC; t += 0.1) {
      const f = sampleOtterNotFoundKinematics(t, true);
      seenPhases.add(f.notFoundPhase);
      seenPoses.add(f.activeNotFoundPose);
      maxPeekOffset = Math.max(maxPeekOffset, f.peekOffsetPct);
      expect(Number.isFinite(f.peekOffsetPct)).toBe(true);
      expect(Number.isFinite(f.peekScale)).toBe(true);
      expect(Number.isFinite(f.squashX)).toBe(true);
      expect(Number.isFinite(f.squashY)).toBe(true);
    }
    for (const phase of OTTER_NOT_FOUND_PHASES) {
      expect(seenPhases.has(phase)).toBe(true);
    }
    expect(seenPoses.has('search')).toBe(true);
    expect(seenPoses.has('cross-x')).toBe(true);
    expect(seenPoses.has('empty-chart')).toBe(true);
    // Never hides into a blank box (always keeps paws/ear tips peeking at <= 76%)
    expect(maxPeekOffset).toBeLessThanOrEqual(76);

    // 1. Starts peeking over ledge with gripping paws (not blank), then peers left & right
    const startPeek = sampleOtterNotFoundKinematics(0, false);
    expect(startPeek.peekOffsetPct).toBeGreaterThan(60);
    expect(startPeek.pawGripOpacity).toBeGreaterThan(0.5);
    const peerLeft = sampleOtterNotFoundKinematics(0.9, false);
    const peerRight = sampleOtterNotFoundKinematics(1.3, false);
    expect(peerLeft.notFoundPhase).toBe('peekaboo-peer');
    expect(peerLeft.peekOffsetPct).toBeGreaterThanOrEqual(40);
    expect(peerLeft.peekOffsetPct).toBeLessThanOrEqual(52);
    expect(peerRight.peekOffsetPct).toBeGreaterThanOrEqual(40);
    expect(peerRight.peekOffsetPct).toBeLessThanOrEqual(52);
    expect(peerLeft.headRotateY).toBeLessThan(-4);
    expect(peerRight.headRotateY).toBeGreaterThan(4);

    // 2. Pops up into full frame, then inspects chart with holographic Face-ID laser sweep
    expect(Math.abs(sampleOtterNotFoundKinematics(2.2, true).peekOffsetPct)).toBeLessThan(2);
    const checkClip = sampleOtterNotFoundKinematics(2.6, true);
    expect(checkClip.notFoundPhase).toBe('check-clipboard');
    expect(checkClip.activeNotFoundPose).toBe('search');
    expect(checkClip.headRotateX).toBeGreaterThan(6);
    expect(checkClip.eyeGazeY).toBeGreaterThan(1);
    expect(checkClip.clipboardSheenProgress).toBeGreaterThan(0.1);
    expect(checkClip.searchCueOpacity).toBeGreaterThan(0.5);
    expect(checkClip.holoScanProgress).toBeGreaterThan(0.1);

    // 3. Crosses arms X + unmistakable side-to-side head shake + drooped ears + crimson alert HUD
    let minYaw = Infinity;
    let maxYaw = -Infinity;
    let maxAbsPaw = 0;
    let maxCue = 0;
    let maxAlert = 0;
    for (let t = 3.55; t <= 5.3; t += 0.04) {
      const s = sampleOtterNotFoundKinematics(t, true);
      expect(s.notFoundPhase).toBe('shake-not-found');
      expect(s.activeNotFoundPose).toBe('cross-x');
      minYaw = Math.min(minYaw, s.headRotateY);
      maxYaw = Math.max(maxYaw, s.headRotateY);
      maxAbsPaw = Math.max(maxAbsPaw, Math.abs(s.pawRightRotateDeg));
      maxCue = Math.max(maxCue, s.notFoundCueOpacity);
      maxAlert = Math.max(maxAlert, s.holoAlertIntensity);
      expect(s.earLeftDeg).toBeLessThan(-8);
      expect(s.earRightDeg).toBeLessThan(-8);
    }
    expect(minYaw).toBeLessThan(-10);
    expect(maxYaw).toBeGreaterThan(10);
    expect(maxAbsPaw).toBeGreaterThan(10);
    expect(maxCue).toBeGreaterThan(0.5);
    expect(maxAlert).toBeGreaterThan(0.5);

    // 4. Holds out empty red-X patient chart in apologetic shrug, then dips back to peek-ready
    const holdChart = sampleOtterNotFoundKinematics(6.5, true);
    expect(holdChart.notFoundPhase).toBe('apologetic-hold');
    expect(holdChart.activeNotFoundPose).toBe('empty-chart');
    expect(holdChart.holoAlertIntensity).toBeGreaterThan(0.5);
    const endTuck = sampleOtterNotFoundKinematics(8.7, false);
    expect(endTuck.peekOffsetPct).toBeGreaterThan(60);
    expect(endTuck.pawGripOpacity).toBeGreaterThan(0.5);

    // 5. SSR render contracts for multi-pose not-found-peekaboo mode
    const peekRigHtml = renderToStaticMarkup(
      React.createElement(DoctorOtterLiveRig, {
        mode: 'not-found-peekaboo',
        speaking: true,
      }),
    );
    expect(peekRigHtml).toContain('data-rig-mode="not-found-peekaboo"');
    expect(peekRigHtml).toContain('data-testid="otter-rig-peek-carrier"');
    expect(peekRigHtml).toContain('translate3d(0, 72%, 0)');
    expect(peekRigHtml).toContain('data-testid="otter-not-found-pose-search"');
    expect(peekRigHtml).toContain('data-testid="otter-not-found-pose-cross"');
    expect(peekRigHtml).toContain('data-testid="otter-not-found-pose-chart"');
    expect(peekRigHtml).toContain('data-testid="otter-not-found-holo-scanner"');
    expect(peekRigHtml).toContain('data-testid="otter-not-found-search-cue"');
    expect(peekRigHtml).toContain('data-testid="otter-not-found-cross-cue"');
    expect(peekRigHtml).toContain('data-testid="otter-not-found-grip-paws"');
    expect(peekRigHtml).toContain('data-testid="otter-not-found-status-pill"');
    expect(peekRigHtml).not.toContain('preserve-3d');
    expect(EMOJI_RE.test(peekRigHtml)).toBe(false);
  });
});

