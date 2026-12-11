import React, { memo, useEffect, useId, useRef } from 'react';

export const OTTER_RIG_TAIL_SRC = '/mascot/rig/otter-rig-tail.png';
export const OTTER_RIG_BODY_SRC = '/mascot/rig/otter-rig-body.png';
export const OTTER_RIG_ARM_RIGHT_SRC = '/mascot/rig/otter-rig-arm-right.png';
export const OTTER_RIG_ARM_LEFT_SRC = '/mascot/rig/otter-rig-arm-left.png';
export const OTTER_RIG_HEAD_SRC = '/mascot/rig/otter-rig-head.png';
export const OTTER_RIG_HEAD_TALK_SRC = '/mascot/rig/otter-rig-head-talk.png';
export const OTTER_RIG_HEAD_BLINK_SRC = '/mascot/rig/otter-rig-head-blink.png';
export const OTTER_RIG_JAW_SRC = '/mascot/rig/otter-rig-jaw.png';

export const OTTER_RIG_TARGET_FPS = 60;

/** Exact anatomical joint pivot origins calibrated to the 318x420 rig canvas. */
export const OTTER_RIG_PIVOTS = {
  root: '50% 95%',
  tail: '69.18% 84.52%',
  body: '50% 72%',
  armRight: '24.53% 44.76%',
  armLeft: '64.78% 48.57%',
  head: '49.69% 40.95%',
  jaw: '48.74% 35.0%',
} as const;

export interface OtterLipSyncFrame {
  jawOpen: number;
  mouthWidth: number;
  lipRound: number;
  tongueLift: number;
  cheekLift: number;
  noseTwitch: number;
  whiskerFlex: number;
  mouthOpacity: number;
  teethOpacity: number;
}

