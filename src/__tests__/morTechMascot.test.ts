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
  MorTechMascot,
  computeMascotPatrolBounds,
  computeSpeechBubbleLayout,
  getMorTechMascotMessages,
  type MorTechMascotMode,
} from '../components/MorTechMascot';
import { DrTechCareMascot } from '../components/DrTechCareMascot';
import {
  DoctorOtterLiveRig,
  OTTER_RIG_JAW_SRC,
  OTTER_RIG_TARGET_FPS,
  OTTER_VFX_FRAME_SRCS,
  buildOtterMouthSvgGeometry,
  sampleOtterFramePlayback,
  sampleOtterKinematics,
  sampleOtterLipSync,
} from '../components/DoctorOtterLiveRig';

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
      MOR_TECH_OTTER_3D_TALKING_SRC,
      MOR_TECH_OTTER_3D_WAI_SRC,
      MOR_TECH_OTTER_3D_CHEER_SRC,
      MOR_TECH_OTTER_3D_HEART_SRC,
      '/mascot/rig/otter-rig-tail.png',
      '/mascot/rig/otter-rig-body.png',
      '/mascot/rig/otter-rig-arm-right.png',
      '/mascot/rig/otter-rig-arm-left.png',
      '/mascot/rig/otter-rig-head.png',
      '/mascot/rig/otter-rig-head-talk.png',
      '/mascot/rig/otter-rig-head-blink.png',
      '/mascot/rig/otter-rig-jaw.png',
      ...OTTER_VFX_FRAME_SRCS,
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

  it('drives true 60 FPS multi-phoneme lip-sync, whisker spring physics, and articulated jaw in DoctorOtterLiveRig', () => {
    expect(OTTER_RIG_TARGET_FPS).toBe(60);
    expect(OTTER_RIG_JAW_SRC).toBe('/mascot/rig/otter-rig-jaw.png');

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

    const rigHtml = renderToStaticMarkup(
      React.createElement(DoctorOtterLiveRig, {
        speaking: true,
        energetic: true,
        mouthTestId: 'test-rig-mouth',
      }),
    );
    expect(rigHtml).toContain('data-rig-fps="60"');
    expect(rigHtml).toContain('data-rig-mode="frame-by-frame"');
    expect(rigHtml).toContain('data-testid="otter-vfx-frame-stage"');
    expect(rigHtml).toContain('data-testid="test-rig-mouth"');
    expect(rigHtml).toContain('data-testid="otter-rig-jaw"');
    for (let i = 0; i < 5; i++) {
      expect(rigHtml).toContain(`data-testid="otter-vfx-frame-${i}"`);
      expect(rigHtml).toContain(`/mascot/frames/otter-vfx-f${i}.png`);
    }
    // Zero flat 2D vector SVG overlays over the photorealistic river-otter frames
    expect(rigHtml).not.toContain('<svg');
    expect(EMOJI_RE.test(rigHtml)).toBe(false);

    // Frame-by-frame sequencer visits all 5 photorealistic frames over one full speaking cycle
    const visitedFrames = new Set<number>();
    for (let step = 0; step < 180; step++) {
      const sample = sampleOtterFramePlayback(step / 60, true, true);
      visitedFrames.add(sample.activeFrameIndex);
      const opSum = sample.frameOpacities.reduce((acc, v) => acc + v, 0);
      expect(opSum).toBeCloseTo(1, 2);
    }
    expect(visitedFrames.size).toBe(5);
  });
});

