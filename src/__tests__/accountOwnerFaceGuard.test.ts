import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { l2Normalize } from '@drtechcares/smart-biometric-core';
import {
  OWNER_GUARD_BORDERLINE_STREAK_REQUIRED,
  OWNER_GUARD_MISMATCH_STREAK_REQUIRED,
  OWNER_GUARD_NO_FACE_GRACE_MS,
  OWNER_GUARD_UNAUTHORIZED_TTS_TH,
  collectOwnerReferenceEmbeddings,
  computeOwnerGuardKeepAliveThreshold,
  computeOwnerGuardMatchThreshold,
  createInitialAccountOwnerGuardState,
  evaluateDetectedFacesAgainstOwner,
  projectRawFaceBoxToMirroredCover,
  stepAccountOwnerGuardState,
} from '../hooks/useAccountOwnerFaceGuard';
import {
  flipPatch384Horizontally,
  isNonNegativeRelu6Vector,
} from '@drtechcares/smart-biometric-core';
import type { OwnerBiometricTemplate } from '../lib/ownerBiometricLock';

const UNICODE_EMOJI_RE = /[\p{Extended_Pictographic}\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

function makeEmbedding1024(seed: number): number[] {
  const out = new Array<number>(1024);
  let s = (seed * 2654435761) >>> 0;
  for (let i = 0; i < 1024; i += 1) {
    s = (s * 1664525 + 1013904223 + i * 37) >>> 0;
    const raw = ((s % 2000) / 1000 - 1) + 0.25 * Math.sin((i + 1) * (seed * 0.19));
    out[i] = raw;
  }
  return l2Normalize(out);
}

function blendNormalized(a: readonly number[], b: readonly number[], weightA: number): number[] {
  const weightB = 1 - weightA;
  return l2Normalize(a.map((v, i) => v * weightA + b[i] * weightB));
}

describe('Continuous Account-Owner Face Guard & Biometric Exercise Lock', () => {
  const poomCenter = makeEmbedding1024(101);
  const poomLeft = blendNormalized(poomCenter, makeEmbedding1024(102), 0.78);
  const poomRight = blendNormalized(poomCenter, makeEmbedding1024(103), 0.78);
  const poomUp = blendNormalized(poomCenter, makeEmbedding1024(104), 0.8);
  const poomDown = blendNormalized(poomCenter, makeEmbedding1024(105), 0.8);
  const poomExemplar = blendNormalized(poomCenter, makeEmbedding1024(106), 0.84);
  const strangerEmbedding = makeEmbedding1024(9999);

  const poomTemplate: OwnerBiometricTemplate = {
    patientId: '5104db15-5634-45e5-ab65-f2f008a15e54',
    hn: 'HN-410382',
    fullName: 'Poom',
    biometricEngine: 'human-faceres-1024d',
    masterEmbedding: poomCenter,
    angleEmbeddings: {
      center: poomCenter,
      left: poomLeft,
      right: poomRight,
      up: poomUp,
      down: poomDown,
    },
    exemplarEmbeddings: [poomExemplar],
  };

  it('collects all exclusive owner reference embeddings (master + 5 angles + exemplars) and enforces threshold floor', () => {
    const refs = collectOwnerReferenceEmbeddings(poomTemplate);
    expect(refs.length).toBe(7);
    expect(refs.every((v) => v.length === 1024)).toBe(true);

    expect(computeOwnerGuardMatchThreshold(0.76)).toBe(0.72);
    expect(computeOwnerGuardMatchThreshold(0.72)).toBe(0.68);
    expect(computeOwnerGuardMatchThreshold(0.68)).toBe(0.66);
    expect(computeOwnerGuardMatchThreshold(0.5)).toBe(0.66);
  });

  it('keeps identityStatus === VERIFIED_OWNER and canExercise === true across frontal and angled owner poses', () => {
    const ownerEmbeddings = collectOwnerReferenceEmbeddings(poomTemplate);
    let state = createInitialAccountOwnerGuardState(1000);

    // Frontal live probe matching Poom
    const liveCenterProbe = blendNormalized(poomCenter, makeEmbedding1024(201), 0.9);
    const eval1 = evaluateDetectedFacesAgainstOwner({
      faces: [{ embedding: liveCenterProbe, embeddingDim: 1024, score: 0.96, box: { x: 0.35, y: 0.2, width: 0.25, height: 0.32 } }],
      ownerEmbeddings,
      baseMatchThreshold: 0.72,
    });
    state = stepAccountOwnerGuardState(state, { ...eval1, nowMs: 1450 });
    expect(state.identityStatus).toBe('VERIFIED_OWNER');
    expect(state.canExercise).toBe(true);
    expect(state.similarity).toBeGreaterThanOrEqual(0.85);

    // Side-tilted live probe matching Poom's stored `left` angle embedding during exercise
    const liveLeftProbe = blendNormalized(poomLeft, makeEmbedding1024(202), 0.88);
    const eval2 = evaluateDetectedFacesAgainstOwner({
      faces: [{ embedding: liveLeftProbe, embeddingDim: 1024, score: 0.91, box: { x: 0.38, y: 0.21, width: 0.24, height: 0.31 } }],
      ownerEmbeddings,
      baseMatchThreshold: 0.72,
    });
    state = stepAccountOwnerGuardState(state, { ...eval2, nowMs: 1900 });
    expect(state.identityStatus).toBe('VERIFIED_OWNER');
    expect(state.canExercise).toBe(true);
    expect(state.mismatchStreak).toBe(0);

    // Head tilted up during overhead shoulder raise matches stored `up` angle embedding
    const liveUpProbe = blendNormalized(poomUp, makeEmbedding1024(203), 0.88);
    const eval3 = evaluateDetectedFacesAgainstOwner({
      faces: [{ embedding: liveUpProbe, embeddingDim: 1024, score: 0.9, box: { x: 0.36, y: 0.19, width: 0.24, height: 0.3 } }],
      ownerEmbeddings,
      baseMatchThreshold: 0.72,
    });
    state = stepAccountOwnerGuardState(state, { ...eval3, nowMs: 2350 });
    expect(state.identityStatus).toBe('VERIFIED_OWNER');
    expect(state.canExercise).toBe(true);
  });

  it('transitions to UNAUTHORIZED_PERSON after 2 checks, freezes reps/timers/ROM, and auto-resumes when owner returns', () => {
    const ownerEmbeddings = collectOwnerReferenceEmbeddings(poomTemplate);
    let guard = createInitialAccountOwnerGuardState(1000);

    // Simulated exercise progression state gated strictly by guard.canExercise
    let reps = 0;
    let holdSeconds = 0;
    let peakRomDeg = 0;
    let savedSessions = 0;

    const tickExerciseFrame = (dtSec: number, liveRomDeg: number) => {
      if (!guard.canExercise) return;
      if (liveRomDeg > peakRomDeg) peakRomDeg = liveRomDeg;
      if (liveRomDeg >= 120) {
        holdSeconds += dtSec;
        if (holdSeconds >= 2.0) {
          reps += 1;
          holdSeconds = 0;
        }
      }
    };
    const saveCompletedSession = () => {
      if (!guard.canExercise) return false;
      savedSessions += 1;
      return true;
    };

    // 1. Owner starts exercising -> accumulates 1.0s hold and 135 deg peak ROM
    tickExerciseFrame(1.0, 135);
    expect(holdSeconds).toBe(1.0);
    expect(peakRomDeg).toBe(135);
    expect(reps).toBe(0);

    // 2. Stranger appears — Check #1 (anti-flicker buffer prevents transient blur false alarm)
    const strangerFace = {
      embedding: strangerEmbedding,
      embeddingDim: 1024,
      score: 0.95,
      box: { x: 0.3, y: 0.22, width: 0.26, height: 0.34 },
    };
    const evalMismatch1 = evaluateDetectedFacesAgainstOwner({
      faces: [strangerFace],
      ownerEmbeddings,
      baseMatchThreshold: 0.72,
    });
    expect(evalMismatch1.matchedOwner).toBe(false);
    guard = stepAccountOwnerGuardState(guard, { ...evalMismatch1, nowMs: 1450 });
    expect(guard.mismatchStreak).toBe(1);
    expect(guard.identityStatus).toBe('VERIFIED_OWNER');
    expect(guard.canExercise).toBe(true);

    // 3. Stranger persists — Check #2 (~900ms) -> UNAUTHORIZED_PERSON + canExercise === false!
    const evalMismatch2 = evaluateDetectedFacesAgainstOwner({
      faces: [strangerFace],
      ownerEmbeddings,
      baseMatchThreshold: 0.72,
    });
    guard = stepAccountOwnerGuardState(guard, { ...evalMismatch2, nowMs: 1900 });
    expect(guard.mismatchStreak).toBe(OWNER_GUARD_MISMATCH_STREAK_REQUIRED);
    expect(guard.identityStatus).toBe('UNAUTHORIZED_PERSON');
    expect(guard.canExercise).toBe(false);
    expect(guard.trackedRawBox).toEqual(strangerFace.box);

    // While UNAUTHORIZED_PERSON, stranger lifting arm to 165 deg for 3.0s CANNOT increment reps, hold timer, ROM, or save!
    tickExerciseFrame(3.0, 165);
    expect(reps).toBe(0);
    expect(holdSeconds).toBe(1.0); // Frozen cleanly at 1.0s!
    expect(peakRomDeg).toBe(135); // Blocked from recording stranger's 165 deg ROM!
    expect(saveCompletedSession()).toBe(false);
    expect(savedSessions).toBe(0);

    // 4. Owner (Poom) returns -> immediately unlocks VERIFIED_OWNER & canExercise === true and resumes from 1.0s!
    const evalOwnerReturn = evaluateDetectedFacesAgainstOwner({
      faces: [
        {
          embedding: blendNormalized(poomRight, makeEmbedding1024(305), 0.9),
          embeddingDim: 1024,
          score: 0.95,
          box: { x: 0.34, y: 0.2, width: 0.25, height: 0.32 },
        },
      ],
      ownerEmbeddings,
      baseMatchThreshold: 0.72,
    });
    guard = stepAccountOwnerGuardState(guard, { ...evalOwnerReturn, nowMs: 2350 });
    expect(guard.identityStatus).toBe('VERIFIED_OWNER');
    expect(guard.canExercise).toBe(true);
    expect(guard.mismatchStreak).toBe(0);

    // Resumes smoothly from 1.0s -> +1.0s finishes the rep!
    tickExerciseFrame(1.0, 142);
    expect(reps).toBe(1);
    expect(peakRomDeg).toBe(142);
    expect(saveCompletedSession()).toBe(true);
    expect(savedSessions).toBe(1);
  });

  it('applies 1500ms grace buffer before transitioning to NO_OWNER_FACE and unlocks on owner re-entry', () => {
    const ownerEmbeddings = collectOwnerReferenceEmbeddings(poomTemplate);
    let guard = createInitialAccountOwnerGuardState(1000);

    // No face for 1200ms (<= 1500ms grace buffer) -> stays unlocked
    const emptyEval = evaluateDetectedFacesAgainstOwner({
      faces: [],
      ownerEmbeddings,
      baseMatchThreshold: 0.72,
    });
    guard = stepAccountOwnerGuardState(guard, { ...emptyEval, nowMs: 1000 + OWNER_GUARD_NO_FACE_GRACE_MS - 300 });
    expect(guard.identityStatus).toBe('VERIFIED_OWNER');
    expect(guard.canExercise).toBe(true);

    // No face for 1700ms (> 1500ms) -> locks into NO_OWNER_FACE
    guard = stepAccountOwnerGuardState(guard, { ...emptyEval, nowMs: 1000 + OWNER_GUARD_NO_FACE_GRACE_MS + 200 });
    expect(guard.identityStatus).toBe('NO_OWNER_FACE');
    expect(guard.canExercise).toBe(false);

    // Owner re-enters -> unlocks immediately
    const returnEval = evaluateDetectedFacesAgainstOwner({
      faces: [{ embedding: poomCenter, embeddingDim: 1024, score: 0.97, box: { x: 0.4, y: 0.2, width: 0.2, height: 0.3 } }],
      ownerEmbeddings,
      baseMatchThreshold: 0.72,
    });
    guard = stepAccountOwnerGuardState(guard, { ...returnEval, nowMs: 3200 });
    expect(guard.identityStatus).toBe('VERIFIED_OWNER');
    expect(guard.canExercise).toBe(true);
  });

  it('prevents false lockouts on the real owner during backlight dips, motion blur, or tiny background bystanders while still blocking clear strangers', () => {
    const ownerEmbeddings = collectOwnerReferenceEmbeddings(poomTemplate);
    expect(computeOwnerGuardKeepAliveThreshold(0.72)).toBe(0.56);

    let guard = createInitialAccountOwnerGuardState(1000);

    // 1. Real owner dips into keep-alive hysteresis band (~0.60 sim) under overhead ceiling backlight
    const backlitOwnerProbe = blendNormalized(poomCenter, makeEmbedding1024(505), 0.45);
    const backlitEval = evaluateDetectedFacesAgainstOwner({
      faces: [
        {
          embedding: backlitOwnerProbe,
          embeddingDim: 1024,
          score: 0.88,
          box: { x: 0.32, y: 0.18, width: 0.28, height: 0.36 },
        },
      ],
      ownerEmbeddings,
      baseMatchThreshold: 0.72,
    });
    expect(backlitEval.bestSimilarity).toBeGreaterThanOrEqual(0.56);
    expect(backlitEval.bestSimilarity).toBeLessThan(0.68);
    expect(backlitEval.keepAliveMatched).toBe(true);
    for (let i = 1; i <= 5; i += 1) {
      guard = stepAccountOwnerGuardState(guard, { ...backlitEval, nowMs: 1000 + i * 450 });
      expect(guard.identityStatus).toBe('VERIFIED_OWNER');
      expect(guard.canExercise).toBe(true);
      expect(guard.mismatchStreak).toBe(0);
    }

    // 2. Low-confidence blurred / arm-occluded frame (score: 0.42) NEVER triggers unauthorized lockout
    const occludedEval = evaluateDetectedFacesAgainstOwner({
      faces: [
        {
          embedding: strangerEmbedding,
          embeddingDim: 1024,
          score: 0.42,
          box: { x: 0.34, y: 0.2, width: 0.25, height: 0.3 },
        },
      ],
      ownerEmbeddings,
      baseMatchThreshold: 0.72,
    });
    expect(occludedEval.hasEvaluatedEmbedding).toBe(false);
    guard = stepAccountOwnerGuardState(guard, { ...occludedEval, nowMs: 3600 });
    guard = stepAccountOwnerGuardState(guard, { ...occludedEval, nowMs: 4050 });
    expect(guard.identityStatus).toBe('VERIFIED_OWNER');
    expect(guard.canExercise).toBe(true);

    // 3. Tiny distant background bystander behind patient's shoulder (width 0.05) NEVER locks out owner
    const tinyBgEval = evaluateDetectedFacesAgainstOwner({
      faces: [
        {
          embedding: strangerEmbedding,
          embeddingDim: 1024,
          score: 0.89,
          box: { x: 0.78, y: 0.5, width: 0.05, height: 0.07 },
        },
      ],
      ownerEmbeddings,
      baseMatchThreshold: 0.72,
    });
    expect(tinyBgEval.hasEvaluatedEmbedding).toBe(false);
    guard = stepAccountOwnerGuardState(guard, { ...tinyBgEval, nowMs: 4500 });
    guard = stepAccountOwnerGuardState(guard, { ...tinyBgEval, nowMs: 4950 });
    expect(guard.identityStatus).toBe('VERIFIED_OWNER');

    // 4. Online verified-session room-lighting anchor matches even harder angled probe cleanly
    const roomAnchor = blendNormalized(poomLeft, makeEmbedding1024(606), 0.74);
    const angledProbe = blendNormalized(roomAnchor, makeEmbedding1024(607), 0.9);
    const anchorEval = evaluateDetectedFacesAgainstOwner({
      faces: [
        {
          embedding: angledProbe,
          embeddingDim: 1024,
          score: 0.92,
          box: { x: 0.34, y: 0.2, width: 0.26, height: 0.32 },
        },
      ],
      ownerEmbeddings,
      sessionAnchorEmbeddings: [roomAnchor],
      baseMatchThreshold: 0.72,
    });
    expect(anchorEval.matchedOwner).toBe(true);
    expect(anchorEval.bestSimilarity).toBeGreaterThanOrEqual(0.85);

    // 5. Borderline gray-zone similarity (~0.51) requires 4 consecutive checks before locking
    const grayZoneProbe = blendNormalized(poomCenter, strangerEmbedding, 0.36);
    const grayEval = evaluateDetectedFacesAgainstOwner({
      faces: [
        {
          embedding: grayZoneProbe,
          embeddingDim: 1024,
          score: 0.91,
          box: { x: 0.33, y: 0.2, width: 0.26, height: 0.33 },
        },
      ],
      ownerEmbeddings,
      baseMatchThreshold: 0.72,
    });
    expect(grayEval.bestSimilarity).toBeGreaterThanOrEqual(0.48);
    expect(grayEval.bestSimilarity).toBeLessThan(0.56);
    for (let step = 1; step < OWNER_GUARD_BORDERLINE_STREAK_REQUIRED; step += 1) {
      guard = stepAccountOwnerGuardState(guard, { ...grayEval, nowMs: 5000 + step * 450 });
      expect(guard.identityStatus).toBe('VERIFIED_OWNER');
    }
    guard = stepAccountOwnerGuardState(guard, {
      ...grayEval,
      nowMs: 5000 + OWNER_GUARD_BORDERLINE_STREAK_REQUIRED * 450,
    });
    expect(guard.identityStatus).toBe('UNAUTHORIZED_PERSON');
    expect(guard.canExercise).toBe(false);

    // Once locked out, keep-alive alone CANNOT unlock — must pass full match threshold (>= 0.68)!
    guard = stepAccountOwnerGuardState(guard, { ...backlitEval, nowMs: 7500 });
    expect(guard.identityStatus).toBe('UNAUTHORIZED_PERSON');
    expect(guard.canExercise).toBe(false);
  });

  it('projects raw face bounding boxes cleanly into mirrored object-cover viewport coordinates', () => {
    const projected = projectRawFaceBoxToMirroredCover(
      { x: 0.15, y: 0.2, width: 0.2, height: 0.3 },
      640,
      480,
      640,
      480,
    );
    expect(projected).not.toBeNull();
    // Raw left (0.15..0.35) mirrors onto screen right (~65%..85%)
    expect(projected!.leftPct).toBeGreaterThan(55);
    expect(projected!.widthPct).toBeGreaterThan(15);
    expect(projected!.heightPct).toBeGreaterThan(25);
  });

  it('strictly rejects non-negative ReLU6 1024-D strangers (even at ~0.75 raw cosine or 3/4 head turn) and enforces 384-D patch gate', () => {
    const makeRelu6Embedding1024 = (seed: number): number[] => {
      const out = new Array<number>(1024);
      let s = (seed * 2654435761) >>> 0;
      for (let i = 0; i < 1024; i += 1) {
        s = (s * 1664525 + 1013904223 + i * 29) >>> 0;
        const raw = ((s % 1000) / 1000) * 0.85 + 0.15 * Math.abs(Math.sin((i + 1) * seed * 0.13));
        out[i] = Math.max(0, raw);
      }
      return l2Normalize(out);
    };
    const makePatch384 = (seed: number): number[] => {
      const vals = new Array<number>(384);
      for (let i = 0; i < 384; i += 1) {
        vals[i] = Math.sin((i + 1) * seed * 0.17) + 0.5 * Math.cos((i + 3) * seed * 0.31);
      }
      const mean = vals.reduce((acc, v) => acc + v, 0) / vals.length;
      const std = Math.sqrt(vals.reduce((acc, v) => acc + (v - mean) ** 2, 0) / vals.length) || 1;
      return vals.map((v) => Number(((v - mean) / std).toFixed(4)));
    };

    const ownerCenter = makeRelu6Embedding1024(11);
    const ownerLeft = blendNormalized(ownerCenter, makeRelu6Embedding1024(12), 0.78);
    const ownerRight = blendNormalized(ownerCenter, makeRelu6Embedding1024(13), 0.78);
    const strangerRelu6 = makeRelu6Embedding1024(777);
    const lookalikeStrangerRelu6 = blendNormalized(ownerCenter, strangerRelu6, 0.42);
    const ownerPatch = makePatch384(11);
    const strangerPatch = makePatch384(777);

    expect(isNonNegativeRelu6Vector(ownerCenter)).toBe(true);
    expect(isNonNegativeRelu6Vector(strangerRelu6)).toBe(true);

    const ownerEmbeddings = [ownerCenter, ownerLeft, ownerRight];

    // 1. Unrelated ReLU6 stranger naturally scores ~0.75 raw cosine in positive orthant,
    //    yet MUST be rejected immediately as a clear impostor (centered cosine ~0.0)!
    const strangerEval = evaluateDetectedFacesAgainstOwner({
      faces: [
        {
          embedding: strangerRelu6,
          embeddingDim: 1024,
          score: 0.54, // 3/4 turned head confidence (previously ignored when floor was 0.62)
          box: { x: 0.32, y: 0.18, width: 0.28, height: 0.35 },
        },
      ],
      ownerEmbeddings,
    });
    expect(strangerEval.isRelu6).toBe(true);
    expect(strangerEval.bestSimilarity).toBeGreaterThan(0.68);
    expect(strangerEval.matchedOwner).toBe(false);
    expect(strangerEval.keepAliveMatched).toBe(false);
    expect(strangerEval.isClearImpostor).toBe(true);
    expect(strangerEval.hasEvaluatedEmbedding).toBe(true);

    let guard = createInitialAccountOwnerGuardState(1000);
    guard = stepAccountOwnerGuardState(guard, { ...strangerEval, nowMs: 1120 });
    guard = stepAccountOwnerGuardState(guard, { ...strangerEval, nowMs: 1570 });
    expect(guard.identityStatus).toBe('UNAUTHORIZED_PERSON');
    expect(guard.canExercise).toBe(false);

    // 2. Lookalike stranger hovering around ~0.81 raw cosine / low centered cosine MUST NOT unlock
    const lookalikeEval = evaluateDetectedFacesAgainstOwner({
      faces: [
        {
          embedding: lookalikeStrangerRelu6,
          embeddingDim: 1024,
          score: 0.9,
          box: { x: 0.32, y: 0.18, width: 0.28, height: 0.35 },
        },
      ],
      ownerEmbeddings,
    });
    expect(lookalikeEval.matchedOwner).toBe(false);
    guard = stepAccountOwnerGuardState(guard, { ...lookalikeEval, nowMs: 2020 });
    expect(guard.identityStatus).toBe('UNAUTHORIZED_PERSON');
    expect(guard.canExercise).toBe(false);

    // 3. Moderate ReLU6 probe with mismatched 384-D appearance patch MUST fail Patch384 gate
    const moderateOwnerProbe = blendNormalized(ownerCenter, strangerRelu6, 0.72);
    const badPatchEval = evaluateDetectedFacesAgainstOwner({
      faces: [
        {
          embedding: moderateOwnerProbe,
          embeddingDim: 1024,
          score: 0.92,
          box: { x: 0.34, y: 0.2, width: 0.26, height: 0.33 },
        },
      ],
      ownerEmbeddings,
      ownerAppearancePatch384: ownerPatch,
      probeAppearancePatch384: strangerPatch,
    });
    expect(badPatchEval.matchedOwner).toBe(false);

    // 4. Genuine ReLU6 owner (including horizontally mirrored camera patch) unlocks cleanly!
    const genuineOwnerProbe = blendNormalized(ownerLeft, makeRelu6Embedding1024(21), 0.88);
    const genuineEval = evaluateDetectedFacesAgainstOwner({
      faces: [
        {
          embedding: genuineOwnerProbe,
          embeddingDim: 1024,
          score: 0.94,
          box: { x: 0.34, y: 0.2, width: 0.26, height: 0.33 },
        },
      ],
      ownerEmbeddings,
      ownerAppearancePatch384: ownerPatch,
      probeAppearancePatch384: flipPatch384Horizontally(ownerPatch),
    });
    expect(genuineEval.matchedOwner).toBe(true);
    guard = stepAccountOwnerGuardState(guard, { ...genuineEval, nowMs: 2470 });
    expect(guard.identityStatus).toBe('VERIFIED_OWNER');
    expect(guard.canExercise).toBe(true);

    // 5. Real ReLU6 owner sitting at 2.5-3.1m rehab distance (centeredCos ~0.58-0.66, rawCos ~0.82-0.86)
    //    MUST remain smoothly in keep-alive hysteresis band and NEVER be misclassified as clear impostor!
    const rehabDistanceOwnerProbe = blendNormalized(ownerCenter, makeRelu6Embedding1024(33), 0.56);
    const rehabDistEval = evaluateDetectedFacesAgainstOwner({
      faces: [
        {
          embedding: rehabDistanceOwnerProbe,
          embeddingDim: 1024,
          score: 0.88,
          box: { x: 0.39, y: 0.2, width: 0.21, height: 0.26 },
        },
      ],
      ownerEmbeddings,
    });
    expect(rehabDistEval.isRelu6).toBe(true);
    expect(rehabDistEval.keepAliveMatched).toBe(true);
    expect(rehabDistEval.isClearImpostor).toBe(false);
    for (let step = 1; step <= 6; step += 1) {
      guard = stepAccountOwnerGuardState(guard, { ...rehabDistEval, nowMs: 2500 + step * 450 });
      expect(guard.identityStatus).toBe('VERIFIED_OWNER');
      expect(guard.canExercise).toBe(true);
      expect(guard.mismatchStreak).toBe(0);
    }
  });

  it('prevents Stage 2 misaligned patch overrides and ensures canonical + mirror fallback in useAccountOwnerFaceGuard', () => {
    const root = process.cwd();
    const guardHookSrc = fs.readFileSync(
      path.join(root, 'src', 'hooks', 'useAccountOwnerFaceGuard.ts'),
      'utf8',
    );
    const rehabUiSrc = fs.readFileSync(
      path.join(root, 'src', 'components', 'SmartRehabKioskUI.tsx'),
      'utf8',
    );
    expect(guardHookSrc).toContain('captureCanonicalFaceSnapshot');
    expect(guardHookSrc).toContain('captureWideCanonicalFaceFallback');
    expect(guardHookSrc).toContain('createMirroredCanvasSnapshot');
    expect(guardHookSrc).toContain('isStrictlyBetterEvaluation');
    expect(guardHookSrc).toContain('sessionAppearancePatch384');
    expect(guardHookSrc).not.toContain('needsPatchCrossCheck');
    expect(rehabUiSrc).toContain('sustainedMultiPose');

    const engineSrc = fs.readFileSync(
      path.join(root, 'src', 'lib', 'biometricEngine.ts'),
      'utf8',
    );
    expect(engineSrc).toContain('face.meshRaw');
  });

  it('prevents false red-box lockout for seated backlit ReLU6 owner with strong neural match or session login patch while still locking strangers', () => {
    const makeRelu6Vec = (seed: number): number[] => {
      const out = new Array<number>(1024);
      let s = (seed * 2654435761) >>> 0;
      for (let i = 0; i < 1024; i += 1) {
        s = (s * 1664525 + 1013904223 + i * 29) >>> 0;
        const raw = ((s % 1000) / 1000) * 0.85 + 0.15 * Math.abs(Math.sin((i + 1) * seed * 0.13));
        out[i] = Math.max(0, raw);
      }
      return l2Normalize(out);
    };
    const makePatch = (seed: number): number[] => {
      const vals = new Array<number>(384);
      for (let i = 0; i < 384; i += 1) {
        vals[i] = Math.sin((i + 1) * seed * 0.19) + 0.45 * Math.cos((i + 5) * seed * 0.37);
      }
      const mean = vals.reduce((acc, v) => acc + v, 0) / vals.length;
      const std = Math.sqrt(vals.reduce((acc, v) => acc + (v - mean) ** 2, 0) / vals.length) || 1;
      return vals.map((v) => Number(((v - mean) / std).toFixed(4)));
    };
    const blendPatch = (a: readonly number[], b: readonly number[], wa: number): number[] => {
      const wb = 1 - wa;
      const raw = a.map((v, i) => v * wa + b[i] * wb);
      const mean = raw.reduce((acc, v) => acc + v, 0) / raw.length;
      const std = Math.sqrt(raw.reduce((acc, v) => acc + (v - mean) ** 2, 0) / raw.length) || 1;
      return raw.map((v) => Number(((v - mean) / std).toFixed(4)));
    };

    const ownerMaster = makeRelu6Vec(474929);
    const noiseVec = makeRelu6Vec(88123);
    const strangerVec = makeRelu6Vec(99111);
    const ownerEnrolledPatch = makePatch(474929);
    const shadowNoisePatch = makePatch(55123);
    const strangerPatch = makePatch(99111);

    // 1. Real seated owner under dim/backlit lighting: strong neural match (~0.87 raw / ~0.78+ centered)
    //    with a shadowed patch (~0.22 ZNCC) MUST stay VERIFIED_OWNER (never clear impostor!)
    const backlitStrongOwnerVec = blendNormalized(ownerMaster, noiseVec, 0.72);
    const dimmedPatch = blendPatch(ownerEnrolledPatch, shadowNoisePatch, 0.22);
    const backlitRes = evaluateDetectedFacesAgainstOwner({
      faces: [
        {
          embedding: backlitStrongOwnerVec,
          embeddingDim: 1024,
          score: 0.93,
          box: { x: 0.35, y: 0.28, width: 0.26, height: 0.32 },
          appearancePatch384: dimmedPatch,
        },
      ],
      ownerEmbeddings: [ownerMaster],
      ownerAppearancePatch384: ownerEnrolledPatch,
      probeAppearancePatch384: dimmedPatch,
    });
    expect(backlitRes.matchedOwner).toBe(true);
    expect(backlitRes.isClearImpostor).toBe(false);

    // 2. Session-verified Face ID login patch (current room lighting) matches smoothly even if enrolled patch differed
    const roomLightingPatch = makePatch(77202);
    const sessionMatchedRes = evaluateDetectedFacesAgainstOwner({
      faces: [
        {
          embedding: blendNormalized(ownerMaster, noiseVec, 0.65),
          embeddingDim: 1024,
          score: 0.91,
          box: { x: 0.35, y: 0.28, width: 0.26, height: 0.32 },
          appearancePatch384: roomLightingPatch,
        },
      ],
      ownerEmbeddings: [ownerMaster],
      ownerAppearancePatch384: ownerEnrolledPatch,
      sessionAppearancePatch384: roomLightingPatch,
      probeAppearancePatch384: roomLightingPatch,
    });
    expect(sessionMatchedRes.matchedOwner).toBe(true);
    expect(sessionMatchedRes.isClearImpostor).toBe(false);

    // 3. Real stranger STILL fails immediately as clear impostor even when session patch is present
    const strangerRes = evaluateDetectedFacesAgainstOwner({
      faces: [
        {
          embedding: strangerVec,
          embeddingDim: 1024,
          score: 0.94,
          box: { x: 0.34, y: 0.26, width: 0.27, height: 0.34 },
          appearancePatch384: strangerPatch,
        },
      ],
      ownerEmbeddings: [ownerMaster],
      ownerAppearancePatch384: ownerEnrolledPatch,
      sessionAppearancePatch384: roomLightingPatch,
      probeAppearancePatch384: strangerPatch,
    });
    expect(strangerRes.matchedOwner).toBe(false);
    expect(strangerRes.keepAliveMatched).toBe(false);
    expect(strangerRes.isClearImpostor).toBe(true);
  });

  it('enforces UI lock copy, zero emojis, and 60FPS non-blocking guardrails across modified files', () => {
    const root = process.cwd();
    const guardHookSrc = fs.readFileSync(
      path.join(root, 'src', 'hooks', 'useAccountOwnerFaceGuard.ts'),
      'utf8',
    );
    const rehabUiSrc = fs.readFileSync(
      path.join(root, 'src', 'components', 'SmartRehabKioskUI.tsx'),
      'utf8',
    );
    const mascotSrc = fs.readFileSync(
      path.join(root, 'src', 'components', 'DrTechCareMascot.tsx'),
      'utf8',
    );
    const selfTestSrc = fs.readFileSync(
      path.join(root, 'src', '__tests__', 'accountOwnerFaceGuard.test.ts'),
      'utf8',
    );

    expect(OWNER_GUARD_UNAUTHORIZED_TTS_TH).toBe(
      'ตรวจพบบุคคลอื่นหน้ากล้องครับ ระบบระงับการนับรอบชั่วคราว กรุณาให้เจ้าของบัญชีเป็นผู้ทำกายภาพบำบัดนะครับ',
    );
    expect(rehabUiSrc).toContain('useAccountOwnerFaceGuard');
    // Regression guard: ownerGuardEnabled MUST remain active on Cloudflare Workers live browser AI
    // sessions (where no localhost Python WebSocket sets isDemoMode = true) and only disable on autoCycleDemo.
    expect(rehabUiSrc).toMatch(/const ownerGuardEnabled =[\s\S]{0,120}!autoCycleDemo/);
    expect(rehabUiSrc).not.toMatch(/const ownerGuardEnabled =[\s\S]{0,120}!isDemoMode/);
    // Regression guard: PIN login MUST forward pinRes.biometricTemplate so PIN logins cannot bypass Owner Face Guard.
    const loginViewSrc = fs.readFileSync(
      path.join(root, 'src', 'components', 'KioskBiometricLoginView.tsx'),
      'utf8',
    );
    expect(loginViewSrc).toContain('const pinServerTpl = pinRes.biometricTemplate;');
    expect(loginViewSrc).toContain('directBiometricTemplate: pinOwnerTemplate,');
    expect(rehabUiSrc).toContain('ระงับการฝึกชั่วคราว: ตรวจพบบุคคลอื่นหน้ากล้อง');
    expect(rehabUiSrc).toContain('สลับบัญชี / สแกนใบหน้าใหม่');
    expect(rehabUiSrc).toContain('เจ้าของบัญชี:');
    expect(rehabUiSrc).toContain('ตรวจพบบุคคลอื่น (ไม่ใช่');
    expect(rehabUiSrc).toContain('กรุณาให้ใบหน้าของคุณ');
    expect(rehabUiSrc).toContain('DrTechCareMascot');
    expect(rehabUiSrc).toContain('h-[100dvh]');

    // Strict guardrail: ZERO Unicode emojis anywhere in modified/new files
    expect(UNICODE_EMOJI_RE.test(guardHookSrc)).toBe(false);
    expect(UNICODE_EMOJI_RE.test(rehabUiSrc)).toBe(false);
    expect(UNICODE_EMOJI_RE.test(mascotSrc)).toBe(false);
    expect(UNICODE_EMOJI_RE.test(selfTestSrc)).toBe(false);
  });
});