export interface OtterKinematicsFrame {
  rootRotateDeg: number;
  rootY: number;
  rootScaleX: number;
  rootScaleY: number;
  bodyScaleX: number;
  bodyScaleY: number;
  tailRotateDeg: number;
  tailScaleX: number;
  armRightRotateDeg: number;
  armRightY: number;
  armLeftRotateDeg: number;
  armLeftY: number;
  headRotateZ: number;
  headRotateY: number;
  headRotateX: number;
  headY: number;
  blinkOpacity: number;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Pure 60 FPS continuous multi-phoneme lip-sync synthesizer.
 * Produces fluid jaw drop, vowel width (`AA`/`EE`/`OO`), tongue lift, teeth glint,
 * and secondary muzzle whisker bounce with natural phrase pauses.
 */
export function sampleOtterLipSync(timeSec: number, speaking: boolean): OtterLipSyncFrame {
  if (!speaking) {
    return {
      jawOpen: 0,
      mouthWidth: 1,
      lipRound: 0,
      tongueLift: 0,
      cheekLift: 0,
      noseTwitch: 0,
      whiskerFlex: 0,
      mouthOpacity: 0,
      teethOpacity: 0,
    };
  }

  const t = Math.max(0, timeSec);
  // Natural 4.2s spoken sentence cycle with smooth inter-phrase breath windows
  const cycle = t % 4.2;
  let phraseGate = 1.0;
  if (cycle > 1.72 && cycle < 2.08) {
    // Brief comma breath pause
    const d = Math.abs(cycle - 1.9) / 0.18;
    phraseGate = 0.08 + 0.92 * smoothstep(0.35, 1.0, d);
  } else if (cycle > 3.78) {
    // End-of-sentence closure before next phrase
    phraseGate = smoothstep(4.12, 3.8, cycle);
  }

  // Layered speech syllable carriers (~3.8 Hz primary syllables + ~6.1 Hz consonant articulation)
  const sylA = 0.5 + 0.5 * Math.sin(t * Math.PI * 2 * 3.75);
  const sylB = 0.5 + 0.5 * Math.sin(t * Math.PI * 2 * 2.35 + 1.15);
  const consCut = smoothstep(0.12, 0.95, 0.52 + 0.48 * Math.cos(t * Math.PI * 2 * 6.05 + 0.4));

  const rawOpen = (0.18 + 0.52 * sylA + 0.3 * sylB) * (0.38 + 0.62 * consCut) * phraseGate;
  const jawOpen = clamp01(rawOpen);

  // Smooth phoneme shape drift across AA (wide open), EE (smiling stretch), and OO (rounded)
  const vowelWave = Math.sin(t * Math.PI * 2 * 1.35 + 0.4);
  const roundWave = Math.max(0, Math.sin(t * Math.PI * 2 * 0.95 + 2.1));
  const lipRound = clamp01(roundWave * 0.85 * (0.4 + 0.6 * jawOpen));
  const mouthWidth = Math.max(0.68, Math.min(1.24, 1.0 + 0.22 * vowelWave - 0.3 * lipRound));
  const tongueLift = clamp01(0.28 + 0.48 * Math.max(0, Math.sin(t * Math.PI * 2 * 3.1 + 0.8)) * jawOpen);
  const cheekLift = clamp01(0.22 + 0.45 * jawOpen * (1.0 - lipRound * 0.5));
  const noseTwitch = Math.sin(t * Math.PI * 2 * 2.9) * (0.28 + 0.72 * jawOpen);
  const whiskerFlex = Math.sin(t * Math.PI * 2 * 3.75 - 0.35) * (0.32 + 0.68 * jawOpen);

  const mouthOpacity = smoothstep(0.03, 0.14, jawOpen);
  const teethOpacity = clamp01(smoothstep(0.24, 0.55, jawOpen) * smoothstep(0.86, 1.12, mouthWidth));

  return {
    jawOpen,
    mouthWidth,
    lipRound,
    tongueLift,
    cheekLift,
    noseTwitch,
    whiskerFlex,
    mouthOpacity,
    teethOpacity,
  };
}

/**
 * Pure 60 FPS hierarchical joint kinematics solver for breathing, waving, clipboard weight,
 * muscular tail swish, conversational head nods/tilts, and organic eyelid blinks.
 */
export function sampleOtterKinematics(
  timeSec: number,
  speaking: boolean,
  energetic: boolean,
): OtterKinematicsFrame {
  const t = Math.max(0, timeSec);
  const tau = Math.PI * 2;
  const lip = sampleOtterLipSync(t, speaking);

  // 1. Root posture sway & lively idle bounce
  const rootFreq = energetic ? 0.46 : 0.36;
  const rootWave = Math.sin(t * tau * rootFreq);
  const rootRotateDeg = rootWave * (energetic ? 2.1 : 1.3);
  const rootY =
    (Math.sin(t * tau * rootFreq * 2.0 + 0.3) - 1.0) * (energetic ? 2.6 : 1.4) -
    lip.jawOpen * 1.1;
  const rootSquash = Math.sin(t * tau * rootFreq * 2.0) * (energetic ? 0.012 : 0.006);
  const rootScaleX = 1 + rootSquash;
  const rootScaleY = 1 - rootSquash;

  // 2. Smooth physiological ribcage breathing
  const breath = 0.5 + 0.5 * Math.sin(t * tau * 0.42);
  const bodyScaleX = 1 + breath * 0.014;
  const bodyScaleY = 1 + breath * 0.022;

  // 3. Muscular river-otter tail fluid multi-harmonic swish
  const tailFreq = energetic ? 0.85 : 0.64;
  const tailRotateDeg =
    Math.sin(t * tau * tailFreq) * (energetic ? 12.5 : 9.0) +
    Math.sin(t * tau * tailFreq * 2.0 + 0.85) * 3.8 +
    1.5;
  const tailScaleX = 1 + Math.cos(t * tau * tailFreq) * 0.025;

  // 4. Right arm friendly wave with smooth wrist/shoulder follow-through cadence
  const waveFreq = energetic ? 1.12 : 0.82;
  const armRightRotateDeg =
    Math.sin(t * tau * waveFreq) * (energetic ? 15.5 : 11.5) +
    Math.sin(t * tau * waveFreq * 2.0 - 0.55) * 2.6 +
    1.5;
  const armRightY = -Math.abs(Math.sin(t * tau * waveFreq)) * (energetic ? 2.2 : 1.2);

  // 5. Left arm cradling clinical patient-record clipboard with subtle weight counterbalance
  const armLeftRotateDeg =
    Math.sin(t * tau * (energetic ? 0.65 : 0.5) + 1.4) * (energetic ? 4.2 : 2.8) - 1.0;
  const armLeftY = Math.sin(t * tau * 0.42 - 0.6) * 1.5;

  // 6. Head conversational nods, tilts, perspective turn + subtle speech accent bob
  const headFreq = energetic ? 0.44 : 0.34;
  const headRotateZ = Math.sin(t * tau * headFreq) * (energetic ? 5.2 : 3.6);
  const headRotateY = Math.sin(t * tau * headFreq * 0.85 + 0.9) * (energetic ? 8.2 : 5.5);
  const headRotateX =
    Math.sin(t * tau * (headFreq * 1.45) + 0.4) * (speaking ? 4.5 : 2.2) +
    lip.jawOpen * 2.8;
  const headY =
    Math.sin(t * tau * 0.42 - 0.4) * 1.4 + (speaking ? lip.jawOpen * 2.2 : 0);

  // 7. Organic quick 130ms anime blinks (single & double blink cadence over 3.8s loop)
  const bCycle = t % 3.8;
  const blinkAt = (center: number, dur = 0.14): number => {
    const dist = Math.abs(bCycle - center);
    if (dist > dur) return 0;
    return smoothstep(dur, 0.018, dist);
  };
  const blinkOpacity = Math.max(blinkAt(1.55, 0.14), blinkAt(3.15, 0.13), blinkAt(3.42, 0.12));

  return {
    rootRotateDeg,
    rootY,
    rootScaleX,
    rootScaleY,
    bodyScaleX,
    bodyScaleY,
    tailRotateDeg,
    tailScaleX,
    armRightRotateDeg,
    armRightY,
    armLeftRotateDeg,
    armLeftY,
    headRotateZ,
    headRotateY,
    headRotateX,
    headY,
    blinkOpacity,
  };
}

/**
 * Computes crisp 318x420 SVG path strings for the 60 FPS multi-phoneme otter mouth cavity,
 * internal upper lip cast shadow, sculpted coral-pink tongue, and tiny upper teeth glint.
 */
export function buildOtterMouthSvgGeometry(frame: OtterLipSyncFrame) {
  // Calibrated exactly to warped realistic otter nose philtrum (cx=154.5, cy=144.8 on 318x420 canvas)
  const mcx = 154.5;
  const mcy = 144.8;
  const halfW = 17.5 * frame.mouthWidth * (1 - 0.34 * frame.lipRound);
  const dropH = 3.2 + 15.8 * frame.jawOpen;
  const curveLift = 1.8;

  const samplePt = (u: number, isLower: boolean): [number, number] => {
    const x = mcx + u * halfW;
    if (!isLower) {
      const y = mcy - curveLift * (1 - u * u) + 1.35 * Math.abs(u) * (1 - frame.lipRound * 0.4);
      return [x, y];
    }
    const y = mcy + dropH * Math.pow(Math.max(0, 1 - u * u), 0.72);
    return [x, y];
  };

  const upperPts: string[] = [];
  for (let i = 0; i <= 8; i += 1) {
    const u = -1 + (2 * i) / 8;
    const [x, y] = samplePt(u, false);
    upperPts.push(`${i === 0 ? 'M' : 'L'} ${x.toFixed(2)} ${y.toFixed(2)}`);
  }
  const lowerPts: string[] = [];
  for (let i = 8; i >= 0; i -= 1) {
    const u = -1 + (2 * i) / 8;
    const [x, y] = samplePt(u, true);
    lowerPts.push(`L ${x.toFixed(2)} ${y.toFixed(2)}`);
  }
  const cavityD = `${upperPts.join(' ')} ${lowerPts.join(' ')} Z`;

  // Sculpted coral-pink tongue rising naturally inside lower mouth bowl
  const tw = Math.max(4, halfW * 0.72);
  const tTop = mcy + dropH * (0.45 - 0.14 * frame.tongueLift);
  const tBot = mcy + dropH * 1.18;
  const tongueD = `M ${(mcx - tw).toFixed(2)} ${tBot.toFixed(2)} Q ${mcx.toFixed(2)} ${tTop.toFixed(2)} ${(mcx + tw).toFixed(2)} ${tBot.toFixed(2)} Z`;

  // Tiny upper otter teeth glint centered behind top lip arch
  const teethW = Math.max(3, halfW * 0.44);
  const teethTop = mcy - 0.8;
  const teethBot = mcy + Math.min(2.6, dropH * 0.28);
  const teethD = `M ${(mcx - teethW).toFixed(2)} ${teethTop.toFixed(2)} L ${(mcx + teethW).toFixed(2)} ${teethTop.toFixed(2)} Q ${(mcx + teethW).toFixed(2)} ${teethBot.toFixed(2)} ${(mcx + teethW - 1.5).toFixed(2)} ${teethBot.toFixed(2)} L ${(mcx - teethW + 1.5).toFixed(2)} ${teethBot.toFixed(2)} Q ${(mcx - teethW).toFixed(2)} ${teethBot.toFixed(2)} ${(mcx - teethW).toFixed(2)} ${teethTop.toFixed(2)} Z`;

  // Upper shadow contour beneath top lip
  const shadowBot = mcy + Math.min(4.2, dropH * 0.42);
  const shadowD = `M ${(mcx - halfW).toFixed(2)} ${(mcy - 2).toFixed(2)} L ${(mcx + halfW).toFixed(2)} ${(mcy - 2).toFixed(2)} Q ${mcx.toFixed(2)} ${shadowBot.toFixed(2)} ${(mcx - halfW).toFixed(2)} ${(mcy - 2).toFixed(2)} Z`;

  return { cavityD, tongueD, teethD, shadowD };
}

export interface DoctorOtterLiveRigProps {
  /** Enables true 60 FPS multi-phoneme lip-sync and expressive speaking head nods. */
  speaking?: boolean;
  /** Amplifies gesture arc and bounce amplitude for the full-screen welcome showcase. */
  energetic?: boolean;
  /** Optional `data-testid` applied to the speaking mouth layer (used by welcome intro tests). */
  mouthTestId?: string;
  /** Optional accessible alt text on the base character frame. */
  altText?: string;
  /** Additional classes applied to the root rig wrapper. */
  className?: string;
}

/**
 * True 60 FPS Articulated 3D Sea Otter Puppet Rig for Doctor Nong MorTech.
 * Combines realistic river-otter anatomy (sleek low-tucked ears, wet shield nose,
 * muscular tapered tail, silky spring-animated whiskers, and articulated furry chin jaw)
 * with a zero-re-render requestAnimationFrame physics and multi-phoneme lip-sync engine
 * inside flat 2D z-ordered stacking (zero Z-buffer clipping).
 */
export const DoctorOtterLiveRig = memo(function DoctorOtterLiveRig({
  speaking = false,
  energetic = false,
  mouthTestId = 'otter-rig-mouth-layer',
  altText = 'น้องหมอเทค คุณหมอนากทะเล 3 มิติ',
  className = '',
}: DoctorOtterLiveRigProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const clipId = `otterMouthClip-${uid}`;
  const gradCavityId = `otterCavityGrad-${uid}`;
  const gradTongueId = `otterTongueGrad-${uid}`;

  const rootRef = useRef<HTMLDivElement | null>(null);
  const tailRef = useRef<HTMLImageElement | null>(null);
  const armRightRef = useRef<HTMLImageElement | null>(null);
  const bodyRef = useRef<HTMLImageElement | null>(null);
  const armLeftRef = useRef<HTMLImageElement | null>(null);
  const headRef = useRef<HTMLDivElement | null>(null);
  const jawRef = useRef<HTMLImageElement | null>(null);
  const whiskersLeftRef = useRef<SVGGElement | null>(null);
  const whiskersRightRef = useRef<SVGGElement | null>(null);
  const blinkRef = useRef<HTMLImageElement | null>(null);
  const mouthSvgRef = useRef<SVGSVGElement | null>(null);
  const mouthClipPathRef = useRef<SVGPathElement | null>(null);
  const mouthCavityPathRef = useRef<SVGPathElement | null>(null);
  const mouthShadowPathRef = useRef<SVGPathElement | null>(null);
  const tonguePathRef = useRef<SVGPathElement | null>(null);
  const teethPathRef = useRef<SVGPathElement | null>(null);

  // Representative SSR frame when speaking so static HTML tests & initial paint render crisp mouth paths
  const initialLip = sampleOtterLipSync(speaking ? 0.34 : 0, speaking);
  const initialGeom = buildOtterMouthSvgGeometry(initialLip);

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      typeof window.requestAnimationFrame !== 'function'
    ) {
      return;
    }

    let rafId = 0;
    const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();

    const stepFrame = (nowMs: number) => {
      if (typeof document !== 'undefined' && document.hidden) {
        rafId = window.requestAnimationFrame(stepFrame);
        return;
      }

      const t = (nowMs - startMs) / 1000;
      const kin = sampleOtterKinematics(t, speaking, energetic);
      const lip = sampleOtterLipSync(t, speaking);

      const toPctY = (rigUnits: number) => `${((rigUnits / 420) * 100).toFixed(3)}%`;

      if (rootRef.current) {
        rootRef.current.style.transform = `translate3d(0, ${toPctY(kin.rootY)}, 0) rotate(${kin.rootRotateDeg.toFixed(3)}deg) scale(${kin.rootScaleX.toFixed(4)}, ${kin.rootScaleY.toFixed(4)})`;
      }
      if (tailRef.current) {
        tailRef.current.style.transform = `rotate(${kin.tailRotateDeg.toFixed(2)}deg) scaleX(${kin.tailScaleX.toFixed(4)})`;
      }
      if (armRightRef.current) {
        armRightRef.current.style.transform = `translate3d(0, ${toPctY(kin.armRightY)}, 0) rotate(${kin.armRightRotateDeg.toFixed(2)}deg)`;
      }
      if (bodyRef.current) {
        bodyRef.current.style.transform = `scale(${kin.bodyScaleX.toFixed(4)}, ${kin.bodyScaleY.toFixed(4)})`;
      }
      if (armLeftRef.current) {
        armLeftRef.current.style.transform = `translate3d(0, ${toPctY(kin.armLeftY)}, 0) rotate(${kin.armLeftRotateDeg.toFixed(2)}deg)`;
      }
      if (headRef.current) {
        headRef.current.style.transform = `perspective(900px) translate3d(0, ${toPctY(kin.headY)}, 0) rotateZ(${kin.headRotateZ.toFixed(2)}deg) rotateY(${kin.headRotateY.toFixed(2)}deg) rotateX(${kin.headRotateX.toFixed(2)}deg)`;
      }
      if (jawRef.current) {
        const jawDropUnits = lip.jawOpen * 10.2;
        const jawScaleY = 1 - lip.jawOpen * 0.04;
        jawRef.current.style.transform = `translate3d(0, ${toPctY(jawDropUnits)}, 0) scaleY(${jawScaleY.toFixed(4)})`;
      }

      // Secondary spring motion on otter whiskers coupled to jaw flexion & head sway
      const whAngle =
        lip.whiskerFlex * (speaking ? 4.2 : 1.4) + Math.sin(t * 2.6) * 1.4;
      const whLift = -lip.cheekLift * 1.3;
      if (whiskersLeftRef.current) {
        whiskersLeftRef.current.setAttribute(
          'transform',
          `translate(0, ${whLift.toFixed(2)}) rotate(${(-whAngle).toFixed(2)}, 131, 134)`,
        );
      }
      if (whiskersRightRef.current) {
        whiskersRightRef.current.setAttribute(
          'transform',
          `translate(0, ${whLift.toFixed(2)}) rotate(${whAngle.toFixed(2)}, 179, 136)`,
        );
      }

      if (blinkRef.current) {
        blinkRef.current.style.opacity = kin.blinkOpacity.toFixed(3);
      }

      if (speaking && mouthSvgRef.current) {
        mouthSvgRef.current.style.opacity = lip.mouthOpacity.toFixed(3);
        if (lip.mouthOpacity > 0.01) {
          const geom = buildOtterMouthSvgGeometry(lip);
          mouthClipPathRef.current?.setAttribute('d', geom.cavityD);
          mouthCavityPathRef.current?.setAttribute('d', geom.cavityD);
          mouthShadowPathRef.current?.setAttribute('d', geom.shadowD);
          tonguePathRef.current?.setAttribute('d', geom.tongueD);
          if (teethPathRef.current) {
            teethPathRef.current.setAttribute('d', geom.teethD);
            teethPathRef.current.style.opacity = lip.teethOpacity.toFixed(3);
          }
        }
      }

      rafId = window.requestAnimationFrame(stepFrame);
    };

    rafId = window.requestAnimationFrame(stepFrame);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [speaking, energetic]);

  return (
    <div
      data-testid="doctor-otter-live-rig"
      data-rig-speaking={speaking ? 'true' : 'false'}
      data-rig-fps="60"
      className={`relative h-full w-full select-none pointer-events-none ${className}`}
    >
      {/* Root Skeletal Container: flat 2D stacking prevents Z-buffer clipping over head/mouth */}
      <div
        ref={rootRef}
        className="relative h-full w-full"
        style={{
          isolation: 'isolate',
          transformOrigin: OTTER_RIG_PIVOTS.root,
          willChange: 'transform',
        }}
      >
        {/* Layer 1 (Back): Long Tapered Muscular River-Otter Tail */}
        <img
          ref={tailRef}
          data-testid="otter-rig-tail"
          src={OTTER_RIG_TAIL_SRC}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="pointer-events-none absolute inset-0 z-[1] h-full w-full select-none object-contain object-bottom"
          style={{
            transformOrigin: OTTER_RIG_PIVOTS.tail,
            willChange: 'transform',
          }}
        />

        {/* Layer 2 (Back-Socket): Right Waving Arm Pivoting Cleanly Behind Lapel Shoulder */}
        <img
          ref={armRightRef}
          data-testid="otter-rig-arm-right"
          src={OTTER_RIG_ARM_RIGHT_SRC}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="pointer-events-none absolute inset-0 z-[2] h-full w-full select-none object-contain object-bottom"
          style={{
            transformOrigin: OTTER_RIG_PIVOTS.armRight,
            willChange: 'transform',
          }}
        />

        {/* Layer 3 (Mid): Clean Doctor Torso (Scrubs + White Lab Coat + Stethoscope + Legs) */}
        <img
          ref={bodyRef}
          data-testid="otter-rig-body"
          src={OTTER_RIG_BODY_SRC}
          alt={altText}
          draggable={false}
          className="pointer-events-none absolute inset-0 z-[3] h-full w-full select-none object-contain object-bottom"
          style={{
            transformOrigin: OTTER_RIG_PIVOTS.body,
            willChange: 'transform',
          }}
        />

        {/* Layer 4 (Front): Left Forearm + Patient-Record Clipboard Counter-Gesture */}
        <img
          ref={armLeftRef}
          data-testid="otter-rig-arm-left"
          src={OTTER_RIG_ARM_LEFT_SRC}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="pointer-events-none absolute inset-0 z-[4] h-full w-full select-none object-contain object-bottom"
          style={{
            transformOrigin: OTTER_RIG_PIVOTS.armLeft,
            willChange: 'transform',
          }}
        />

        {/* Layer 5 (Top Child): Realistic Otter Head + 60FPS Jaw + Multi-Phoneme Mouth + Whiskers + Blink */}
        <div
          ref={headRef}
          data-testid="otter-rig-head"
          className="pointer-events-none absolute inset-0 z-[5]"
          style={{
            transformOrigin: OTTER_RIG_PIVOTS.head,
            willChange: 'transform',
          }}
        >
          {/* 5a: Realistic Streamlined Otter Head (Low Ears, Wet Shield Nose, Muzzle Pores) */}
          <img
            src={OTTER_RIG_HEAD_SRC}
            alt=""
            aria-hidden="true"
            draggable={false}
            className="pointer-events-none relative z-[1] h-full w-full select-none object-contain object-bottom"
          />

          {/* 5b: True 60 FPS Multi-Phoneme SVG Mouth Cavity (Between Upper Muzzle & Dropping Jaw) */}
          {speaking && (
            <svg
              ref={mouthSvgRef}
              data-testid={mouthTestId}
              viewBox="0 0 318 420"
              preserveAspectRatio="xMidYMax meet"
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-[2] h-full w-full select-none"
              style={{ opacity: initialLip.mouthOpacity }}
            >
              <defs>
                <clipPath id={clipId}>
                  <path ref={mouthClipPathRef} d={initialGeom.cavityD} />
                </clipPath>
                <radialGradient id={gradCavityId} cx="50%" cy="35%" r="65%">
                  <stop offset="0%" stopColor="#3B0D16" />
                  <stop offset="65%" stopColor="#5E1623" />
                  <stop offset="100%" stopColor="#7C2030" />
                </radialGradient>
                <linearGradient id={gradTongueId} x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor="#F28A98" />
                  <stop offset="100%" stopColor="#C84E60" />
                </linearGradient>
              </defs>
              <path
                ref={mouthCavityPathRef}
                d={initialGeom.cavityD}
                fill={`url(#${gradCavityId})`}
                stroke="#2A110F"
                strokeWidth="1.2"
                strokeLinejoin="round"
              />
              <g clipPath={`url(#${clipId})`}>
                <path
                  ref={mouthShadowPathRef}
                  d={initialGeom.shadowD}
                  fill="rgba(18, 4, 8, 0.56)"
                />
                <path
                  ref={tonguePathRef}
                  d={initialGeom.tongueD}
                  fill={`url(#${gradTongueId})`}
                />
                <path
                  ref={teethPathRef}
                  d={initialGeom.teethD}
                  fill="#FCF5EC"
                  style={{ opacity: initialLip.teethOpacity }}
                />
              </g>
            </svg>
          )}

          {/* 5c: Articulated Furry Lower Chin Dropping at 60 FPS Synced With Phonemes */}
          <img
            ref={jawRef}
            data-testid="otter-rig-jaw"
            src={OTTER_RIG_JAW_SRC}
            alt=""
            aria-hidden="true"
            draggable={false}
            className="pointer-events-none absolute inset-0 z-[3] h-full w-full select-none object-contain object-bottom"
            style={{
              transformOrigin: OTTER_RIG_PIVOTS.jaw,
              willChange: 'transform',
            }}
          />

          {/* 5d: Live 60 FPS Spring-Animated Silky White River-Otter Whiskers */}
          <svg
            data-testid="otter-rig-whiskers"
            viewBox="0 0 318 420"
            preserveAspectRatio="xMidYMax meet"
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-[4] h-full w-full select-none overflow-visible"
          >
            <g ref={whiskersLeftRef} fill="none" strokeLinecap="round">
              <path d="M 131 129 Q 103 122 68 126" stroke="#FAF6EE" strokeOpacity="0.88" strokeWidth="1.35" />
              <path d="M 129 132 Q 96 131 59 139" stroke="#FAF6EE" strokeOpacity="0.92" strokeWidth="1.45" />
              <path d="M 127 135 Q 96 141 62 152" stroke="#F8F2E6" strokeOpacity="0.86" strokeWidth="1.3" />
              <path d="M 131 138 Q 102 147 73 161" stroke="#F6EFE2" strokeOpacity="0.78" strokeWidth="1.15" />
              <path d="M 134 140 Q 109 152 86 167" stroke="#F4ECDE" strokeOpacity="0.68" strokeWidth="1.0" />
            </g>
            <g ref={whiskersRightRef} fill="none" strokeLinecap="round">
              <path d="M 177 131 Q 206 124 242 128" stroke="#FAF6EE" strokeOpacity="0.88" strokeWidth="1.35" />
              <path d="M 180 134 Q 213 134 250 143" stroke="#FAF6EE" strokeOpacity="0.92" strokeWidth="1.45" />
              <path d="M 182 137 Q 214 143 248 156" stroke="#F8F2E6" strokeOpacity="0.86" strokeWidth="1.3" />
              <path d="M 179 140 Q 208 149 239 163" stroke="#F6EFE2" strokeOpacity="0.78" strokeWidth="1.15" />
              <path d="M 175 142 Q 202 154 226 169" stroke="#F4ECDE" strokeOpacity="0.68" strokeWidth="1.0" />
            </g>
          </svg>

          {/* 5e: Organic 60 FPS Eyelid Blink Overlay (Upper Eyes Only) */}
          <img
            ref={blinkRef}
            data-testid="otter-rig-blink-layer"
            src={OTTER_RIG_HEAD_BLINK_SRC}
            alt=""
            aria-hidden="true"
            draggable={false}
            className="pointer-events-none absolute inset-0 z-[5] h-full w-full select-none object-contain object-bottom"
            style={{ opacity: 0 }}
          />
        </div>
      </div>
    </div>
  );
});

export default DoctorOtterLiveRig;
