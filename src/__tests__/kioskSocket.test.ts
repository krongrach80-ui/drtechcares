import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DrTechCaresApiClient,
  resolvePrescribedExercisesFromSchedules,
  resolveTodayPatientSchedule,
  sanitizeAccidentalDefaultKneePrefix,
} from '@drtechcares/api-client';
import { ClinicalI18nProvider } from '@drtechcares/clinical-i18n';
import {
  AutoBoneBaselineCalibrator,
  CLINICAL_EXERCISES,
  ClinicalHandOneEuroFilter,
  ClinicalOneEuroLandmarkFilter,
  ClinicalRotationCycleTracker,
  HAND21_INDEX,
  HOLD_COMPLETED_WAIT_LOWER_BANNER_TH,
  MIN_REHAB_COUNT_ROM_DEG,
  PHASE_2_LOWER_ARM_PROMPT_BANNER_TH,
  POSE_INDEX,
  createRepPlaneTrajectoryLockState,
  evaluateActiveWristsLowered,
  formatRepScoredBannerTh,
  mergeDuplicateSideExercises,
  resolveActiveExerciseSide,
  resolveRehabCountMinRomDeg,
  solveElderlyClinicalJointBiomechanics,
  stepElderlyHoldAndRepStateMachine,
  stepRepPlaneTrajectoryLock,
  type ElderlyHoldRepState,
} from '@drtechcares/pose-engine';
import type { NormalizedLandmark } from '@mediapipe/tasks-vision';
import {
  EXERCISE_OPTIONS,
  POSE_TEST_PATIENT,
  applyExerciseSideOverride,
  buildAll15ClinicalExercisePrescriptions,
  getPrescribedLimbPromptTh,
  mapTodayExercisesToPrescriptions,
  resolveExpectedPlaneForExercise,
  resolveKioskWsCandidates,
  synthesizeDemoPayload,
} from '../hooks/useKioskSocket';
import {
  DEFAULT_FORM_ASSESSMENT_RULES,
  HAND_OUT_OF_FRAME_BADGE_TH,
  LandmarkSmoother,
  SmartRehabKioskUI,
  applyKinematicSkeletonLock,
  drawLivePoseOverlayOnCanvas,
  interpolatePoseLandmarks,
  isFormRuleActive,
  isJointValidInFrame,
  lerpPoseLandmarksAlpha,
  mapVideoPointToCoverCanvas,
  measureLiveJointAngleAndTilt,
  resolveUnifiedKioskCoachingBanner,
  sanitizeAndStabilizePoseLandmarks,
  stepSmoothRomAngle,
  validateTetheredHandLandmarks21,
} from '../components/SmartRehabKioskUI';
import {
  AnimatedRehabCoachModel,
  OTTER_COACH_3D_ASSETS,
  computeCoachTimelineFrame,
} from '../components/AnimatedRehabCoachModel';
import {
  KIOSK_VOICE_MUTED_STORAGE_KEY,
  VOICE_COACH_LANGUAGES,
  VOICE_COACH_SAME_PHRASE_COOLDOWN_MS,
  buildTtsProxyUrl,
  decideVoiceCoachSpeechTurn,
  getSeniorVoiceToggleLabel,
  pickSpeechVoice,
  readStoredKioskVoiceMuted,
  sanitizeSpeechText,
  translateVoiceCoachText,
  writeStoredKioskVoiceMuted,
} from '../components/VoiceCoachBanner';
import {
  HAND_GLITCH_GRACE_MS,
  HAND_SWITCH_GRACE_MS,
  VERIFIED_HAND_HOLD_MS,
  VERIFIED_MODAL_SPEECH_RATE,
  computeWelcomeSpeechFallbackMs,
  evaluateStrictTwoHandsForStartModal,
  getKioskVerifiedModalCopy,
  isVerifiedModalSpeechBlocked,
  resolveKioskFaceBoundingBoxOverlay,
  stepVerifiedHandHold,
} from '../components/KioskBiometricLoginView';
import {
  getKioskOverviewVoiceNarration,
  getRetestPostureButtonLabel,
  shouldShowCompletedTodayScreen,
} from '../App';
import { ClinicalStaffPortalShell } from '../components/ClinicalStaffPortalShell';
import {
  computePostureCycleState,
  computeUpperLimbFkJoints,
  resolveExercisePostureSpec,
} from '../components/ExercisePostureGuide';
import {
  computeContainRect,
  drawMediaPipe33OnCanvas,
  drawWholeBody133OnCanvas,
  isUpperBodyVisibleInFrame,
  type Keypoint3DPoint,
} from '../hooks/useEdgeVisionSocket';

function createNeutralLandmarks(
  overrides: Partial<Record<number, NormalizedLandmark>> = {},
): NormalizedLandmark[] {
  const pts: NormalizedLandmark[] = Array.from({ length: 33 }, () => ({
    x: 0.5,
    y: 0.5,
    z: 0,
    visibility: 0.99,
  }));
  pts[POSE_INDEX.LEFT_SHOULDER] = { x: 0.58, y: 0.35, z: 0, visibility: 0.99 };
  pts[POSE_INDEX.RIGHT_SHOULDER] = { x: 0.42, y: 0.35, z: 0, visibility: 0.99 };
  pts[POSE_INDEX.LEFT_ELBOW] = { x: 0.60, y: 0.52, z: 0, visibility: 0.99 };
  pts[POSE_INDEX.RIGHT_ELBOW] = { x: 0.40, y: 0.52, z: 0, visibility: 0.99 };
  pts[POSE_INDEX.LEFT_WRIST] = { x: 0.61, y: 0.68, z: 0, visibility: 0.99 };
  pts[POSE_INDEX.RIGHT_WRIST] = { x: 0.39, y: 0.68, z: 0, visibility: 0.99 };
  pts[POSE_INDEX.LEFT_HIP] = { x: 0.56, y: 0.65, z: 0, visibility: 0.99 };
  pts[POSE_INDEX.RIGHT_HIP] = { x: 0.44, y: 0.65, z: 0, visibility: 0.99 };
  for (const [idxStr, lm] of Object.entries(overrides)) {
    if (lm) pts[Number(idxStr)] = lm;
  }
  return pts;
}

describe('synthesizeDemoPayload (Smart Rehabilitation Kiosk Simulator)', () => {
  const rightShoulder = EXERCISE_OPTIONS[0];

  it('produces AUTH_FRAMING during FACE_SCAN before and after match', () => {
    const scanning = synthesizeDemoPayload({
      preset: 'FACE_SCAN',
      romDeg: 10,
      trunkTiltDeg: 1,
      distanceM: 2.0,
      exercise: rightShoulder,
      validReps: 0,
      invalidReps: 0,
      holdRemainingSec: 3,
      faceMatched: false,
    });
    expect(scanning.kiosk_state).toBe('AUTH_FRAMING');
    expect(scanning.patient).toBeNull();
    expect(scanning.ui_directives.highlight_color).toBe('AMBER');

    const verified = synthesizeDemoPayload({
      preset: 'FACE_SCAN',
      romDeg: 10,
      trunkTiltDeg: 1,
      distanceM: 2.0,
      exercise: rightShoulder,
      validReps: 0,
      invalidReps: 0,
      holdRemainingSec: 3,
      faceMatched: true,
    });
    expect(verified.patient?.id).toBe('PT-8841');
    expect(verified.ui_directives.highlight_color).toBe('GREEN');
  });

  it('triggers TRUNK_LEAN warm AMBER warning when trunk tilt > 10 deg', () => {
    const res = synthesizeDemoPayload({
      preset: 'ACTIVE_REP',
      romDeg: 120,
      trunkTiltDeg: 15.5,
      distanceM: 2.0,
      exercise: rightShoulder,
      validReps: 2,
      invalidReps: 0,
      holdRemainingSec: 3,
    });
    expect(res.kiosk_state).toBe('ACTIVE_REP');
    expect(res.telemetry_analysis.is_form_valid).toBe(false);
    expect(res.telemetry_analysis.compensation_detected).toContain('TRUNK_LEAN');
    expect(res.ui_directives.skeleton_highlight_joint).toBe('spine');
    expect(res.ui_directives.highlight_color).toBe('AMBER');
  });

  it('enters HOLD_PHASE at target ROM, celebrates REP_COMPLETED / SET_FINISHED, and halts on EMERGENCY_HALT', () => {
    const hold = synthesizeDemoPayload({
      preset: 'HOLD_PHASE',
      romDeg: 150,
      trunkTiltDeg: 2,
      distanceM: 2.0,
      exercise: rightShoulder,
      validReps: 4,
      invalidReps: 0,
      holdRemainingSec: 2.1,
    });
    expect(hold.kiosk_state).toBe('HOLD_PHASE');
    expect(hold.ui_directives.highlight_color).toBe('GREEN');
    expect(hold.rep_counter.hold_remaining_sec).toBe(2.1);

    const completed = synthesizeDemoPayload({
      preset: 'REP_COMPLETED',
      romDeg: 150,
      trunkTiltDeg: 1,
      distanceM: 2.0,
      exercise: rightShoulder,
      validReps: 5,
      invalidReps: 0,
      holdRemainingSec: 0,
    });
    expect(completed.kiosk_state).toBe('REP_COMPLETED');
    expect(completed.rep_counter.valid_reps).toBe(5);

    const finished = synthesizeDemoPayload({
      preset: 'SET_FINISHED',
      romDeg: 150,
      trunkTiltDeg: 1,
      distanceM: 2.0,
      exercise: rightShoulder,
      validReps: 10,
      invalidReps: 0,
      holdRemainingSec: 0,
    });
    expect(finished.kiosk_state).toBe('SET_FINISHED');
    expect(finished.rep_counter.valid_reps).toBe(10);

    const halt = synthesizeDemoPayload({
      preset: 'EMERGENCY_HALT',
      romDeg: 60,
      trunkTiltDeg: 4,
      distanceM: 2.0,
      exercise: rightShoulder,
      validReps: 4,
      invalidReps: 0,
      holdRemainingSec: 3,
    });
    expect(halt.kiosk_state).toBe('EMERGENCY_HALT');
    expect(halt.telemetry_analysis.pain_alert).toBe(true);
    expect(halt.ui_directives.highlight_color).toBe('RED');
  });

  it('maps today prescribed physio exercises and applies authenticated patient override', () => {
    const mapped = mapTodayExercisesToPrescriptions([
      {
        id: 'sch-1',
        exerciseId: 'ELDERLY_SH_FLEX_R',
        nameTh: '[ผู้สูงอายุ] ยกแขนขวาไปด้านหน้า (ฝึกเอื้อม/สอดแขนเสื้อ)',
        nameEn: 'Elderly Care: Right Shoulder Forward Flexion',
        targetJoint: 'ข้อไหล่ (Shoulder)',
        activityType: 'physio_exercise',
        sets: 3,
        reps: 10,
        holdSec: 3,
        status: 'ACTIVE',
      },
      {
        id: 'sch-2',
        exerciseId: 'ELDERLY_SH_ABD_R',
        nameTh: '[ผู้สูงอายุ] กางแขนขวาด้านข้าง (ฝึกกางแขนสวมเสื้อ)',
        nameEn: 'Elderly Care: Right Shoulder Abduction',
        targetJoint: 'ข้อไหล่ (Shoulder)',
        activityType: 'physio_exercise',
        sets: 3,
        reps: 8,
        holdSec: 3,
        status: 'ACTIVE',
      },
      {
        id: 'sch-mini',
        exerciseId: 'cognitive-card-game',
        nameTh: 'มินิเกมฝึกสมอง',
        nameEn: 'Card Mini-Game',
        targetJoint: 'Cognitive',
        activityType: 'minigame',
        sets: 1,
        reps: 5,
        holdSec: 3,
        status: 'ACTIVE',
      },
    ]);

    expect(mapped).toHaveLength(2);
    expect(mapped[0].exercise_id).toBe('sch-1');
    expect(mapped[0].catalog_exercise_id).toBe('ELDERLY_SH_FLEX');
    expect(mapped[0].base_code).toBe('ELDERLY_SH_FLEX');
    expect(mapped[0].prescribed_side).toBe('RIGHT');
    expect(mapped[0].effective_code).toBe('ELDERLY_SH_FLEX_RIGHT');
    expect(mapped[0].target_joint).toBe('right_shoulder');
    expect(mapped[0].target_reps).toBe(10);
    expect(mapped[0].target_sets).toBe(3);
    expect(mapped[1].exercise_id).toBe('sch-2');
    expect(mapped[1].target_joint).toBe('right_shoulder');
    expect(mapped[1].target_reps).toBe(8);

    const patientPayload = synthesizeDemoPayload({
      preset: 'SET_FINISHED',
      romDeg: 145,
      trunkTiltDeg: 1.5,
      distanceM: 2.0,
      exercise: mapped[0],
      validReps: 10,
      invalidReps: 0,
      holdRemainingSec: 0,
      patientOverride: { id: 'HN-61716', name: 'Pdasdwa' },
    });
    expect(patientPayload.patient).toEqual({ id: 'HN-61716', name: 'Pdasdwa' });
    expect(patientPayload.tts_voice_th).toContain('Pdasdwa');
    expect(patientPayload.tts_voice_th).toContain('ครบ 1.5 วินาทีแล้ว');
    expect(patientPayload.tts_voice_th).toContain('ค่อยๆ เอาแขนลงช้าๆ ครับ');

    const repCompletedPayload = synthesizeDemoPayload({
      preset: 'REP_COMPLETED',
      romDeg: 145,
      trunkTiltDeg: 1.2,
      distanceM: 2.0,
      exercise: mapped[0],
      validReps: 4,
      invalidReps: 0,
      holdRemainingSec: 0,
    });
    expect(repCompletedPayload.kiosk_state).toBe('REP_COMPLETED');
    expect(repCompletedPayload.tts_voice_th).toBe(
      'ครบ 1.5 วินาทีแล้ว ดีมากครับ ครบ 4 ครั้ง ค่อยๆ เอาแขนลงช้าๆ ครับ',
    );
  });

  it('enforces prescribed arm strictly: raising wrong arm does not measure high ROM and alerts user', () => {
    // User raises LEFT arm high (~170 deg) while RIGHT arm hangs down (~6 deg) during RIGHT_SHOULDER exercise
    const leftRaisedOnly = createNeutralLandmarks({
      [POSE_INDEX.LEFT_ELBOW]: { x: 0.60, y: 0.20, z: 0, visibility: 0.99 },
      [POSE_INDEX.LEFT_WRIST]: { x: 0.61, y: 0.05, z: 0, visibility: 0.99 },
    });

    const rightCheck = measureLiveJointAngleAndTilt(leftRaisedOnly, 'right_shoulder');
    expect(rightCheck.wrongSideRaised).toBe(true);
    expect(rightCheck.romDeg).not.toBeNull();
    expect(rightCheck.romDeg!).toBeLessThan(30);
    expect(rightCheck.oppositeRomDeg!).toBeGreaterThan(150);
    expect(rightCheck.wrongSideBannerTh).toBe(
      'ท่านี้ฝึกเฉพาะข้างขวา! กรุณาลดแขนซ้ายลง และยกเฉพาะแขนขวาข้างเดียว',
    );

    // When the same landmarks are used for LEFT_SHOULDER exercise, LEFT arm IS valid
    const leftCheck = measureLiveJointAngleAndTilt(leftRaisedOnly, 'left_shoulder');
    expect(leftCheck.wrongSideRaised).toBe(false);
    expect(leftCheck.romDeg!).toBeGreaterThan(150);
    expect(leftCheck.wrongSideBannerTh).toBeNull();

    // User raises RIGHT arm high during LEFT_SHOULDER exercise -> blocked with left-arm warning
    const rightRaisedOnly = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.40, y: 0.20, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.39, y: 0.05, z: 0, visibility: 0.99 },
    });
    const wrongForLeft = measureLiveJointAngleAndTilt(rightRaisedOnly, 'left_shoulder');
    expect(wrongForLeft.wrongSideRaised).toBe(true);
    expect(wrongForLeft.romDeg!).toBeLessThan(30);
    expect(wrongForLeft.wrongSideBannerTh).toBe(
      'ท่านี้ฝึกเฉพาะข้างซ้าย! กรุณาลดแขนขวาลง และยกเฉพาะแขนซ้ายข้างเดียว',
    );

    // synthesizeDemoPayload WRONG_LIMB outputs WRONG_LIMB compensation and Thai voice warning
    const wrongLimbPayload = synthesizeDemoPayload({
      preset: 'WRONG_LIMB',
      romDeg: 15,
      trunkTiltDeg: 2,
      distanceM: 2.0,
      exercise: rightShoulder,
      validReps: 3,
      invalidReps: 0,
      holdRemainingSec: 3,
    });
    expect(wrongLimbPayload.telemetry_analysis.is_form_valid).toBe(false);
    expect(wrongLimbPayload.telemetry_analysis.compensation_detected).toContain('WRONG_LIMB');
    expect(wrongLimbPayload.rep_counter.valid_reps).toBe(3);
    expect(wrongLimbPayload.tts_voice_th).toContain(getPrescribedLimbPromptTh('right_shoulder').requiredLimbTh);
  });

  it('translates AI Voice Coach prompts across 3 languages (Thai, English, Chinese) and matches voices', () => {
    expect(VOICE_COACH_LANGUAGES.map((l) => l.id)).toEqual(['th', 'en', 'zh']);
    expect(VOICE_COACH_LANGUAGES.map((l) => l.bcp47)).toEqual(['th-TH', 'en-US', 'zh-CN']);

    // 1. Dynamic target ROM angle
    const romTh = 'ค่อยๆ เคลื่อนไหวไปยังเป้าหมาย 145 องศาครับ';
    expect(translateVoiceCoachText(romTh, 'th')).toBe(romTh);
    expect(translateVoiceCoachText(romTh, 'en')).toBe(
      'Slowly move toward the target angle of 145 degrees.',
    );
    expect(translateVoiceCoachText(romTh, 'zh')).toBe('请慢慢移动至目标角度 145 度。');

    // 2. Dynamic hold phase seconds
    const holdTh = 'ดีมากครับ ค้างท่าไว้ 3 วินาที';
    expect(translateVoiceCoachText(holdTh, 'en')).toBe('Very good! Hold this position for 3 seconds.');
    expect(translateVoiceCoachText(holdTh, 'zh')).toBe('很好！请保持这个姿势 3 秒。');

    // 3. Dynamic rep completion and set finished with patient name & hold-done lower-limb guidance
    const repTh = 'ครบ 3 วินาทีแล้ว ดีมากครับ ครบ 5 ครั้ง ค่อยๆ เอาแขนลงช้าๆ ครับ';
    expect(translateVoiceCoachText(repTh, 'en')).toBe(
      '3 seconds completed! Very good! 5 reps completed. Slowly lower your arm back down.',
    );
    expect(translateVoiceCoachText(repTh, 'zh')).toBe(
      '已保持 3 秒！很好！已完成 5 次，请慢慢将手臂放下来。',
    );

    const setTh = 'ครบ 3 วินาทีแล้ว เยี่ยมมากครับ คุณสมชาย ใจดี ฝึกครบ 10 ครั้ง จบเซ็ตแล้ว ค่อยๆ เอาแขนลงช้าๆ ครับ';
    expect(translateVoiceCoachText(setTh, 'en')).toBe(
      '3 seconds completed! Great job, คุณสมชาย ใจดี! You completed 10 reps and finished the set. Slowly lower your arm back down.',
    );
    expect(translateVoiceCoachText(setTh, 'zh')).toBe(
      '已保持 3 秒！太棒了，คุณสมชาย ใจดี！已完成全部 10 次，本组训练结束。请慢慢把手臂放下来。',
    );

    // 4. Static alerts: wrong limb, trunk lean, multi-person, impostor, emergency halt
    const wrongRightArm = getPrescribedLimbPromptTh('right_shoulder').voicePromptTh;
    expect(translateVoiceCoachText(wrongRightArm, 'en')).toContain('right arm');
    expect(translateVoiceCoachText(wrongRightArm, 'zh')).toContain('右臂');

    expect(translateVoiceCoachText('ยืดตัวตรงครับ อย่าเอียงลำตัวช่วยยกนะครับ', 'en')).toContain(
      'back straight',
    );
    expect(translateVoiceCoachText('ยืดตัวตรงครับ อย่าเอียงลำตัวช่วยยกนะครับ', 'zh')).toContain(
      '挺直背部',
    );

    expect(
      translateVoiceCoachText(
        'ตรวจพบมีบุคคลอยู่หลายคนในเฟรม กรุณาให้คนไข้ยืนหน้ากล้องเพียงลำพัง ระบบจึงจะนับรอบการฝึกต่อครับ',
        'zh',
      ),
    ).toContain('检测到多人');
    expect(
      translateVoiceCoachText(
        'คุณไม่ใช่คนไข้ที่ลงทะเบียนไว้ ระบบจะไม่นับรอบการฝึก กรุณาให้คนไข้ตัวจริงเข้าฝึกครับ',
        'en',
      ),
    ).toContain('Identity mismatch');
    expect(translateVoiceCoachText('หยุดพักทันทีนะครับ ระบบกำลังเรียกเจ้าหน้าที่ดูแล', 'en')).toContain(
      'stop and rest immediately',
    );
    expect(translateVoiceCoachText('หยุดพักทันทีนะครับ ระบบกำลังเรียกเจ้าหน้าที่ดูแล', 'zh')).toContain(
      '停止并休息',
    );

    // 5. Voice selection prioritizes matching language tags
    const fakeVoices = [
      { lang: 'en-GB', name: 'English UK' },
      { lang: 'en-US', name: 'Microsoft Aria Natural - English (United States)' },
      { lang: 'th-TH', name: 'Microsoft Premwadee Natural - Thai (Thailand)' },
      { lang: 'zh-CN', name: 'Microsoft Xiaoxiao Natural - Chinese (Simplified)' },
    ] as unknown as SpeechSynthesisVoice[];

    expect(pickSpeechVoice(fakeVoices, 'th-TH')?.lang).toBe('th-TH');
    expect(pickSpeechVoice(fakeVoices, 'en-US')?.lang).toBe('en-US');
    expect(pickSpeechVoice(fakeVoices, 'zh-CN')?.lang).toBe('zh-CN');

    // 6. Proxy TTS URL builder encodes language & clamps long prompts
    const thProxyUrl = buildTtsProxyUrl('  ค่อยๆ เคลื่อนไหวไปยังเป้าหมาย 145 องศาครับ  ', 'th');
    expect(thProxyUrl.startsWith('/api/tts?')).toBe(true);
    const thParams = new URLSearchParams(thProxyUrl.split('?')[1]);
    expect(thParams.get('lang')).toBe('th');
    expect(thParams.get('text')).toBe('ค่อยๆ เคลื่อนไหวไปยังเป้าหมาย 145 องศาครับ');

    const longText = 'คำแนะนำ '.repeat(40);
    const clampedParams = new URLSearchParams(buildTtsProxyUrl(longText, 'zh').split('?')[1]);
    expect(clampedParams.get('lang')).toBe('zh');
    expect((clampedParams.get('text') || '').length).toBeLessThanOrEqual(190);
  });

  it('smoothly tracks real-time ROM angles with anti-jitter deadband and responsive slew rate', () => {
    // 1. Ignores micro-jitter within < 0.35 deg deadband
    expect(stepSmoothRomAngle(45, 45.3, 16)).toBe(45);
    expect(stepSmoothRomAngle(45, 44.7, 16)).toBe(45);

    // 2. Bounds single-frame spikes (15 -> 150 deg in 16ms) to <= 1800 deg/sec
    const singleStep = stepSmoothRomAngle(15, 150, 16);
    expect(singleStep).toBeGreaterThan(15);
    expect(singleStep).toBeLessThanOrEqual(15 + (1800 * 16) / 1000 + 1e-6);

    // 3. Converges to >= 149 deg within <= 16 frames (~0.27s at 60Hz) for fast arm raises
    let rom = 15;
    for (let i = 0; i < 16; i += 1) {
      rom = stepSmoothRomAngle(rom, 150, 1000 / 60);
    }
    expect(rom).toBeGreaterThanOrEqual(149);
    expect(rom).toBeLessThanOrEqual(150);

    // 4. Caps downward return speed to <= 1800 deg/sec
    const downStep = stepSmoothRomAngle(150, 15, 20);
    expect(downStep).toBeLessThan(150);
    expect(downStep).toBeGreaterThanOrEqual(150 - (1800 * 20) / 1000 - 1e-6);

    // 5. Still measures low-visibility close-up upper-body landmarks (visibility: 0.08)
    const closeUpRightArm = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_SHOULDER]: { x: 0.42, y: 0.72, z: 0, visibility: 0.08 },
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.25, y: 0.42, z: 0, visibility: 0.08 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.28, y: 0.14, z: 0, visibility: 0.08 },
    });
    const lowVisMeasure = measureLiveJointAngleAndTilt(closeUpRightArm, 'right_shoulder');
    expect(lowVisMeasure.wrongSideRaised).toBe(false);
    expect(lowVisMeasure.romDeg).not.toBeNull();
    expect(lowVisMeasure.romDeg!).toBeGreaterThan(145);
  });

  it('interpolates pose landmarks with stationary jitter damping and instant 1:1 tracking on active movement', () => {
    const base = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.40, y: 0.65, z: 0, visibility: 0.99 },
    });

    // 1. Stationary micro-jitter (< 0.0015 norm units) is damped rather than snapping 100%
    const jitterTarget = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.4008, y: 0.6505, z: 0, visibility: 0.99 },
    });
    const damped = interpolatePoseLandmarks(base, jitterTarget, 16);
    const dampedStep = damped[POSE_INDEX.RIGHT_WRIST].x - 0.40;
    expect(dampedStep).toBeGreaterThan(0);
    expect(dampedStep).toBeLessThan(0.0006);

    // 2. Active arm movement (dist >= 0.004 in 16ms) tracks 100% (1:1) with zero delay
    const fastSwingTarget = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.46, y: 0.30, z: -0.25, visibility: 0.99 },
    });
    const pursued = interpolatePoseLandmarks(base, fastSwingTarget, 16);
    const yProgressRatio = (0.65 - pursued[POSE_INDEX.RIGHT_WRIST].y) / (0.65 - 0.30);
    expect(yProgressRatio).toBe(1);
    expect(pursued[POSE_INDEX.RIGHT_WRIST].x).toBe(0.46);
  });

  it('localizes the Verified Patient Confirmation Modal across Thai, English, and Chinese', () => {
    const sampleParams = {
      fullName: 'Pdasdwa',
      hn: 'HN-61716',
      nextAppointmentDate: '2026-11-20',
      confidencePercent: 77,
      twoHandProgressPct: 50,
    };

    const th = getKioskVerifiedModalCopy('th', sampleParams);
    expect(th.confidenceBadge).toContain('ความแม่นยำชีวมาตร 77%');
    expect(th.hnAndNextAppointment).toContain('นัดถัดไป: 2026-11-20');
    expect(th.startBtnIdle).toContain('2 วิ');
    expect(th.startBtnIdle).toContain('เริ่มฝึกทันที');
    expect(th.gestureSingleHandPill).toContain('ยกมือ 1 ข้าง');
    expect(th.gestureDetectedPill).toContain('50%');
    expect(th.gestureDetectedPill).toContain('1.0/2.0');
    expect(th.notMeBtn).toContain('ไม่ใช่ฉัน');
    expect(th.voiceGreeting).toContain('Pdasdwa');

    const en = getKioskVerifiedModalCopy('en', sampleParams);
    expect(en.confidenceBadge).toContain('Biometric Confidence 77%');
    expect(en.hnAndNextAppointment).toContain('Next Appointment: 2026-11-20');
    expect(en.startBtnIdle).toContain('Raise 1 Hand or Both Hands 2s');
    expect(en.gestureDetectedPill).toContain('50%');
    expect(en.notMeBtn).toContain('Not me');
    expect(en.voiceGreeting).toContain('Welcome, Pdasdwa');

    const cn = getKioskVerifiedModalCopy('cn', sampleParams);
    expect(cn.confidenceBadge).toContain('生物识别准确度 77%');
    expect(cn.hnAndNextAppointment).toContain('下次预约: 2026-11-20');
    expect(cn.startBtnIdle).toContain('2 秒');
    expect(cn.gestureDetectedPill).toContain('50%');
    expect(cn.notMeBtn).toContain('不是我本人');
    expect(cn.voiceGreeting).toContain('Pdasdwa');
  });

  it('rejects single-hand raises and requires BOTH hands held for exact 2.0s to confirm', () => {
    expect(VERIFIED_HAND_HOLD_MS).toBe(2000);
    expect(HAND_SWITCH_GRACE_MS).toBeGreaterThanOrEqual(500);
    expect(HAND_GLITCH_GRACE_MS).toBeGreaterThanOrEqual(150);

    // 1. Single hand only MUST NOT count as bothUp
    const fakeHandL = Array.from({ length: 21 }, (_, idx) => ({
      x: 0.28 + (idx === 9 ? 0.01 : 0),
      y: 0.45,
    }));
    const singleHandRes = evaluateStrictTwoHandsForStartModal([fakeHandL], null);
    expect(singleHandRes.bothUp).toBe(false);
    expect(singleHandRes.singleOnly).toBe(true);

    // 2. Two separated hands raised cleanly -> bothUp === true
    const fakeHandR = Array.from({ length: 21 }, (_, idx) => ({
      x: 0.72 + (idx === 9 ? 0.01 : 0),
      y: 0.44,
    }));
    const bothHandsRes = evaluateStrictTwoHandsForStartModal([fakeHandL, fakeHandR], null);
    expect(bothHandsRes.leftUp).toBe(true);
    expect(bothHandsRes.rightUp).toBe(true);
    expect(bothHandsRes.bothUp).toBe(true);
    expect(bothHandsRes.singleOnly).toBe(false);

    // 3. Loading bar advances strictly when bothHandsNow=true over 2000ms (and never advances while dropped)
    let holdMs = 0;
    let lastRaisedAtMs = -Infinity;
    let nowMs = 1000;

    // Hold BOTH hands for 1.0s (20 ticks * 50ms) -> exact 50% (1000ms), not confirmed
    for (let i = 0; i < 20; i += 1) {
      nowMs += 50;
      const step = stepVerifiedHandHold({
        bothHandsNow: true,
        nowMs,
        dtMs: 50,
        lastRaisedAtMs,
        holdMs,
      });
      holdMs = step.holdMs;
      lastRaisedAtMs = step.lastRaisedAtMs;
      expect(step.detected).toBe(true);
      expect(step.confirmed).toBe(false);
    }
    expect(holdMs).toBe(1000);
    expect(holdMs / VERIFIED_HAND_HOLD_MS).toBe(0.5);

    // Drop one hand for 100ms (micro-glitch freeze: holds steady at 1000ms without adding fake time)
    for (let i = 0; i < 2; i += 1) {
      nowMs += 50;
      const step = stepVerifiedHandHold({
        bothHandsNow: false,
        nowMs,
        dtMs: 50,
        lastRaisedAtMs,
        holdMs,
      });
      holdMs = step.holdMs;
      lastRaisedAtMs = step.lastRaisedAtMs;
      expect(step.detected).toBe(false);
    }
    expect(holdMs).toBe(1000);

    // Hold BOTH hands for remaining 1.0s (20 * 50ms) -> completes exact 2.0s and confirms
    let finalConfirmed = false;
    for (let i = 0; i < 20; i += 1) {
      nowMs += 50;
      const step = stepVerifiedHandHold({
        bothHandsNow: true,
        nowMs,
        dtMs: 50,
        lastRaisedAtMs,
        holdMs,
      });
      holdMs = step.holdMs;
      lastRaisedAtMs = step.lastRaisedAtMs;
      finalConfirmed = step.confirmed;
    }
    expect(holdMs).toBe(2000);
    expect(finalConfirmed).toBe(true);
  });

  it('enforces the Speech-First Relay Lock until welcome speech completes and resets hold timer if interrupted', () => {
    expect(VERIFIED_MODAL_SPEECH_RATE).toBeGreaterThanOrEqual(1.1);
    expect(computeWelcomeSpeechFallbackMs('short')).toBe(3500);
    expect(computeWelcomeSpeechFallbackMs('x'.repeat(120))).toBe(9000);

    // Gate stays locked while speechDone=false OR browserSpeaking=true, EXCEPT immediately unlocked when voiceMuted=true
    expect(isVerifiedModalSpeechBlocked({ speechDone: false, browserSpeaking: false })).toBe(true);
    expect(isVerifiedModalSpeechBlocked({ speechDone: true, browserSpeaking: true })).toBe(true);
    expect(isVerifiedModalSpeechBlocked({ speechDone: true, browserSpeaking: false })).toBe(false);
    expect(isVerifiedModalSpeechBlocked({ speechDone: false, browserSpeaking: true, voiceMuted: true })).toBe(false);
    expect(KIOSK_VOICE_MUTED_STORAGE_KEY).toBe('drtech_kiosk_voice_muted');
    expect(getSeniorVoiceToggleLabel('th', false)).toContain('เปิดเสียงพากย์ AI อยู่');
    expect(getSeniorVoiceToggleLabel('th', true)).toContain('ปิดเสียงพากย์ AI แล้ว');

    // Localized speech lock strings across Thai, English, Chinese
    const sample = {
      fullName: 'พัทธดนย์ ผ่องอารมย์',
      hn: 'HN-78975',
      nextAppointmentDate: '-',
      confidencePercent: 88,
      twoHandProgressPct: 0,
    };
    const thCopy = getKioskVerifiedModalCopy('th', sample);
    expect(thCopy.speechCornerBadge).toContain('กำลังพูดแนะนำ');
    expect(thCopy.speechListenBanner).toContain('ฟังเสียงแนะนำให้จบ');
    expect(thCopy.speechEarlyRaiseBanner).toContain('รอให้เสียงพูดจบก่อนนะครับ');
    expect(thCopy.gestureReadyPill).toContain('เสียงพูดจบแล้ว');

    const enCopy = getKioskVerifiedModalCopy('en', sample);
    expect(enCopy.speechCornerBadge).toContain('Speaking');
    expect(enCopy.gestureReadyPill).toContain('Guide finished');

    const cnCopy = getKioskVerifiedModalCopy('cn', sample);
    expect(cnCopy.speechCornerBadge).toContain('语音引导');
    expect(cnCopy.gestureReadyPill).toContain('语音引导已结束');

    // Holding BOTH hands for 6 full seconds while speechBlocked=true MUST keep progress strictly at 0
    let holdMs = 0;
    let lastRaisedAtMs = -Infinity;
    let nowMs = 5000;
    for (let i = 0; i < 120; i += 1) {
      nowMs += 50;
      const step = stepVerifiedHandHold({
        bothHandsNow: true,
        speechBlocked: isVerifiedModalSpeechBlocked({ speechDone: false, browserSpeaking: true }),
        nowMs,
        dtMs: 50,
        lastRaisedAtMs,
        holdMs,
      });
      holdMs = step.holdMs;
      lastRaisedAtMs = step.lastRaisedAtMs;
      expect(step.detected).toBe(false);
      expect(step.progress).toBe(0);
      expect(step.confirmed).toBe(false);
    }
    expect(holdMs).toBe(0);

    // Once speech finishes, hold accumulates 0 -> 1.0s over 1000ms
    for (let i = 0; i < 20; i += 1) {
      nowMs += 50;
      const step = stepVerifiedHandHold({
        bothHandsNow: true,
        speechBlocked: isVerifiedModalSpeechBlocked({ speechDone: true, browserSpeaking: false }),
        nowMs,
        dtMs: 50,
        lastRaisedAtMs,
        holdMs,
      });
      holdMs = step.holdMs;
      lastRaisedAtMs = step.lastRaisedAtMs;
      expect(step.confirmed).toBe(false);
    }
    expect(holdMs).toBe(1000);

    // Switching language mid-hold re-locks speechBlocked=true -> resets progress immediately to 0%
    nowMs += 50;
    const relockStep = stepVerifiedHandHold({
      bothHandsNow: true,
      speechBlocked: true,
      nowMs,
      dtMs: 50,
      lastRaisedAtMs,
      holdMs,
    });
    expect(relockStep.holdMs).toBe(0);
    expect(relockStep.progress).toBe(0);
    expect(relockStep.confirmed).toBe(false);

    // Re-holding full 2.0s after second speech finishes confirms cleanly
    holdMs = relockStep.holdMs;
    lastRaisedAtMs = relockStep.lastRaisedAtMs;
    let confirmedAfterRelock = false;
    for (let i = 0; i < 40; i += 1) {
      nowMs += 50;
      const step = stepVerifiedHandHold({
        bothHandsNow: true,
        speechBlocked: false,
        nowMs,
        dtMs: 50,
        lastRaisedAtMs,
        holdMs,
      });
      holdMs = step.holdMs;
      lastRaisedAtMs = step.lastRaisedAtMs;
      confirmedAfterRelock = step.confirmed;
    }
    expect(holdMs).toBe(2000);
    expect(confirmedAfterRelock).toBe(true);
  });

  it('enforces movement plane strictly: forward flexion rejects side abduction and side abduction rejects forward flexion', () => {
    expect(
      resolveExpectedPlaneForExercise({
        name_th: 'ยกแขนตรงไปด้านหน้า (ขวา)',
        name_en: 'Right Shoulder Flexion',
        target_joint: 'right_shoulder',
      }),
    ).toBe('flexion');

    expect(
      resolveExpectedPlaneForExercise({
        name_th: 'กางแขนตรงออกด้านข้าง (ขวา)',
        name_en: 'Right Shoulder Abduction',
        target_joint: 'right_shoulder',
      }),
    ).toBe('abduction');

    // High forward flexion raise: valid for 'flexion'
    const forwardHigh = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.41, y: 0.22, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.40, y: 0.08, z: 0, visibility: 0.99 },
    });
    const flexionHighCheck = measureLiveJointAngleAndTilt(forwardHigh, 'right_shoulder', 'flexion');
    expect(flexionHighCheck.wrongPlaneRaised).toBe(false);
    expect(flexionHighCheck.wrongPlaneBannerTh).toBeNull();
    expect(flexionHighCheck.romDeg).not.toBeNull();
    expect(flexionHighCheck.romDeg!).toBeGreaterThan(140);

    // Mid forward raise (~90 deg foreshortened in 2D webcam view): valid for 'flexion'
    const forwardMid = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.41, y: 0.34, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.40, y: 0.34, z: 0, visibility: 0.99 },
    });
    const flexionMidCheck = measureLiveJointAngleAndTilt(forwardMid, 'right_shoulder', 'flexion');
    expect(flexionMidCheck.wrongPlaneRaised).toBe(false);
    expect(flexionMidCheck.romDeg).not.toBeNull();
    expect(flexionMidCheck.romDeg!).toBeGreaterThanOrEqual(85);
    expect(flexionMidCheck.romDeg!).toBeLessThanOrEqual(98);

    // Side abduction raise: rejected for 'flexion'
    const sideAbduction = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.24, y: 0.34, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.12, y: 0.32, z: 0, visibility: 0.99 },
    });
    const flexionRejectsSide = measureLiveJointAngleAndTilt(sideAbduction, 'right_shoulder', 'flexion');
    expect(flexionRejectsSide.wrongPlaneRaised).toBe(true);
    expect(flexionRejectsSide.romDeg).toBe(0);
    expect(flexionRejectsSide.wrongPlaneBannerTh).toContain('ยกแขนตรงไปด้านหน้า');

    // Side abduction raise: valid for 'abduction'
    const abductionCheck = measureLiveJointAngleAndTilt(sideAbduction, 'right_shoulder', 'abduction');
    expect(abductionCheck.wrongPlaneRaised).toBe(false);
    expect(abductionCheck.wrongPlaneBannerTh).toBeNull();
    expect(abductionCheck.romDeg).not.toBeNull();
    expect(abductionCheck.romDeg!).toBeGreaterThan(90);

    // Forward raise at 90 deg: rejected for 'abduction'
    const abductionRejectsForward = measureLiveJointAngleAndTilt(forwardMid, 'right_shoulder', 'abduction');
    expect(abductionRejectsForward.wrongPlaneRaised).toBe(true);
    expect(abductionRejectsForward.romDeg).toBe(0);
    expect(abductionRejectsForward.wrongPlaneBannerTh).toContain('กางแขนออกด้านข้าง');

    // synthesizeDemoPayload WRONG_PLANE + 3-language Voice Coach translation
    const flexionExercise = {
      ...rightShoulder,
      exercise_id: 'ELDERLY_SH_FLEX_R',
      name_th: '[ผู้สูงอายุ] ยกแขนขวาไปด้านหน้า (ฝึกเอื้อม/สอดแขนเสื้อ)',
      name_en: 'Elderly Care: Right Shoulder Forward Flexion',
      expected_plane: 'flexion' as const,
    };
    const wrongPlanePayload = synthesizeDemoPayload({
      preset: 'WRONG_PLANE',
      romDeg: 0,
      trunkTiltDeg: 2,
      distanceM: 2.0,
      exercise: flexionExercise,
      validReps: 2,
      invalidReps: 0,
      holdRemainingSec: 3,
    });
    expect(wrongPlanePayload.telemetry_analysis.is_form_valid).toBe(false);
    expect(wrongPlanePayload.telemetry_analysis.compensation_detected).toContain('WRONG_PLANE');
    expect(translateVoiceCoachText(wrongPlanePayload.tts_voice_th, 'th')).toContain('ยกแขนตรงไปด้านหน้า');
    expect(translateVoiceCoachText(wrongPlanePayload.tts_voice_th, 'en')).toContain('straight forward');
    expect(translateVoiceCoachText(wrongPlanePayload.tts_voice_th, 'zh')).toContain('向正前方抬起');

    const abductionWrongPayload = synthesizeDemoPayload({
      preset: 'WRONG_PLANE',
      romDeg: 0,
      trunkTiltDeg: 2,
      distanceM: 2.0,
      exercise: {
        ...rightShoulder,
        expected_plane: 'abduction' as const,
      },
      validReps: 2,
      invalidReps: 0,
      holdRemainingSec: 3,
    });
    expect(translateVoiceCoachText(abductionWrongPayload.tts_voice_th, 'th')).toContain('กางแขนออกด้านข้าง');
    expect(translateVoiceCoachText(abductionWrongPayload.tts_voice_th, 'en')).toContain('out to the side');
    expect(translateVoiceCoachText(abductionWrongPayload.tts_voice_th, 'zh')).toContain('向身体侧面外展抬起');
  });

  it('blocks side-to-front trajectory cheating sweeps via 3D/2D plane checks and per-rep trajectory lock until arm is lowered', () => {
    // 1. 3D worldLandmarks diagonal/sideways lift (~55 deg side azimuth) MUST be rejected during forward flexion
    const diagSide2d = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.30, y: 0.33, z: -0.05, visibility: 0.99 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.21, y: 0.27, z: -0.08, visibility: 0.99 },
    });
    const diagSide3d = createNeutralLandmarks({
      [POSE_INDEX.LEFT_SHOULDER]: { x: 0.16, y: 0, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_SHOULDER]: { x: -0.16, y: 0, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_ELBOW]: { x: -0.38, y: -0.06, z: -0.10, visibility: 0.99 },
      [POSE_INDEX.RIGHT_WRIST]: { x: -0.58, y: -0.12, z: -0.18, visibility: 0.99 },
    });
    const diagFlexCheck = measureLiveJointAngleAndTilt(diagSide2d, 'right_shoulder', 'flexion', diagSide3d);
    expect(diagFlexCheck.wrongPlaneRaised).toBe(true);
    expect(diagFlexCheck.romDeg).toBe(0);
    expect(diagFlexCheck.rawPrimaryRomDeg).toBeGreaterThan(50);

    // 2. 3D worldLandmarks forward raise MUST be rejected during side abduction
    const forward3dForAbd = createNeutralLandmarks({
      [POSE_INDEX.LEFT_SHOULDER]: { x: 0.16, y: 0, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_SHOULDER]: { x: -0.16, y: 0, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_ELBOW]: { x: -0.20, y: -0.05, z: -0.26, visibility: 0.99 },
      [POSE_INDEX.RIGHT_WRIST]: { x: -0.22, y: -0.10, z: -0.52, visibility: 0.99 },
    });
    const forward2dForAbd = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.37, y: 0.31, z: -0.15, visibility: 0.99 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.36, y: 0.26, z: -0.30, visibility: 0.99 },
    });
    const fwdAbdCheck = measureLiveJointAngleAndTilt(forward2dForAbd, 'right_shoulder', 'abduction', forward3dForAbd);
    expect(fwdAbdCheck.wrongPlaneRaised).toBe(true);
    expect(fwdAbdCheck.romDeg).toBe(0);

    // 3. Per-Rep Trajectory Lock: lifting arm from the side (85 deg) and swinging horizontally to the front (125 deg)
    //    MUST stay tainted & blocked (cannot pass rep!) until arm is cleanly lowered below 32 deg for 3 frames.
    let lock = createRepPlaneTrajectoryLockState();

    // Two consecutive wrong-plane elevated frames while swinging up from the side -> TAINTED!
    let res = stepRepPlaneTrajectoryLock(lock, {
      expectedPlane: 'flexion',
      rawRomDeg: 58,
      frameWrongPlane: true,
    });
    expect(res.tainted).toBe(false); // 1-frame glitch tolerance
    lock = res.nextState;

    res = stepRepPlaneTrajectoryLock(lock, {
      expectedPlane: 'flexion',
      rawRomDeg: 88,
      frameWrongPlane: true,
    });
    expect(res.tainted).toBe(true);
    expect(res.bannerTh).toContain('ลดแขนลง');
    expect(res.bannerTh).toContain('ยกตรงไปด้านหน้าใหม่');
    lock = res.nextState;

    // User swings arm from the side horizontally to the FRONT at 125 deg (single-frame wrongPlane now false)
    // -> Trajectory lock MUST STAY TAINTED so the cheated rep CANNOT score!
    for (let f = 0; f < 5; f += 1) {
      res = stepRepPlaneTrajectoryLock(lock, {
        expectedPlane: 'flexion',
        rawRomDeg: 125,
        frameWrongPlane: false,
      });
      expect(res.tainted).toBe(true);
      expect(res.bannerTh).toContain('ลดแขนลง');
      lock = res.nextState;
    }

    // User lowers arm cleanly below 32 deg for 3 frames -> lock resets!
    res = stepRepPlaneTrajectoryLock(lock, { expectedPlane: 'flexion', rawRomDeg: 22, frameWrongPlane: false });
    expect(res.tainted).toBe(true);
    lock = res.nextState;
    res = stepRepPlaneTrajectoryLock(lock, { expectedPlane: 'flexion', rawRomDeg: 18, frameWrongPlane: false });
    expect(res.tainted).toBe(true);
    lock = res.nextState;
    res = stepRepPlaneTrajectoryLock(lock, { expectedPlane: 'flexion', rawRomDeg: 15, frameWrongPlane: false });
    expect(res.tainted).toBe(false);
    expect(res.bannerTh).toBeNull();
    lock = res.nextState;

    // Clean straight-forward raise from rest (45 -> 90 -> 125 deg) stays untainted and passes!
    for (const deg of [45, 90, 125, 125]) {
      res = stepRepPlaneTrajectoryLock(lock, {
        expectedPlane: 'flexion',
        rawRomDeg: deg,
        frameWrongPlane: false,
      });
      expect(res.tainted).toBe(false);
      lock = res.nextState;
    }

    // Reverse check for 'abduction': lifting forward then swinging sideways stays tainted until lowered!
    let abdLock = createRepPlaneTrajectoryLockState();
    abdLock = stepRepPlaneTrajectoryLock(abdLock, { expectedPlane: 'abduction', rawRomDeg: 62, frameWrongPlane: true }).nextState;
    const abdTainted = stepRepPlaneTrajectoryLock(abdLock, { expectedPlane: 'abduction', rawRomDeg: 95, frameWrongPlane: true });
    expect(abdTainted.tainted).toBe(true);
    expect(abdTainted.bannerTh).toContain('กางแขนออกด้านข้างใหม่');
    const abdSwingSide = stepRepPlaneTrajectoryLock(abdTainted.nextState, {
      expectedPlane: 'abduction',
      rawRomDeg: 122,
      frameWrongPlane: false,
    });
    expect(abdSwingSide.tainted).toBe(true);
  });

  it('measures forward flexion progressively across 3D X-Y-Z axes without jumping prematurely to 180 deg', () => {
    // 1. Close-up 16:9 webcam framing (hips occluded below frame, shoulderSpanX = 0.28, sh.y = 0.82)
    const eyeLevelCloseUp = createNeutralLandmarks({
      [POSE_INDEX.LEFT_SHOULDER]: { x: 0.64, y: 0.82, z: 0, visibility: 0.99 },
      [POSE_INDEX.LEFT_ELBOW]: { x: 0.66, y: 0.99, z: 0, visibility: 0.99 },
      [POSE_INDEX.LEFT_WRIST]: { x: 0.67, y: 1.15, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_SHOULDER]: { x: 0.36, y: 0.82, z: 0, visibility: 0.99 },
      [POSE_INDEX.LEFT_HIP]: { x: 0.60, y: 1.15, z: 0, visibility: 0.05 },
      [POSE_INDEX.RIGHT_HIP]: { x: 0.40, y: 1.15, z: 0, visibility: 0.05 },
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.36, y: 0.58, z: -0.18, visibility: 0.99 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.36, y: 0.37, z: -0.35, visibility: 0.99 },
    });
    const eyeCheck = measureLiveJointAngleAndTilt(eyeLevelCloseUp, 'right_shoulder', 'flexion');
    expect(eyeCheck.wrongPlaneRaised).toBe(false);
    expect(eyeCheck.romDeg).not.toBeNull();
    expect(eyeCheck.romDeg!).toBeGreaterThanOrEqual(115);
    expect(eyeCheck.romDeg!).toBeLessThanOrEqual(128);
    expect(eyeCheck.xyzVector).not.toBeNull();
    expect(eyeCheck.xyzVector!.z).toBeLessThan(-0.3);

    // 2. Target-level forward raise matching screenshot (wrist.y = 0.16, elbow.y = 0.45) -> ~145..160 deg, NOT 180 deg
    const targetLevelCloseUp = createNeutralLandmarks({
      [POSE_INDEX.LEFT_SHOULDER]: { x: 0.64, y: 0.82, z: 0, visibility: 0.99 },
      [POSE_INDEX.LEFT_ELBOW]: { x: 0.66, y: 0.99, z: 0, visibility: 0.99 },
      [POSE_INDEX.LEFT_WRIST]: { x: 0.67, y: 1.15, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_SHOULDER]: { x: 0.36, y: 0.82, z: 0, visibility: 0.99 },
      [POSE_INDEX.LEFT_HIP]: { x: 0.60, y: 1.15, z: 0, visibility: 0.05 },
      [POSE_INDEX.RIGHT_HIP]: { x: 0.40, y: 1.15, z: 0, visibility: 0.05 },
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.36, y: 0.45, z: -0.12, visibility: 0.99 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.36, y: 0.16, z: -0.22, visibility: 0.99 },
    });
    const targetCheck = measureLiveJointAngleAndTilt(targetLevelCloseUp, 'right_shoulder', 'flexion');
    expect(targetCheck.wrongPlaneRaised).toBe(false);
    expect(targetCheck.romDeg).not.toBeNull();
    expect(targetCheck.romDeg!).toBeGreaterThanOrEqual(145);
    expect(targetCheck.romDeg!).toBeLessThanOrEqual(160);
    expect(targetCheck.xyzVector).not.toBeNull();
    expect(targetCheck.xyzVector!.z).toBeLessThan(-0.3);

    // 3. Explicit 3D worldLandmarks Z depth progression (45 deg -> 90 deg -> 135 deg)
    const world45 = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_SHOULDER]: { x: 0, y: 0, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0, y: 0.212, z: -0.212, visibility: 0.99 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0, y: 0.424, z: -0.424, visibility: 0.99 },
    });
    const pose45 = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.42, y: 0.46, z: -0.11, visibility: 0.99 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.42, y: 0.56, z: -0.22, visibility: 0.99 },
    });
    const check45 = measureLiveJointAngleAndTilt(pose45, 'right_shoulder', 'flexion', world45);
    expect(check45.romDeg!).toBeGreaterThanOrEqual(38);
    expect(check45.romDeg!).toBeLessThanOrEqual(52);
    expect(check45.xyzVector!.z).toBeLessThan(-0.4);

    const world90 = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_SHOULDER]: { x: 0, y: 0, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0, y: 0, z: -0.30, visibility: 0.99 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0, y: 0, z: -0.60, visibility: 0.99 },
    });
    const pose90 = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.42, y: 0.35, z: -0.18, visibility: 0.99 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.42, y: 0.35, z: -0.35, visibility: 0.99 },
    });
    const check90 = measureLiveJointAngleAndTilt(pose90, 'right_shoulder', 'flexion', world90);
    expect(check90.romDeg!).toBeGreaterThanOrEqual(85);
    expect(check90.romDeg!).toBeLessThanOrEqual(95);
    expect(check90.xyzVector!.z).toBeLessThan(-0.9);
  });

  it('waits for current Voice Coach utterance to finish before speaking next prompt and preserves rep completion speech', () => {
    // 1. Active utterance is speaking -> incoming HOLD_PHASE queues after current sentence finishes
    const holdWhileSpeaking = decideVoiceCoachSpeechTurn({
      isCurrentlySpeaking: true,
      incomingText: 'คงท่าค้างไว้ 3 วินาทีครับ',
      incomingLang: 'th',
      incomingState: 'HOLD_PHASE',
      lastSpokenKey: 'th:ค่อยๆ เคลื่อนไหวไปยังเป้าหมาย 145 องศาครับ',
      lastSpokenState: 'ACTIVE_REP',
      lastSpokenLang: 'th',
      elapsedSinceLastSpokenMs: 900,
    });
    expect(holdWhileSpeaking.action).toBe('QUEUE_AFTER_CURRENT');
    expect(holdWhileSpeaking.queuedItem?.text).toBe('คงท่าค้างไว้ 3 วินาทีครับ');
    expect(holdWhileSpeaking.queuedItem?.isCompletion).toBe(false);

    // 2. While HOLD_PHASE is speaking, REP_COMPLETED arrives and queues with isCompletion: true;
    // a subsequent ACTIVE_REP frame must NOT overwrite the queued REP_COMPLETED speech.
    const completionQueued = decideVoiceCoachSpeechTurn({
      isCurrentlySpeaking: true,
      incomingText: 'ครบ 3 วินาทีแล้ว ดีมากครับ ครบ 1 ครั้ง ค่อยๆ เอาแขนลงช้าๆ ครับ',
      incomingLang: 'th',
      incomingState: 'REP_COMPLETED',
      lastSpokenKey: 'th:คงท่าค้างไว้ 3 วินาทีครับ',
      lastSpokenState: 'HOLD_PHASE',
      lastSpokenLang: 'th',
      elapsedSinceLastSpokenMs: 1200,
    });
    expect(completionQueued.action).toBe('QUEUE_AFTER_CURRENT');
    expect(completionQueued.queuedItem?.isCompletion).toBe(true);

    const activeRepAfterCompletion = decideVoiceCoachSpeechTurn({
      isCurrentlySpeaking: true,
      incomingText: 'ค่อยๆ เคลื่อนไหวไปยังเป้าหมาย 145 องศาครับ',
      incomingLang: 'th',
      incomingState: 'ACTIVE_REP',
      lastSpokenKey: 'th:คงท่าค้างไว้ 3 วินาทีครับ',
      lastSpokenState: 'HOLD_PHASE',
      lastSpokenLang: 'th',
      elapsedSinceLastSpokenMs: 1400,
      existingQueued: completionQueued.queuedItem,
    });
    expect(activeRepAfterCompletion.action).toBe('QUEUE_AFTER_CURRENT');
    expect(activeRepAfterCompletion.queuedItem?.isCompletion).toBe(true);
    expect(activeRepAfterCompletion.queuedItem?.text).toContain('ครบ 3 วินาทีแล้ว');

    // 3. While REP_COMPLETED is actively speaking, incoming ACTIVE_REP queues rather than cutting off
    const activeWhileCompletionSpeaking = decideVoiceCoachSpeechTurn({
      isCurrentlySpeaking: true,
      incomingText: 'ค่อยๆ เคลื่อนไหวไปยังเป้าหมาย 145 องศาครับ',
      incomingLang: 'th',
      incomingState: 'ACTIVE_REP',
      lastSpokenKey: 'th:ครบ 3 วินาทีแล้ว ดีมากครับ ครบ 1 ครั้ง ค่อยๆ เอาแขนลงช้าๆ ครับ',
      lastSpokenState: 'REP_COMPLETED',
      lastSpokenLang: 'th',
      elapsedSinceLastSpokenMs: 800,
    });
    expect(activeWhileCompletionSpeaking.action).toBe('QUEUE_AFTER_CURRENT');

    // 4. Duplicate HOLD_PHASE 1s countdown ticks within 4500ms are skipped even when idle
    const holdTickSkipped = decideVoiceCoachSpeechTurn({
      isCurrentlySpeaking: false,
      incomingText: 'ดีมากครับ ค้างท่าไว้อีก 2 วินาที',
      incomingLang: 'th',
      incomingState: 'HOLD_PHASE',
      lastSpokenKey: 'th:คงท่าค้างไว้ 3 วินาทีครับ',
      lastSpokenState: 'HOLD_PHASE',
      lastSpokenLang: 'th',
      elapsedSinceLastSpokenMs: 2100,
    });
    expect(holdTickSkipped.action).toBe('SKIP');

    // 5. EMERGENCY_HALT and explicit forceInterrupt bypass the wait immediately
    const emergencyDecision = decideVoiceCoachSpeechTurn({
      isCurrentlySpeaking: true,
      incomingText: 'หยุดฉุกเฉินครับ กรุณานั่งพัก',
      incomingLang: 'th',
      incomingState: 'EMERGENCY_HALT',
      lastSpokenKey: 'th:ค่อยๆ เคลื่อนไหวไปยังเป้าหมาย 145 องศาครับ',
      lastSpokenState: 'ACTIVE_REP',
      lastSpokenLang: 'th',
      elapsedSinceLastSpokenMs: 400,
    });
    expect(emergencyDecision.action).toBe('SPEAK_IMMEDIATELY');

    const manualReplayDecision = decideVoiceCoachSpeechTurn({
      isCurrentlySpeaking: true,
      forceInterrupt: true,
      incomingText: 'Please raise your arm straight forward.',
      incomingLang: 'en',
      incomingState: 'ACTIVE_REP',
      lastSpokenKey: 'th:ค่อยๆ เคลื่อนไหวไปยังเป้าหมาย 145 องศาครับ',
      lastSpokenState: 'ACTIVE_REP',
      lastSpokenLang: 'th',
      elapsedSinceLastSpokenMs: 400,
    });
    expect(manualReplayDecision.action).toBe('SPEAK_IMMEDIATELY');
  });

  it('enforces a strict 5-second quiet gap before repeating the exact same rehab phrase a 2nd time', () => {
    expect(VOICE_COACH_SAME_PHRASE_COOLDOWN_MS).toBe(5000);

    // 1. Direct repeat (A -> A) at 4999ms after finishing is skipped with remaining retryAfterMs
    const directTooSoon = decideVoiceCoachSpeechTurn({
      isCurrentlySpeaking: false,
      incomingText: 'ค่อยๆ เคลื่อนไหวไปยังเป้าหมาย 125 องศาครับ',
      incomingLang: 'th',
      incomingState: 'ACTIVE_REP',
      lastSpokenKey: 'th:ค่อยๆ เคลื่อนไหวไปยังเป้าหมาย 125 องศาครับ',
      lastSpokenState: 'ACTIVE_REP',
      lastSpokenLang: 'th',
      elapsedSinceLastSpokenMs: 4999,
      elapsedSinceSamePhraseEndedMs: 4999,
    });
    expect(directTooSoon.action).toBe('SKIP');
    expect(directTooSoon.retryAfterMs).toBe(1);

    // 2. Interleaved repeat (A -> B -> A) within 5 seconds of A finishing is STILL skipped
    const interleavedTooSoon = decideVoiceCoachSpeechTurn({
      isCurrentlySpeaking: false,
      incomingText: 'กรุณาถอยห่างให้เห็นช่วงไหล่และลำตัว',
      incomingLang: 'th',
      incomingState: 'ACTIVE_REP',
      lastSpokenKey: 'th:ค่อยๆ เคลื่อนไหวไปยังเป้าหมาย 125 องศาครับ',
      lastSpokenState: 'ACTIVE_REP',
      lastSpokenLang: 'th',
      elapsedSinceLastSpokenMs: 1200,
      elapsedSinceSamePhraseEndedMs: 3200,
    });
    expect(interleavedTooSoon.action).toBe('SKIP');
    expect(interleavedTooSoon.retryAfterMs).toBe(1800);

    // 3. Once a full 5000ms has elapsed since the same phrase finished, round 2 speaks cleanly
    const afterFiveSeconds = decideVoiceCoachSpeechTurn({
      isCurrentlySpeaking: false,
      incomingText: 'กรุณาถอยห่างให้เห็นช่วงไหล่และลำตัว',
      incomingLang: 'th',
      incomingState: 'ACTIVE_REP',
      lastSpokenKey: 'th:ค่อยๆ เคลื่อนไหวไปยังเป้าหมาย 125 องศาครับ',
      lastSpokenState: 'ACTIVE_REP',
      lastSpokenLang: 'th',
      elapsedSinceLastSpokenMs: 1200,
      elapsedSinceSamePhraseEndedMs: 5000,
    });
    expect(afterFiveSeconds.action).toBe('SPEAK_IMMEDIATELY');

    // 4. A different new phrase (never spoken before) plays immediately without waiting 5 seconds
    const differentPhrase = decideVoiceCoachSpeechTurn({
      isCurrentlySpeaking: false,
      incomingText: 'ยืดตัวตรงครับ อย่าเอียงลำตัวช่วยยกนะครับ',
      incomingLang: 'th',
      incomingState: 'ACTIVE_REP',
      lastSpokenKey: 'th:ค่อยๆ เคลื่อนไหวไปยังเป้าหมาย 125 องศาครับ',
      lastSpokenState: 'ACTIVE_REP',
      lastSpokenLang: 'th',
      elapsedSinceLastSpokenMs: 900,
      elapsedSinceSamePhraseEndedMs: undefined,
    });
    expect(differentPhrase.action).toBe('SPEAK_IMMEDIATELY');

    // 5. Emergency halt & manual replay bypass the 5-second repeat cooldown immediately
    const emergencyBypass = decideVoiceCoachSpeechTurn({
      isCurrentlySpeaking: false,
      incomingText: 'หยุดพักทันทีนะครับ ระบบกำลังเรียกเจ้าหน้าที่ดูแล',
      incomingLang: 'th',
      incomingState: 'EMERGENCY_HALT',
      lastSpokenKey: 'th:หยุดพักทันทีนะครับ ระบบกำลังเรียกเจ้าหน้าที่ดูแล',
      lastSpokenState: 'EMERGENCY_HALT',
      lastSpokenLang: 'th',
      elapsedSinceLastSpokenMs: 500,
      elapsedSinceSamePhraseEndedMs: 500,
    });
    expect(emergencyBypass.action).toBe('SPEAK_IMMEDIATELY');
  });

  it('supports toggling real-time form assessment master switch and individual rules ON/OFF', () => {
    expect(DEFAULT_FORM_ASSESSMENT_RULES).toEqual({
      enabled: true,
      limb: true,
      plane: true,
      trunk: true,
      posture: true,
      velocity: true,
      identity: true,
    });

    const ruleKeys = ['limb', 'plane', 'trunk', 'posture', 'velocity', 'identity'] as const;
    for (const key of ruleKeys) {
      expect(isFormRuleActive(DEFAULT_FORM_ASSESSMENT_RULES, key)).toBe(true);
    }

    // Master switch OFF disables every rule immediately without mutating per-rule preferences
    const masterDisabled = { ...DEFAULT_FORM_ASSESSMENT_RULES, enabled: false };
    for (const key of ruleKeys) {
      expect(isFormRuleActive(masterDisabled, key)).toBe(false);
    }

    // Individual rule toggle turns OFF only the targeted rule while keeping others ON
    const planeOnlyDisabled = { ...DEFAULT_FORM_ASSESSMENT_RULES, plane: false, trunk: false };
    expect(isFormRuleActive(planeOnlyDisabled, 'plane')).toBe(false);
    expect(isFormRuleActive(planeOnlyDisabled, 'trunk')).toBe(false);
    expect(isFormRuleActive(planeOnlyDisabled, 'limb')).toBe(true);
    expect(isFormRuleActive(planeOnlyDisabled, 'posture')).toBe(true);
    expect(isFormRuleActive(planeOnlyDisabled, 'velocity')).toBe(true);
    expect(isFormRuleActive(planeOnlyDisabled, 'identity')).toBe(true);
  });

  it('builds 3-language entry voice narrations within 190 chars for completed-today, rest-day, and scheduled overview screens', () => {
    const langs = ['th', 'en', 'cn'] as const;
    const statuses = ['completed_today', 'rest_day', 'scheduled_today'] as const;
    for (const status of statuses) {
      for (const lang of langs) {
        const text = getKioskOverviewVoiceNarration(lang, {
          status,
          fullName: 'Pize',
          handSide: 'left',
        });
        expect(text).toContain('Pize');
        expect(text.length).toBeGreaterThan(10);
        expect(text.length).toBeLessThanOrEqual(190);
      }
    }
    expect(
      getKioskOverviewVoiceNarration('th', { status: 'completed_today', fullName: 'Pize' }),
    ).toContain('คุณได้ทำการกายภาพของวันนี้ไปแล้ว');
    expect(
      getKioskOverviewVoiceNarration('en', { status: 'completed_today', fullName: 'Pize' }),
    ).toContain("already completed today's physical therapy");
    expect(
      getKioskOverviewVoiceNarration('cn', { status: 'completed_today', fullName: 'Pize' }),
    ).toContain('您今天已完成物理康复训练');
    expect(
      getKioskOverviewVoiceNarration('th', {
        status: 'scheduled_today',
        fullName: 'Pize',
        handSide: 'right',
      }),
    ).toContain('มือขวา');

    // Camera-free overview voice narration when handSide is omitted
    const cameraFreeTh = getKioskOverviewVoiceNarration('th', {
      status: 'scheduled_today',
      fullName: 'Pize',
    });
    expect(cameraFreeTh).toContain('เริ่มการกายภาพบำบัด');
    expect(cameraFreeTh).not.toContain('กล้อง');
    const appSource = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    expect(appSource).toContain('data-testid="kiosk-overview-program-card"');
    expect(appSource).toContain('data-testid="kiosk-overview-start-rehab-btn"');
    expect(appSource).not.toContain('<RandomHandStartPrompt');
  });

  it('strips accidental knee default prefix when followed by chosen exercises while keeping explicit knee programs', () => {
    const baseItem = { patientId: 'p1', ptId: 'pt1', scheduledDate: '2026-11-15', sets: 3, reps: 10, status: 'ACTIVE' as const };
    const contaminated = [
      { ...baseItem, id: 's1', exerciseId: 'ex-13' },
      { ...baseItem, id: 's2', exerciseId: 'ex-14' },
      { ...baseItem, id: 's3', exerciseId: 'ex-26' },
      { ...baseItem, id: 's4', exerciseId: 'ELDERLY_SH_FLEX_R' },
      { ...baseItem, id: 's5', exerciseId: 'ELDERLY_SH_ABD_R' },
      { ...baseItem, id: 's6', exerciseId: 'ELDERLY_SH_FLEX_L' },
      { ...baseItem, id: 's7', exerciseId: 'ELDERLY_SH_ABD_L' },
    ];
    const cleaned = sanitizeAccidentalDefaultKneePrefix(contaminated);
    expect(cleaned.map((x) => x.exerciseId)).toEqual([
      'ELDERLY_SH_FLEX_R',
      'ELDERLY_SH_ABD_R',
      'ELDERLY_SH_FLEX_L',
      'ELDERLY_SH_ABD_L',
    ]);

    const pureKnee = contaminated.slice(0, 3);
    expect(sanitizeAccidentalDefaultKneePrefix(pureKnee).map((x) => x.exerciseId)).toEqual([
      'ex-13',
      'ex-14',
      'ex-26',
    ]);

    const todayResolved = resolveTodayPatientSchedule({
      rehabSchedules: contaminated,
      now: new Date('2026-11-15T10:00:00'),
    });
    expect(todayResolved.todayExercises.map((e) => e.exerciseId)).toEqual([
      'ELDERLY_SH_FLEX_R',
      'ELDERLY_SH_ABD_R',
      'ELDERLY_SH_FLEX_L',
      'ELDERLY_SH_ABD_L',
    ]);

    const restDayFallback = resolvePrescribedExercisesFromSchedules([
      { ...contaminated[3], scheduledDate: '2026-11-20' },
      { ...contaminated[5], scheduledDate: '2026-11-20' },
    ]);
    expect(restDayFallback.map((e) => e.exerciseId)).toEqual(['ELDERLY_SH_FLEX_R', 'ELDERLY_SH_FLEX_L']);
  });

  it('tracks full 0..180 deg shoulder range without overhead ceiling and returns null for out-of-frame knees', () => {
    // Seated distance (~1.8m, shoulderSpanX = 0.17, hips below frame)
    const seatedRest = createNeutralLandmarks({
      [POSE_INDEX.LEFT_SHOULDER]: { x: 0.585, y: 0.82, z: 0, visibility: 0.99 },
      [POSE_INDEX.LEFT_ELBOW]: { x: 0.60, y: 0.98, z: 0, visibility: 0.99 },
      [POSE_INDEX.LEFT_WRIST]: { x: 0.60, y: 1.12, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_SHOULDER]: { x: 0.415, y: 0.82, z: 0, visibility: 0.99 },
      [POSE_INDEX.LEFT_HIP]: { x: 0.56, y: 1.25, z: 0, visibility: 0.02 },
      [POSE_INDEX.RIGHT_HIP]: { x: 0.44, y: 1.25, z: 0, visibility: 0.02 },
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.41, y: 0.96, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.41, y: 0.99, z: 0, visibility: 0.99 },
    });
    const restCheck = measureLiveJointAngleAndTilt(seatedRest, 'right_shoulder', 'flexion');
    expect(restCheck.romDeg).not.toBeNull();
    expect(restCheck.romDeg!).toBeLessThan(12);

    const seatedOverhead = createNeutralLandmarks({
      [POSE_INDEX.LEFT_SHOULDER]: { x: 0.585, y: 0.86, z: 0, visibility: 0.99 },
      [POSE_INDEX.LEFT_ELBOW]: { x: 0.60, y: 1.02, z: 0, visibility: 0.99 },
      [POSE_INDEX.LEFT_WRIST]: { x: 0.60, y: 1.18, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_SHOULDER]: { x: 0.415, y: 0.86, z: 0, visibility: 0.99 },
      [POSE_INDEX.LEFT_HIP]: { x: 0.56, y: 1.25, z: 0, visibility: 0.02 },
      [POSE_INDEX.RIGHT_HIP]: { x: 0.44, y: 1.25, z: 0, visibility: 0.02 },
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.415, y: 0.63, z: -0.02, visibility: 0.99 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.415, y: 0.40, z: -0.03, visibility: 0.99 },
    });
    const overhead2dCheck = measureLiveJointAngleAndTilt(seatedOverhead, 'right_shoulder', 'flexion');
    expect(overhead2dCheck.romDeg).not.toBeNull();
    expect(overhead2dCheck.romDeg!).toBeGreaterThanOrEqual(168);

    // With worldLandmarks straight overhead -> ~172..180 deg even under extreme 2D foreshortening
    const worldOverhead = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_SHOULDER]: { x: 0, y: 0, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0, y: -0.28, z: -0.02, visibility: 0.99 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0, y: -0.56, z: -0.04, visibility: 0.99 },
    });
    const worldOverheadCheck = measureLiveJointAngleAndTilt(
      seatedOverhead,
      'right_shoulder',
      'flexion',
      worldOverhead,
    );
    expect(worldOverheadCheck.romDeg).not.toBeNull();
    expect(worldOverheadCheck.romDeg!).toBeGreaterThanOrEqual(170);

    // Out-of-frame knees (only head/shoulders visible) return null instead of static 170 deg
    const upperBodyOnly = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_HIP]: { x: 0.44, y: 1.1, z: 0, visibility: 0.3 },
      [POSE_INDEX.LEFT_HIP]: { x: 0.56, y: 1.1, z: 0, visibility: 0.3 },
      [POSE_INDEX.RIGHT_KNEE]: { x: 0.44, y: 1.35, z: 0, visibility: 0.04 },
      [POSE_INDEX.RIGHT_ANKLE]: { x: 0.44, y: 1.55, z: 0, visibility: 0.02 },
    });
    const kneeOutCheck = measureLiveJointAngleAndTilt(upperBodyOnly, 'right_knee');
    expect(kneeOutCheck.romDeg).toBeNull();
  });

  it('stabilizes torso anchor when hand occlusion collapses shoulders and rescues foreshortened forward reach without false WRONG_PLANE', () => {
    // 1. Valid baseline frame establishes anatomical torso anchor
    const validTorsoFrame = createNeutralLandmarks({
      [POSE_INDEX.LEFT_SHOULDER]: { x: 0.62, y: 0.55, z: 0, visibility: 0.96 },
      [POSE_INDEX.RIGHT_SHOULDER]: { x: 0.38, y: 0.55, z: 0, visibility: 0.96 },
      [POSE_INDEX.NOSE]: { x: 0.5, y: 0.38, z: -0.05, visibility: 0.96 },
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.41, y: 0.56, z: -0.15, visibility: 0.92 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.44, y: 0.58, z: -0.32, visibility: 0.92 },
    });
    const baseStab = sanitizeAndStabilizePoseLandmarks(validTorsoFrame, null, 'right_shoulder');
    expect(baseStab.occludedFallback).toBe(false);
    expect(baseStab.anchor).not.toBeNull();

    // 2. Occluded frame where MediaPipe collapses shoulders/hips/knees onto outstretched hand at center
    const collapsedHandFrame = createNeutralLandmarks({
      [POSE_INDEX.LEFT_SHOULDER]: { x: 0.49, y: 0.52, z: 0, visibility: 0.72 },
      [POSE_INDEX.RIGHT_SHOULDER]: { x: 0.44, y: 0.56, z: 0, visibility: 0.75 },
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.46, y: 0.56, z: -0.08, visibility: 0.85 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.45, y: 0.56, z: -0.12, visibility: 0.95 },
      [POSE_INDEX.LEFT_HIP]: { x: 0.5, y: 0.58, z: 0, visibility: 0.45 },
      [POSE_INDEX.RIGHT_HIP]: { x: 0.45, y: 0.58, z: 0, visibility: 0.45 },
      [POSE_INDEX.RIGHT_KNEE]: { x: 0.46, y: 0.61, z: 0, visibility: 0.4 },
    });
    const rescuedStab = sanitizeAndStabilizePoseLandmarks(
      collapsedHandFrame,
      baseStab.anchor,
      'right_shoulder',
    );
    expect(rescuedStab.occludedFallback).toBe(true);
    expect(rescuedStab.landmarks[POSE_INDEX.LEFT_SHOULDER].x).toBe(0.62);
    expect(rescuedStab.landmarks[POSE_INDEX.RIGHT_SHOULDER].x).toBe(0.38);
    expect(rescuedStab.landmarks[POSE_INDEX.LEFT_HIP].visibility).toBe(0);
    expect(rescuedStab.landmarks[POSE_INDEX.RIGHT_KNEE].visibility).toBe(0);

    // 3. Even if worldLandmarks under-reports 3D depth (~34 deg) under hand self-occlusion,
    // foreshortened forward reach measures ~75..98 deg and NEVER triggers WRONG_PLANE or TRUNK_LEAN
    const noisyWorldOcclusion = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_SHOULDER]: { x: 0, y: 0, z: 0, visibility: 0.95 },
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.02, y: 0.16, z: -0.11, visibility: 0.85 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.03, y: 0.30, z: -0.20, visibility: 0.9 },
    });
    const stabilizedForwardFrame = sanitizeAndStabilizePoseLandmarks(
      createNeutralLandmarks({
        [POSE_INDEX.LEFT_SHOULDER]: { x: 0.62, y: 0.55, z: 0, visibility: 0.96 },
        [POSE_INDEX.RIGHT_SHOULDER]: { x: 0.38, y: 0.55, z: 0, visibility: 0.96 },
        [POSE_INDEX.LEFT_HIP]: { x: 0.58, y: 1.05, z: 0, visibility: 0.05 },
        [POSE_INDEX.RIGHT_HIP]: { x: 0.42, y: 1.05, z: 0, visibility: 0.05 },
        [POSE_INDEX.RIGHT_ELBOW]: { x: 0.41, y: 0.57, z: -0.05, visibility: 0.9 },
        [POSE_INDEX.RIGHT_WRIST]: { x: 0.44, y: 0.58, z: -0.06, visibility: 0.95 },
      }),
      baseStab.anchor,
      'right_shoulder',
    ).landmarks;
    const forwardOcclusionCheck = measureLiveJointAngleAndTilt(
      stabilizedForwardFrame,
      'right_shoulder',
      'flexion',
      noisyWorldOcclusion,
    );
    expect(forwardOcclusionCheck.wrongPlaneRaised).toBe(false);
    expect(forwardOcclusionCheck.trunkTiltDeg).toBeLessThan(10);
    expect(forwardOcclusionCheck.romDeg).not.toBeNull();
    expect(forwardOcclusionCheck.romDeg!).toBeGreaterThanOrEqual(75);
    expect(forwardOcclusionCheck.romDeg!).toBeLessThanOrEqual(100);
  });

  it('tracks rapid bending down without freezing shoulders, repairs out-of-frame overhead wrists, and detects elbow flexion/neck/hip-march accurately', () => {
    const baseline = sanitizeAndStabilizePoseLandmarks(
      createNeutralLandmarks({
        [POSE_INDEX.LEFT_SHOULDER]: { x: 0.62, y: 0.45, z: 0, visibility: 0.96 },
        [POSE_INDEX.RIGHT_SHOULDER]: { x: 0.38, y: 0.45, z: 0, visibility: 0.96 },
      }),
      null,
      'right_shoulder',
    );
    expect(baseline.occludedFallback).toBe(false);

    // Rapid bend downward with tilted shoulders (midJump > 0.20) must follow live without freezing
    const bentDown = sanitizeAndStabilizePoseLandmarks(
      createNeutralLandmarks({
        [POSE_INDEX.LEFT_SHOULDER]: { x: 0.63, y: 0.68, z: -0.04, visibility: 0.9 },
        [POSE_INDEX.RIGHT_SHOULDER]: { x: 0.39, y: 0.78, z: -0.04, visibility: 0.88 },
      }),
      baseline.anchor,
      'right_shoulder',
    );
    expect(bentDown.occludedFallback).toBe(false);
    expect(bentDown.landmarks[POSE_INDEX.RIGHT_SHOULDER].y).toBeCloseTo(0.78, 2);

    // Collapsed torso span (< 0.085) falls back to anchor
    const collapsed = sanitizeAndStabilizePoseLandmarks(
      createNeutralLandmarks({
        [POSE_INDEX.LEFT_SHOULDER]: { x: 0.52, y: 0.6, z: 0, visibility: 0.8 },
        [POSE_INDEX.RIGHT_SHOULDER]: { x: 0.46, y: 0.6, z: 0, visibility: 0.8 },
      }),
      bentDown.anchor,
      'right_shoulder',
    );
    expect(collapsed.occludedFallback).toBe(true);

    // Overhead out-of-frame wrist foldback repair
    const overheadFoldback = sanitizeAndStabilizePoseLandmarks(
      createNeutralLandmarks({
        [POSE_INDEX.LEFT_SHOULDER]: { x: 0.62, y: 0.55, z: 0, visibility: 0.95 },
        [POSE_INDEX.RIGHT_SHOULDER]: { x: 0.38, y: 0.55, z: 0, visibility: 0.95 },
        [POSE_INDEX.RIGHT_ELBOW]: { x: 0.38, y: 0.32, z: 0, visibility: 0.88 },
        [POSE_INDEX.RIGHT_WRIST]: { x: 0.42, y: 0.75, z: 0, visibility: 0.35 },
      }),
      baseline.anchor,
      'right_shoulder',
    );
    expect(overheadFoldback.landmarks[POSE_INDEX.RIGHT_WRIST].y).toBeLessThan(
      overheadFoldback.landmarks[POSE_INDEX.RIGHT_ELBOW].y,
    );

    // Elbow flexion exercise (ELDERLY_ELB_FLEX_EXT_R): hanging arm < 20 deg vs flexed curl >= 85 deg
    const elbowMeta = {
      exercise_id: 'ELDERLY_ELB_FLEX_EXT_R',
      name_th: '[ผู้สูงอายุ] งอ-เหยียดข้อศอกขวา (ดึงแขนเสื้อ/ป้อนอาหาร)',
      name_en: 'Elderly Care: Right Elbow Flexion & Extension',
    };
    const hangingElbow = createNeutralLandmarks({
      [POSE_INDEX.LEFT_SHOULDER]: { x: 0.62, y: 0.4, z: 0, visibility: 0.95 },
      [POSE_INDEX.RIGHT_SHOULDER]: { x: 0.38, y: 0.4, z: 0, visibility: 0.95 },
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.36, y: 0.58, z: 0, visibility: 0.95 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.35, y: 0.76, z: 0, visibility: 0.95 },
    });
    const hangingCheck = measureLiveJointAngleAndTilt(
      hangingElbow,
      'right_shoulder',
      'any',
      undefined,
      elbowMeta,
    );
    expect(hangingCheck.romDeg).not.toBeNull();
    expect(hangingCheck.romDeg!).toBeLessThan(20);

    const flexedElbow = createNeutralLandmarks({
      [POSE_INDEX.LEFT_SHOULDER]: { x: 0.62, y: 0.4, z: 0, visibility: 0.95 },
      [POSE_INDEX.RIGHT_SHOULDER]: { x: 0.38, y: 0.4, z: 0, visibility: 0.95 },
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.37, y: 0.6, z: 0, visibility: 0.95 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.38, y: 0.44, z: -0.05, visibility: 0.95 },
    });
    const flexedCheck = measureLiveJointAngleAndTilt(
      flexedElbow,
      'right_shoulder',
      'any',
      undefined,
      elbowMeta,
    );
    expect(flexedCheck.wrongPlaneRaised).toBe(false);
    expect(flexedCheck.romDeg).not.toBeNull();
    expect(flexedCheck.romDeg!).toBeGreaterThanOrEqual(85);

    // MOPH neck lateral tilt (MOPH_NECK_TILT_R) & MOPH Elderly neck turn (MOPH_NECK_TURN_BILATERAL)
    const neckTilted = createNeutralLandmarks({
      [POSE_INDEX.NOSE]: { x: 0.43, y: 0.28, z: 0, visibility: 0.95 },
      [POSE_INDEX.LEFT_SHOULDER]: { x: 0.62, y: 0.45, z: 0, visibility: 0.95 },
      [POSE_INDEX.RIGHT_SHOULDER]: { x: 0.38, y: 0.45, z: 0, visibility: 0.95 },
    });
    const neckCheck = measureLiveJointAngleAndTilt(neckTilted, 'spine', 'any', undefined, {
      exercise_id: 'MOPH_NECK_TILT_R',
      name_th: 'เอียงคอขวาช้าๆ',
    });
    expect(neckCheck.romDeg).not.toBeNull();
    expect(neckCheck.romDeg!).toBeGreaterThanOrEqual(25);

    const neckTurned = createNeutralLandmarks({
      [POSE_INDEX.NOSE]: { x: 0.56, y: 0.25, z: 0, visibility: 0.95 },
      [POSE_INDEX.LEFT_EAR]: { x: 0.57, y: 0.25, z: 0, visibility: 0.95 },
      [POSE_INDEX.RIGHT_EAR]: { x: 0.43, y: 0.25, z: 0, visibility: 0.95 },
    });
    const neckTurnCheck = measureLiveJointAngleAndTilt(neckTurned, 'spine', 'neck_turn', undefined, {
      exercise_id: 'MOPH_NECK_TURN_BILATERAL',
      name_th: 'หันศีรษะมองซ้าย-ขวาช้าๆ',
    });
    expect(neckTurnCheck.romDeg).not.toBeNull();
    expect(neckTurnCheck.romDeg!).toBeGreaterThanOrEqual(40);

    // Cross-body reach (ELDERLY_CROSS_BODY_R), Scapular protraction (ELDERLY_SCAP_PROTRACT_R), Hand-to-head, Thumb pinch
    const crossBody = createNeutralLandmarks({
      [POSE_INDEX.LEFT_SHOULDER]: { x: 0.62, y: 0.4, z: 0, visibility: 0.95 },
      [POSE_INDEX.RIGHT_SHOULDER]: { x: 0.38, y: 0.4, z: 0, visibility: 0.95 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.61, y: 0.43, z: -0.08, visibility: 0.95 },
    });
    const crossCheck = measureLiveJointAngleAndTilt(crossBody, 'right_shoulder', 'cross_body', undefined, {
      exercise_id: 'ELDERLY_CROSS_BODY_R',
      name_th: 'เอื้อมมือขวาแตะไหล่ซ้าย',
    });
    expect(crossCheck.romDeg!).toBeGreaterThanOrEqual(75);

    const pinchPose = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_SHOULDER]: { x: 0.38, y: 0.4, z: 0, visibility: 0.95 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.36, y: 0.42, z: -0.1, visibility: 0.95 },
      [POSE_INDEX.RIGHT_INDEX]: { x: 0.36, y: 0.32, z: -0.1, visibility: 0.95 },
      [POSE_INDEX.RIGHT_THUMB]: { x: 0.37, y: 0.33, z: -0.1, visibility: 0.95 },
    });
    const pinchCheck = measureLiveJointAngleAndTilt(pinchPose, 'right_shoulder', 'thumb_pinch', undefined, {
      exercise_id: 'ELDERLY_THUMB_PINCH_R',
      name_th: 'จีบนิ้วโป้งแตะปลายนิ้วมือขวา',
    });
    expect(pinchCheck.romDeg!).toBeGreaterThanOrEqual(45);
  });

  it('smooths landmarks via Fixed EMA and velocity-based Adaptive EMA and resets cleanly', () => {
    const fixedSmoother = new LandmarkSmoother({ alpha: 0.3, adaptive: false });
    const frame0 = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.4, y: 0.5, z: 0, visibility: 0.95 },
    });
    const out0 = fixedSmoother.apply(frame0);
    expect(out0[POSE_INDEX.RIGHT_WRIST].y).toBeCloseTo(0.5, 5);

    const frame1 = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.4, y: 0.6, z: 0, visibility: 0.95 },
    });
    const out1 = fixedSmoother.apply(frame1);
    // S_1 = 0.3 * 0.6 + 0.7 * 0.5 = 0.53
    expect(out1[POSE_INDEX.RIGHT_WRIST].y).toBeCloseTo(0.53, 5);

    const adaptiveSmoother = new LandmarkSmoother({
      alpha: 0.25,
      adaptive: true,
      minAlpha: 0.1,
      maxAlpha: 0.8,
      velocityScale: 15.0,
    });
    adaptiveSmoother.apply(frame0);
    // Small stationary jitter (delta = 0.001 -> alpha = 0.1 + 0.015 = 0.115)
    const jitterFrame = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.4, y: 0.501, z: 0, visibility: 0.95 },
    });
    const jitterOut = adaptiveSmoother.apply(jitterFrame);
    expect(jitterOut[POSE_INDEX.RIGHT_WRIST].y).toBeCloseTo(0.5 + 0.001 * 0.115, 5);

    // Fast movement (delta ~ 0.10 -> velocity*scale = 1.5 -> clamped to maxAlpha = 0.8)
    const fastFrame = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.4, y: 0.600115, z: 0, visibility: 0.95 },
    });
    const fastOut = adaptiveSmoother.apply(fastFrame);
    const prevY = jitterOut[POSE_INDEX.RIGHT_WRIST].y;
    expect(fastOut[POSE_INDEX.RIGHT_WRIST].y).toBeCloseTo(
      prevY + 0.8 * (0.600115 - prevY),
      5,
    );

    adaptiveSmoother.reset();
    const afterReset = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.2, y: 0.25, z: 0, visibility: 0.95 },
    });
    expect(adaptiveSmoother.apply(afterReset)[POSE_INDEX.RIGHT_WRIST].y).toBeCloseTo(0.25, 5);
  });

  it('rejects out-of-frame or anatomically hallucinated knees even with worldLandmarks and flags bent-elbow or shoulder-shrug compensations', () => {
    const fakeWorldLeg = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_HIP]: { x: 0.1, y: 0, z: 0, visibility: 0.95 },
      [POSE_INDEX.RIGHT_KNEE]: { x: 0.1, y: 0.4, z: 0, visibility: 0.95 },
      [POSE_INDEX.RIGHT_ANKLE]: { x: 0.1, y: 0.8, z: -0.05, visibility: 0.95 },
    });

    // 1a. Low visibility (< 0.55) leg landmarks + straight worldLandmarks must NOT produce ~170 deg
    const lowVisLeg = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_HIP]: { x: 0.44, y: 0.65, z: 0, visibility: 0.35 },
      [POSE_INDEX.RIGHT_KNEE]: { x: 0.44, y: 0.8, z: 0, visibility: 0.35 },
      [POSE_INDEX.RIGHT_ANKLE]: { x: 0.44, y: 0.95, z: 0, visibility: 0.35 },
    });
    const lowVisResult = measureLiveJointAngleAndTilt(
      lowVisLeg,
      'right_knee',
      'any',
      fakeWorldLeg,
    );
    expect(lowVisResult.romDeg).toBeNull();
    expect(lowVisResult.lowVisibilityAlertTh).toContain('มองไม่เห็นสะโพก-เข่า-ข้อเท้าชัดเจน');

    // 1b. High visibility but anatomically invalid vertical order (hip <= maxShY + 0.10) must also return null
    const hallucinatedChestHip = createNeutralLandmarks({
      [POSE_INDEX.LEFT_SHOULDER]: { x: 0.62, y: 0.72, z: 0, visibility: 0.96 },
      [POSE_INDEX.RIGHT_SHOULDER]: { x: 0.38, y: 0.72, z: 0, visibility: 0.96 },
      [POSE_INDEX.RIGHT_HIP]: { x: 0.44, y: 0.78, z: 0, visibility: 0.85 },
      [POSE_INDEX.RIGHT_KNEE]: { x: 0.44, y: 0.86, z: 0, visibility: 0.85 },
      [POSE_INDEX.RIGHT_ANKLE]: { x: 0.44, y: 0.94, z: 0, visibility: 0.85 },
    });
    const chestHipResult = measureLiveJointAngleAndTilt(
      hallucinatedChestHip,
      'right_knee',
      'any',
      fakeWorldLeg,
    );
    expect(chestHipResult.romDeg).toBeNull();
    expect(chestHipResult.lowVisibilityAlertTh).toContain('มองไม่เห็นสะโพก-เข่า-ข้อเท้าชัดเจน');

    // 2a. Shoulder abduction with bent elbow (< 138 deg) triggers postureCompensated & elbow banner
    const bentElbow2d = createNeutralLandmarks({
      [POSE_INDEX.LEFT_SHOULDER]: { x: 0.58, y: 0.4, z: 0, visibility: 0.98 },
      [POSE_INDEX.RIGHT_SHOULDER]: { x: 0.42, y: 0.4, z: 0, visibility: 0.98 },
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.24, y: 0.4, z: 0, visibility: 0.98 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.24, y: 0.22, z: 0, visibility: 0.98 },
    });
    const bentElbow3d = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_SHOULDER]: { x: 0, y: 0, z: 0, visibility: 0.98 },
      [POSE_INDEX.RIGHT_ELBOW]: { x: -0.28, y: 0, z: 0, visibility: 0.98 },
      [POSE_INDEX.RIGHT_WRIST]: { x: -0.28, y: -0.25, z: 0, visibility: 0.98 },
    });
    const bentElbowRes = measureLiveJointAngleAndTilt(
      bentElbow2d,
      'right_shoulder',
      'abduction',
      bentElbow3d,
    );
    expect(bentElbowRes.postureCompensated).toBe(true);
    expect(bentElbowRes.elbowAngleDeg).toBeLessThan(138);
    expect(bentElbowRes.postureBannerTh).toContain('กรุณาเหยียดข้อศอกให้ตรง');

    // 2b. Shoulder abduction with shoulder shrug/tilt (> 13.5 deg) triggers shrug banner
    const shrug2d = createNeutralLandmarks({
      [POSE_INDEX.LEFT_SHOULDER]: { x: 0.58, y: 0.44, z: 0, visibility: 0.98 },
      [POSE_INDEX.RIGHT_SHOULDER]: { x: 0.42, y: 0.36, z: 0, visibility: 0.98 },
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.24, y: 0.36, z: 0, visibility: 0.98 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.08, y: 0.36, z: 0, visibility: 0.98 },
    });
    const shrug3d = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_SHOULDER]: { x: 0, y: 0, z: 0, visibility: 0.98 },
      [POSE_INDEX.RIGHT_ELBOW]: { x: -0.28, y: 0, z: 0, visibility: 0.98 },
      [POSE_INDEX.RIGHT_WRIST]: { x: -0.54, y: 0, z: 0, visibility: 0.98 },
    });
    const shrugRes = measureLiveJointAngleAndTilt(
      shrug2d,
      'right_shoulder',
      'abduction',
      shrug3d,
    );
    expect(shrugRes.postureCompensated).toBe(true);
    expect(shrugRes.shoulderTiltDeg).toBeGreaterThan(13.5);
    expect(shrugRes.postureBannerTh).toContain('อย่ายักไหล่ช่วยครับ ผ่อนคลายหัวไหล่ลง');
  });

  it('rescues close seated forward shoulder flexion when worldLandmarks compress depth (~34 deg) without false WRONG_PLANE', () => {
    const seatedPose2d = createNeutralLandmarks({
      [POSE_INDEX.LEFT_SHOULDER]: { x: 0.64, y: 0.78, z: 0, visibility: 0.98 },
      [POSE_INDEX.LEFT_ELBOW]: { x: 0.66, y: 0.95, z: 0, visibility: 0.98 },
      [POSE_INDEX.LEFT_WRIST]: { x: 0.67, y: 1.12, z: 0, visibility: 0.98 },
      [POSE_INDEX.RIGHT_SHOULDER]: { x: 0.36, y: 0.78, z: 0, visibility: 0.98 },
      [POSE_INDEX.LEFT_HIP]: { x: 0.60, y: 1.15, z: 0, visibility: 0.05 },
      [POSE_INDEX.RIGHT_HIP]: { x: 0.40, y: 1.15, z: 0, visibility: 0.05 },
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.31, y: 0.78, z: -0.18, visibility: 0.98 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.24, y: 0.77, z: -0.35, visibility: 0.98 },
    });
    const compressedWorld3d = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_SHOULDER]: { x: 0, y: 0, z: 0, visibility: 0.98 },
      [POSE_INDEX.RIGHT_ELBOW]: { x: -0.05, y: 0.21, z: -0.13, visibility: 0.98 },
      [POSE_INDEX.RIGHT_WRIST]: { x: -0.10, y: 0.42, z: -0.26, visibility: 0.98 },
    });

    const result = measureLiveJointAngleAndTilt(
      seatedPose2d,
      'right_shoulder',
      'flexion',
      compressedWorld3d,
    );
    expect(result.wrongSideRaised).toBe(false);
    expect(result.wrongPlaneRaised).toBe(false);
    expect(result.wrongPlaneBannerTh).toBeNull();
    expect(result.postureCompensated).toBe(false);
    expect(result.romDeg).not.toBeNull();
    expect(result.romDeg!).toBeGreaterThanOrEqual(80);
    expect(result.romDeg!).toBeLessThanOrEqual(98);
  });

  it('builds deduplicated Edge Vision WebSocket endpoint candidates with loopback fallback', () => {
    const candidates = resolveKioskWsCandidates('ws://localhost:8000/ws/kiosk');
    expect(candidates).toContain('ws://localhost:8000/ws/kiosk');
    expect(candidates).toContain('ws://127.0.0.1:8000/ws/kiosk');
    expect(new Set(candidates).size).toBe(candidates.length);
  });

  it('draws a clean Stickman head circle while hiding the 5 facial dots and keeping hand/foot keypoints', () => {
    const arcCalls: { x: number; y: number; r: number }[] = [];
    const mockCtx = {
      save: () => {},
      restore: () => {},
      clearRect: () => {},
      beginPath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      stroke: () => {},
      fill: () => {},
      strokeRect: () => {},
      fillRect: () => {},
      fillText: () => {},
      arc: (x: number, y: number, r: number) => {
        arcCalls.push({ x, y, r });
      },
      measureText: () => ({ width: 40 }),
      lineCap: 'round',
      lineWidth: 2,
      strokeStyle: '#10B981',
      fillStyle: '#FFFFFF',
      font: 'bold 12px sans-serif',
    } as unknown as CanvasRenderingContext2D;

    const kp: Keypoint3DPoint[] = Array.from({ length: 133 }, (_, index) => ({
      index,
      x: 0.5,
      y: 0.5,
      z: 0,
      score: 0.99,
    }));
    // 5 facial points (0..4)
    kp[0] = { index: 0, x: 0.5, y: 0.2, z: 0, score: 0.99 };
    kp[1] = { index: 1, x: 0.48, y: 0.17, z: 0, score: 0.99 };
    kp[2] = { index: 2, x: 0.52, y: 0.17, z: 0, score: 0.99 };
    kp[3] = { index: 3, x: 0.44, y: 0.19, z: 0, score: 0.99 };
    kp[4] = { index: 4, x: 0.56, y: 0.19, z: 0, score: 0.99 };
    // Shoulders & torso
    kp[5] = { index: 5, x: 0.4, y: 0.36, z: 0, score: 0.99 };
    kp[6] = { index: 6, x: 0.6, y: 0.36, z: 0, score: 0.99 };
    // Feet (17..22)
    kp[17] = { index: 17, x: 0.42, y: 0.92, z: 0, score: 0.99 };
    kp[20] = { index: 20, x: 0.58, y: 0.92, z: 0, score: 0.99 };
    // Left & right hand tips (e.g. 95, 116)
    kp[95] = { index: 95, x: 0.25, y: 0.45, z: 0, score: 0.99 };
    kp[116] = { index: 116, x: 0.75, y: 0.45, z: 0, score: 0.99 };

    drawWholeBody133OnCanvas(mockCtx, 800, 600, kp);

    // Head circle exists at nose anchor (400, 120) with large Stickman radius
    const headCircles = arcCalls.filter(
      (c) => Math.abs(c.x - 400) < 1 && Math.abs(c.y - 120) < 1 && c.r >= 16,
    );
    expect(headCircles).toHaveLength(1);

    // No small facial landmark dots drawn at eye/ear/nose coordinates
    const faceCoords = [
      { x: 400, y: 120 },
      { x: 384, y: 102 },
      { x: 416, y: 102 },
      { x: 352, y: 114 },
      { x: 448, y: 114 },
    ];
    for (const fc of faceCoords) {
      const smallDotAtFace = arcCalls.filter(
        (c) => Math.abs(c.x - fc.x) < 1 && Math.abs(c.y - fc.y) < 1 && c.r < 12,
      );
      expect(smallDotAtFace).toHaveLength(0);
    }

    // Foot landmarks & hand landmarks are still rendered
    expect(arcCalls.some((c) => Math.abs(c.x - 0.42 * 800) < 1 && Math.abs(c.y - 0.92 * 600) < 1)).toBe(true);
    expect(arcCalls.some((c) => Math.abs(c.x - 0.25 * 800) < 1 && Math.abs(c.y - 0.45 * 600) < 1)).toBe(true);
    expect(arcCalls.some((c) => Math.abs(c.x - 0.75 * 800) < 1 && Math.abs(c.y - 0.45 * 600) < 1)).toBe(true);
  });
});

describe('computeContainRect & drawMediaPipe33OnCanvas (1:1 Video Overlay)', () => {
  it('computes exact CSS object-contain pillarbox and letterbox rectangles', () => {
    const pillar = computeContainRect(1000, 500, 640, 480);
    expect(pillar.offsetY).toBe(0);
    expect(pillar.renderH).toBe(500);
    expect(pillar.renderW).toBeCloseTo(666.667, 2);
    expect(pillar.offsetX).toBeCloseTo(166.667, 2);

    const letter = computeContainRect(400, 600, 640, 480);
    expect(letter.offsetX).toBe(0);
    expect(letter.renderW).toBe(400);
    expect(letter.renderH).toBe(300);
    expect(letter.offsetY).toBe(150);

    const fallback = computeContainRect(800, 600);
    expect(fallback).toEqual({ offsetX: 0, offsetY: 0, renderW: 800, renderH: 600 });
  });

  it('draws 33-point MediaPipe skeleton aligned 1:1 with video aspect ratio and omits face dots', () => {
    const arcCalls: Array<{ x: number; y: number; r: number }> = [];
    const mockCtx = {
      clearRect: () => {},
      save: () => {},
      restore: () => {},
      setLineDash: () => {},
      beginPath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      stroke: () => {},
      fill: () => {},
      strokeRect: () => {},
      fillRect: () => {},
      fillText: () => {},
      arc: (x: number, y: number, r: number) => {
        arcCalls.push({ x, y, r });
      },
      lineCap: 'round',
      lineJoin: 'round',
      lineWidth: 2,
      strokeStyle: '#10B981',
      fillStyle: '#6EE7B7',
      shadowBlur: 0,
      shadowColor: 'transparent',
    } as unknown as CanvasRenderingContext2D;

    const mp33: Keypoint3DPoint[] = Array.from({ length: 33 }, (_, index) => ({
      index,
      x: 0.5,
      y: 0.5,
      z: 0,
      score: 0.99,
    }));
    mp33[0] = { index: 0, x: 0.5, y: 0.2, z: 0, score: 0.99 };
    mp33[7] = { index: 7, x: 0.45, y: 0.2, z: 0, score: 0.99 };
    mp33[8] = { index: 8, x: 0.55, y: 0.2, z: 0, score: 0.99 };
    mp33[11] = { index: 11, x: 0.6, y: 0.35, z: 0, score: 0.99 };
    mp33[12] = { index: 12, x: 0.4, y: 0.35, z: 0, score: 0.99 };
    mp33[14] = { index: 14, x: 0.3, y: 0.45, z: 0, score: 0.99 };
    mp33[16] = { index: 16, x: 0.2, y: 0.5, z: 0, score: 0.99 };
    mp33[23] = { index: 23, x: 0.56, y: 0.65, z: 0, score: 0.99 };
    mp33[24] = { index: 24, x: 0.44, y: 0.65, z: 0, score: 0.99 };
    mp33[31] = { index: 31, x: 0.56, y: 0.92, z: 0, score: 0.99 };

    // Container 1000x500 with 640x480 video + mirrorX=true + isPrivacyMode=true:
    // offsetX = 166.67, renderW = 666.67 -> mirrored x=0.2 maps to 166.67 + 0.8 * 666.67 = 700
    drawMediaPipe33OnCanvas(mockCtx, 1000, 500, mp33, {
      mirrorX: true,
      videoWidth: 640,
      videoHeight: 480,
      highlightColor: 'GREEN',
      isPrivacyMode: true,
    });

    // Head circle rendered at mirrored nose (500, 100) with radius >= 14 in Privacy Mode
    expect(
      arcCalls.some((c) => Math.abs(c.x - 500) < 1 && Math.abs(c.y - 100) < 1 && c.r >= 14),
    ).toBe(true);
    // Small face dots at nose (500, 100) must NOT be drawn
    expect(
      arcCalls.filter((c) => Math.abs(c.x - 500) < 1 && Math.abs(c.y - 100) < 1 && c.r < 12),
    ).toHaveLength(0);
    // Mirrored right wrist (index 16 at x=0.2 -> 700, y=0.5 -> 250) aligned to contain rect
    expect(
      arcCalls.some((c) => Math.abs(c.x - 700) < 1 && Math.abs(c.y - 250) < 1),
    ).toBe(true);

    // Live real-camera mode (isPrivacyMode=false) omits the Stickman head circle over the real face
    arcCalls.length = 0;
    drawMediaPipe33OnCanvas(mockCtx, 1000, 500, mp33, {
      mirrorX: true,
      videoWidth: 640,
      videoHeight: 480,
      highlightColor: 'GREEN',
      isPrivacyMode: false,
    });
    expect(
      arcCalls.filter((c) => Math.abs(c.x - 500) < 1 && Math.abs(c.y - 100) < 1 && c.r >= 14),
    ).toHaveLength(0);
    expect(
      arcCalls.some((c) => Math.abs(c.x - 700) < 1 && Math.abs(c.y - 250) < 1),
    ).toBe(true);

    // Toggling showSkeleton=false clears and draws nothing
    arcCalls.length = 0;
    drawMediaPipe33OnCanvas(mockCtx, 1000, 500, mp33, {
      mirrorX: true,
      videoWidth: 640,
      videoHeight: 480,
      showSkeleton: false,
    });
    expect(arcCalls).toHaveLength(0);
  });

  it('validates upper-body framing and suppresses close-up partial skeletons', () => {
    const arcCalls: Array<{ x: number; y: number; r: number }> = [];
    const mockCtx = {
      clearRect: () => {},
      save: () => {},
      restore: () => {},
      setLineDash: () => {},
      beginPath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      stroke: () => {},
      fill: () => {},
      strokeRect: () => {},
      fillRect: () => {},
      fillText: () => {},
      arc: (x: number, y: number, r: number) => {
        arcCalls.push({ x, y, r });
      },
      lineCap: 'round',
      lineJoin: 'round',
      lineWidth: 2,
      strokeStyle: '#10B981',
      fillStyle: '#6EE7B7',
      shadowBlur: 0,
      shadowColor: 'transparent',
    } as unknown as CanvasRenderingContext2D;

    // Close-up headshot: shoulders at very bottom edge (y=0.88), no visible elbows or hips
    const closeUpMp33: Keypoint3DPoint[] = Array.from({ length: 33 }, (_, index) => ({
      index,
      x: 0.5,
      y: 0.99,
      z: 0,
      score: 0.1,
    }));
    closeUpMp33[0] = { index: 0, x: 0.5, y: 0.55, z: 0, score: 0.99 };
    closeUpMp33[11] = { index: 11, x: 0.72, y: 0.88, z: 0, score: 0.9 };
    closeUpMp33[12] = { index: 12, x: 0.28, y: 0.88, z: 0, score: 0.9 };

    expect(isUpperBodyVisibleInFrame(closeUpMp33)).toBe(false);
    drawMediaPipe33OnCanvas(mockCtx, 800, 600, closeUpMp33, {
      mirrorX: true,
      isPrivacyMode: false,
    });
    expect(arcCalls).toHaveLength(0);

    // Properly framed upper body returns true
    const framedMp33: Keypoint3DPoint[] = Array.from({ length: 33 }, (_, index) => ({
      index,
      x: 0.5,
      y: 0.5,
      z: 0,
      score: 0.95,
    }));
    framedMp33[11] = { index: 11, x: 0.6, y: 0.42, z: 0, score: 0.98 };
    framedMp33[12] = { index: 12, x: 0.4, y: 0.42, z: 0, score: 0.98 };
    framedMp33[13] = { index: 13, x: 0.64, y: 0.62, z: 0, score: 0.95 };
    framedMp33[23] = { index: 23, x: 0.57, y: 0.78, z: 0, score: 0.95 };
    framedMp33[24] = { index: 24, x: 0.43, y: 0.78, z: 0, score: 0.95 };
    expect(isUpperBodyVisibleInFrame(framedMp33)).toBe(true);
  });

  it('resolves distinct anatomical posture guides and trilingual 3-step cues for every Elderly & MOPH exercise', () => {
    const cases: Array<{
      id: string;
      name_th: string;
      name_en: string;
      target_joint: 'right_shoulder' | 'left_shoulder' | 'spine';
      expected_plane?:
        | 'flexion'
        | 'abduction'
        | 'rotation'
        | 'cross_body'
        | 'scap_protract'
        | 'hand_to_head'
        | 'forearm_turn'
        | 'wrist_finger'
        | 'thumb_pinch'
        | 'shrug_roll'
        | 'neck_turn'
        | 'bilateral'
        | 'bilateral_push'
        | 'any';
      expectedKind: string;
      expectedSide: 'right' | 'left' | 'both';
    }> = [
      {
        id: 'ELDERLY_SH_FLEX_R',
        name_th: '[ผู้สูงอายุ] ยกแขนขวาไปด้านหน้า (ฝึกเอื้อม/สอดแขนเสื้อ)',
        name_en: 'Elderly Care: Right Shoulder Forward Flexion',
        target_joint: 'right_shoulder',
        expected_plane: 'flexion',
        expectedKind: 'shoulder_flexion',
        expectedSide: 'right',
      },
      {
        id: 'ELDERLY_SH_ABD_L',
        name_th: '[ผู้สูงอายุ] กางแขนซ้ายด้านข้าง (ฝึกกางแขนสวมเสื้อ)',
        name_en: 'Elderly Care: Left Shoulder Abduction',
        target_joint: 'left_shoulder',
        expected_plane: 'abduction',
        expectedKind: 'shoulder_abduction',
        expectedSide: 'left',
      },
      {
        id: 'ELDERLY_CROSS_BODY_R',
        name_th: '[ผู้สูงอายุ] เอื้อมมือขวาแตะไหล่ซ้าย (ฝึกดึงแขนเสื้อ/ใส่เสื้อคลุม)',
        name_en: 'Elderly Care: Right Cross-Body Shoulder Reach',
        target_joint: 'right_shoulder',
        expected_plane: 'cross_body',
        expectedKind: 'cross_body_reach',
        expectedSide: 'right',
      },
      {
        id: 'ELDERLY_SCAP_PROTRACT_L',
        name_th: '[ผู้สูงอายุ] เหยียดแขนซ้ายดันไปด้านหน้าระดับอก (ป้องกันข้อไหล่หลุด)',
        name_en: 'Elderly Care: Left Scapular Protraction Punch',
        target_joint: 'left_shoulder',
        expected_plane: 'scap_protract',
        expectedKind: 'scapular_protract',
        expectedSide: 'left',
      },
      {
        id: 'ELDERLY_SH_ROT_R',
        name_th: '[ผู้สูงอายุ] หมุนข้อไหล่ขวาเข้า-ออก (อ้อมใส่เสื้อ/ติดกระดุม)',
        name_en: 'Elderly Care: Right Shoulder External/Internal Rotation',
        target_joint: 'right_shoulder',
        expected_plane: 'rotation',
        expectedKind: 'shoulder_rotation',
        expectedSide: 'right',
      },
      {
        id: 'ELDERLY_CLASPED_ARM_RAISE',
        name_th: '[สธ. ผู้สูงอายุ] ประสานมือสองข้างชูขึ้นเหนือศีรษะ (ยืดเหยียดแขนและไหล่สองข้าง)',
        name_en: 'MOPH Elderly: Bilateral Clasped Overhead Arm Raise',
        target_joint: 'right_shoulder',
        expected_plane: 'bilateral',
        expectedKind: 'bilateral_arm_raise',
        expectedSide: 'both',
      },
      {
        id: 'ELDERLY_CLASPED_FORWARD_PUSH',
        name_th: '[ผู้สูงอายุ] ประสานมือสองข้างดันเหยียดแขนไปด้านหน้า (ลดเกร็งพับศอก)',
        name_en: 'Elderly Care: Bilateral Clasped Forward Elbow Push',
        target_joint: 'right_shoulder',
        expected_plane: 'bilateral_push',
        expectedKind: 'clasped_forward_push',
        expectedSide: 'both',
      },
      {
        id: 'ELDERLY_ELB_FLEX_EXT_L',
        name_th: '[ผู้สูงอายุ] งอ-เหยียดข้อศอกซ้าย (ดึงแขนเสื้อ/ป้อนอาหาร)',
        name_en: 'Elderly Care: Left Elbow Flexion & Extension',
        target_joint: 'left_shoulder',
        expectedKind: 'elbow_flexion',
        expectedSide: 'left',
      },
      {
        id: 'ELDERLY_HAND_TO_HEAD_R',
        name_th: '[ผู้สูงอายุ] ยกมือขวาแตะศีรษะ (ฝึกสวมเสื้อทางศีรษะ/หวีผม)',
        name_en: 'Elderly Care: Right Hand-to-Head Grooming Reach',
        target_joint: 'right_shoulder',
        expected_plane: 'hand_to_head',
        expectedKind: 'hand_to_head',
        expectedSide: 'right',
      },
      {
        id: 'ELDERLY_FOREARM_TURN_R',
        name_th: '[ผู้สูงอายุ] พลิกหงาย-คว่ำฝ่ามือขวา (ฝึกถือช้อน/บิดลูกบิดประตู)',
        name_en: 'Elderly Care: Right Forearm Supination & Pronation',
        target_joint: 'right_shoulder',
        expected_plane: 'forearm_turn',
        expectedKind: 'forearm_turn',
        expectedSide: 'right',
      },
      {
        id: 'ELDERLY_WRIST_FINGER_R',
        name_th: '[ผู้สูงอายุ] กระดกข้อมือ & กาง-กำนิ้วมือขวา (ลดเกร็งนิ้วมือ)',
        name_en: 'Elderly Care: Right Wrist Extension & Finger Open/Close',
        target_joint: 'right_shoulder',
        expected_plane: 'wrist_finger',
        expectedKind: 'wrist_finger',
        expectedSide: 'right',
      },
      {
        id: 'ELDERLY_THUMB_PINCH_R',
        name_th: '[ผู้สูงอายุ] จีบนิ้วโป้งแตะปลายนิ้วมือขวา (ฝึกติดกระดุมเสื้อ/รูดซิป)',
        name_en: 'Elderly Care: Right Thumb-to-Finger Fine Pinch',
        target_joint: 'right_shoulder',
        expected_plane: 'thumb_pinch',
        expectedKind: 'thumb_pinch',
        expectedSide: 'right',
      },
      {
        id: 'MOPH_NECK_TILT_L',
        name_th: '[สธ. ผู้สูงอายุ] ยืดกล้ามเนื้อคอและบ่า เอียงคอซ้ายช้าๆ',
        name_en: 'MOPH Elderly: Gentle Left Lateral Neck Stretch',
        target_joint: 'spine',
        expectedKind: 'neck_tilt',
        expectedSide: 'left',
      },
      {
        id: 'MOPH_NECK_TURN_BILATERAL',
        name_th: '[สธ. ผู้สูงอายุ] หันศีรษะมองซ้าย-ขวาช้าๆ (กระตุ้นการรับรู้ภาพด้านที่อ่อนแรง)',
        name_en: 'MOPH Elderly: Bilateral Neck Rotation Scanning',
        target_joint: 'spine',
        expected_plane: 'neck_turn',
        expectedKind: 'neck_turn',
        expectedSide: 'both',
      },
      {
        id: 'MOPH_SHOULDER_SHRUG_ROLL',
        name_th: '[สธ. ผู้สูงอายุ] ท่ายักไหล่และหมุนหัวไหล่ผ่อนคลายบ่า',
        name_en: 'MOPH Elderly: Shoulder Shrug & Scapular Roll',
        target_joint: 'right_shoulder',
        expected_plane: 'shrug_roll',
        expectedKind: 'shoulder_shrug_roll',
        expectedSide: 'both',
      },
    ];

    for (const tc of cases) {
      for (const lang of ['th', 'en', 'cn'] as const) {
        const spec = resolveExercisePostureSpec(
          {
            exercise_id: tc.id,
            catalog_exercise_id: tc.id,
            name_th: tc.name_th,
            name_en: tc.name_en,
            target_joint: tc.target_joint,
            expected_plane: tc.expected_plane,
            target_rom_deg: 128,
            hold_sec: 3,
            target_reps: 10,
          },
          lang,
        );
        expect(spec.kind).toBe(tc.expectedKind);
        expect(spec.side).toBe(tc.expectedSide);
        expect(spec.steps).toHaveLength(3);
        expect(spec.steps.every((s) => s.trim().length > 5)).toBe(true);
        expect(spec.bodyRegionLabel.trim().length).toBeGreaterThan(2);
      }
    }
  });

  it('bypasses Completed Today lock cleanly via Retest Rehab Posture trigger across 3 languages', () => {
    expect(getRetestPostureButtonLabel('th')).toBe('ทดสอบท่าทางกายภาพอีกครั้ง');
    expect(getRetestPostureButtonLabel('en')).toBe('Retest Rehab Posture');
    expect(getRetestPostureButtonLabel('cn')).toBe('再次测试康复动作');

    // Completed Today gate blocks overview entry normally
    expect(
      shouldShowCompletedTodayScreen({
        hasCompletedRehabToday: true,
        bypassDailyLimit: false,
        trainingStage: 'overview',
      }),
    ).toBe(true);

    // Once Retest sets bypassDailyLimit=true & enters rehab_exercises, it never snaps back to Completed Today
    expect(
      shouldShowCompletedTodayScreen({
        hasCompletedRehabToday: true,
        bypassDailyLimit: true,
        trainingStage: 'rehab_exercises',
      }),
    ).toBe(false);
    expect(
      shouldShowCompletedTodayScreen({
        hasCompletedRehabToday: true,
        bypassDailyLimit: true,
        trainingStage: 'overview',
      }),
    ).toBe(false);
  });

  it('computes accurate anatomical Forward Kinematics from 0-deg vertical rest to 128-deg overhead lift', () => {
    // 0° Neutral Rest MUST point straight vertically downward (6 o'clock: elbowX == shoulderX, y > shoulderY)
    const rest = computeUpperLimbFkJoints({
      shoulderX: 88,
      shoulderY: 82,
      upperArmLen: 38,
      forearmLen: 34,
      handLen: 9,
      angleDeg: 0,
      elbowBendDeg: 0,
      dirSign: 1,
    });
    expect(rest.elbow.x).toBeCloseTo(88, 4);
    expect(rest.elbow.y).toBeCloseTo(120, 4);
    expect(rest.wrist.x).toBeCloseTo(88, 4);
    expect(rest.wrist.y).toBeCloseTo(154, 4);

    // 90° Straight Forward/Outward horizontal
    const horiz = computeUpperLimbFkJoints({
      shoulderX: 88,
      shoulderY: 82,
      upperArmLen: 38,
      forearmLen: 34,
      handLen: 9,
      angleDeg: 90,
      elbowBendDeg: 0,
      dirSign: 1,
    });
    expect(horiz.elbow.x).toBeCloseTo(126, 4);
    expect(horiz.elbow.y).toBeCloseTo(82, 4);
    expect(horiz.wrist.x).toBeCloseTo(160, 4);

    // 128° Peak Elevation MUST sweep above shoulder level (y < shoulderY) while preserving bone lengths
    const peak = computeUpperLimbFkJoints({
      shoulderX: 88,
      shoulderY: 82,
      upperArmLen: 38,
      forearmLen: 34,
      handLen: 9,
      angleDeg: 128,
      elbowBendDeg: 8,
      dirSign: 1,
    });
    expect(peak.elbow.y).toBeLessThan(82);
    expect(peak.wrist.y).toBeLessThan(peak.elbow.y);
    expect(Math.hypot(peak.elbow.x - peak.shoulder.x, peak.elbow.y - peak.shoulder.y)).toBeCloseTo(38, 4);
    expect(Math.hypot(peak.wrist.x - peak.elbow.x, peak.wrist.y - peak.elbow.y)).toBeCloseTo(34, 4);

    // 4-phase animation cycle checks (prepare=0, move=0.62, hold=1, auto timing)
    expect(computePostureCycleState('prepare', 0).progress).toBe(0);
    expect(computePostureCycleState('move', 0).progress).toBeCloseTo(0.62, 2);
    expect(computePostureCycleState('hold', 0).progress).toBe(1);
    expect(computePostureCycleState('auto', 200, 3).stage).toBe('prepare');
    expect(computePostureCycleState('auto', 1400, 3).stage).toBe('move');
    expect(computePostureCycleState('auto', 2800, 3).stage).toBe('hold');
    expect(computePostureCycleState('auto', 2800, 3).progress).toBe(1);
  });

  it('verifies One-Euro (1.15/0.06), AutoBoneBaseline, ascending elbow, 21-pt hand exercises, neck eye-tilt, and compensation gates', () => {
    // 1. One-Euro filter defaults (1.15 / 0.06) smooth body & 21-pt hand coordinates
    const bodyFilter = new ClinicalOneEuroLandmarkFilter();
    const handFilter = new ClinicalHandOneEuroFilter();
    expect(bodyFilter.minCutoff).toBeCloseTo(1.15, 2);
    expect(bodyFilter.beta).toBeCloseTo(0.06, 2);
    const rawHand21 = Array.from({ length: 21 }, (_, idx) => ({
      x: 0.35 + (idx % 5) * 0.02,
      y: 0.50 - Math.floor(idx / 4) * 0.03,
      z: 0,
      visibility: 0.98,
    }));
    const hand1 = handFilter.filterHand('right', rawHand21, 100);
    const hand2 = handFilter.filterHand(
      'right',
      rawHand21.map((p, i) => (i === HAND21_INDEX.INDEX_TIP ? { ...p, y: p.y - 0.04 } : p)),
      116,
    );
    expect(hand1).toHaveLength(21);
    expect(hand2[HAND21_INDEX.INDEX_TIP].y).toBeGreaterThan(rawHand21[HAND21_INDEX.INDEX_TIP].y - 0.04);

    // 2. AutoBoneBaselineCalibrator maintains anatomical upperArmLen >= 0.82 * shoulderWidth
    const calibrator = new AutoBoneBaselineCalibrator();
    const neutral = createNeutralLandmarks();
    const baseSnap = calibrator.update(neutral);
    expect(baseSnap.upperArmLen).toBeGreaterThanOrEqual(baseSnap.shoulderWidth * 0.82 - 1e-6);

    // 3. ELDERLY_ELB_FLEX_EXT_R ascends from ~5 deg (rest) to > 105 deg (curled)
    const elbowMeta = { exercise_id: 'ELDERLY_ELB_FLEX_EXT_R', name_th: 'งอ-เหยียดข้อศอกขวา' };
    const elbowRest = measureLiveJointAngleAndTilt(neutral, 'right_shoulder', 'any', undefined, elbowMeta, {
      baseline: baseSnap,
      targetRomDeg: 110,
    });
    expect(elbowRest.romDeg!).toBeLessThan(20);
    const elbowFlexed = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.37, y: 0.60, z: 0, visibility: 0.98 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.38, y: 0.43, z: -0.06, visibility: 0.98 },
    });
    const elbowPeak = measureLiveJointAngleAndTilt(elbowFlexed, 'right_shoulder', 'any', undefined, elbowMeta, {
      baseline: baseSnap,
      targetRomDeg: 110,
    });
    expect(elbowPeak.romDeg!).toBeGreaterThan(100);

    // 4. ELDERLY_SH_ROT_R measures horizontal forearm external rotation (0..70 deg)
    const rotMeta = { exercise_id: 'ELDERLY_SH_ROT_R', name_th: 'หมุนหัวไหล่ขวาออกด้านนอก' };
    const rotPose = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.38, y: 0.60, z: 0, visibility: 0.98 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.21, y: 0.60, z: -0.02, visibility: 0.98 },
    });
    const rotRes = measureLiveJointAngleAndTilt(rotPose, 'right_shoulder', 'rotation', undefined, rotMeta, {
      baseline: baseSnap,
      targetRomDeg: 55,
    });
    expect(rotRes.romDeg!).toBeGreaterThanOrEqual(45);
    expect(rotRes.overlayHint).not.toBeNull();

    // 5. 21-pt HandLandmarker: WRIST_FINGER, FOREARM_TURN, THUMB_PINCH
    const openHand21 = Array.from({ length: 21 }, () => ({ x: 0.38, y: 0.50, z: 0, visibility: 0.99 }));
    openHand21[HAND21_INDEX.WRIST] = { x: 0.38, y: 0.56, z: 0, visibility: 0.99 };
    openHand21[HAND21_INDEX.MIDDLE_MCP] = { x: 0.38, y: 0.48, z: 0, visibility: 0.99 };
    openHand21[HAND21_INDEX.THUMB_CMC] = { x: 0.42, y: 0.52, z: 0, visibility: 0.99 };
    openHand21[HAND21_INDEX.INDEX_MCP] = { x: 0.40, y: 0.48, z: 0, visibility: 0.99 };
    openHand21[HAND21_INDEX.PINKY_MCP] = { x: 0.34, y: 0.48, z: 0, visibility: 0.99 };
    openHand21[HAND21_INDEX.THUMB_TIP] = { x: 0.46, y: 0.44, z: 0, visibility: 0.99 };
    openHand21[HAND21_INDEX.INDEX_TIP] = { x: 0.41, y: 0.34, z: 0, visibility: 0.99 };
    openHand21[HAND21_INDEX.MIDDLE_TIP] = { x: 0.38, y: 0.32, z: 0, visibility: 0.99 };
    openHand21[HAND21_INDEX.RING_TIP] = { x: 0.35, y: 0.34, z: 0, visibility: 0.99 };
    openHand21[HAND21_INDEX.PINKY_TIP] = { x: 0.31, y: 0.37, z: 0, visibility: 0.99 };

    const wristOpenRes = solveElderlyClinicalJointBiomechanics({
      landmarks: neutral,
      handLandmarksBySide: { right: openHand21 },
      targetJoint: 'right_shoulder',
      expectedPlane: 'wrist_finger',
      jointMode: 'wrist_finger',
      baseline: baseSnap,
      targetRomDeg: 55,
    });
    expect(wristOpenRes.romDeg!).toBeGreaterThanOrEqual(55);

    const turnRes = solveElderlyClinicalJointBiomechanics({
      landmarks: neutral,
      handLandmarksBySide: { right: openHand21 },
      targetJoint: 'right_shoulder',
      expectedPlane: 'forearm_turn',
      jointMode: 'forearm_turn',
      baseline: baseSnap,
      targetRomDeg: 65,
    });
    expect(turnRes.romDeg!).toBeGreaterThanOrEqual(65);

    const pinchHand21 = openHand21.map((p) => ({ ...p }));
    pinchHand21[HAND21_INDEX.THUMB_TIP] = { x: 0.405, y: 0.345, z: 0, visibility: 0.99 };
    const pinchRes = solveElderlyClinicalJointBiomechanics({
      landmarks: neutral,
      handLandmarksBySide: { right: pinchHand21 },
      targetJoint: 'right_shoulder',
      expectedPlane: 'thumb_pinch',
      jointMode: 'thumb_pinch',
      baseline: baseSnap,
      targetRomDeg: 50,
    });
    expect(pinchRes.romDeg!).toBeGreaterThanOrEqual(55);

    // 6. MOPH_NECK_TILT using eye-line vs shoulder-line
    const eyeTiltPose = createNeutralLandmarks({
      [POSE_INDEX.LEFT_EYE]: { x: 0.53, y: 0.27, z: 0, visibility: 0.98 },
      [POSE_INDEX.RIGHT_EYE]: { x: 0.47, y: 0.24, z: 0, visibility: 0.98 },
    });
    const eyeNeckRes = solveElderlyClinicalJointBiomechanics({
      landmarks: eyeTiltPose,
      targetJoint: 'spine',
      jointMode: 'neck',
      baseline: baseSnap,
      targetRomDeg: 20,
    });
    expect(eyeNeckRes.romDeg!).toBeGreaterThanOrEqual(22);

    // 7. Compensation gates: SHOULDER_HIKE (>14% width), TRUNK_LEAN (>12 deg), NECK_DROP (>15 deg)
    const trunkLeanPose = createNeutralLandmarks({
      [POSE_INDEX.LEFT_SHOULDER]: { x: 0.72, y: 0.40, z: 0, visibility: 0.98 },
      [POSE_INDEX.RIGHT_SHOULDER]: { x: 0.48, y: 0.40, z: 0, visibility: 0.98 },
    });
    const trunkRes = solveElderlyClinicalJointBiomechanics({
      landmarks: trunkLeanPose,
      targetJoint: 'right_shoulder',
      jointMode: 'default',
      baseline: baseSnap,
    });
    expect(trunkRes.compensations).toContain('TRUNK_LEAN');
    expect(trunkRes.postureBannerTh).toBe('กรุณาตั้งลำตัวให้ตรง ไม่เอนตัวช่วยยกแขน');

    const headDropPose = createNeutralLandmarks({
      [POSE_INDEX.NOSE]: { x: 0.50, y: 0.36, z: -0.08, visibility: 0.98 },
      [POSE_INDEX.LEFT_EYE]: { x: 0.53, y: 0.22, z: 0, visibility: 0.98 },
      [POSE_INDEX.RIGHT_EYE]: { x: 0.47, y: 0.22, z: 0, visibility: 0.98 },
      [POSE_INDEX.LEFT_EAR]: { x: 0.56, y: 0.22, z: 0.02, visibility: 0.98 },
      [POSE_INDEX.RIGHT_EAR]: { x: 0.44, y: 0.22, z: 0.02, visibility: 0.98 },
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.32, y: 0.36, z: -0.10, visibility: 0.98 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.46, y: 0.22, z: -0.05, visibility: 0.98 },
    });
    const neckDropRes = solveElderlyClinicalJointBiomechanics({
      landmarks: headDropPose,
      targetJoint: 'right_shoulder',
      expectedPlane: 'hand_to_head',
      jointMode: 'hand_to_head',
      baseline: baseSnap,
    });
    expect(neckDropRes.compensations).toContain('NECK_DROP');
    expect(neckDropRes.postureBannerTh).toBe('มองตรงข้างหน้าครับ ให้ยกมือขึ้นหาศีรษะแทนการก้มคอ');
  });

  it('draws Elderly Target Zone Circle, 21-pt Hand skeleton, and Amber (#F59E0B) vs Emerald (#10B981) highlight on canvas', () => {
    const strokeColors: string[] = [];
    const arcRadii: number[] = [];
    const mockCtx = {
      save: () => {},
      restore: () => {},
      setTransform: () => {},
      clearRect: () => {},
      beginPath: () => {},
      closePath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      setLineDash: () => {},
      roundRect: () => {},
      arc: (_x: number, _y: number, r: number) => {
        arcRadii.push(r);
      },
      stroke: () => {
        strokeColors.push(String(mockCtx.strokeStyle));
      },
      fill: () => {},
      fillText: () => {},
      measureText: (t: string) => ({ width: t.length * 7 }),
      strokeStyle: '#000000',
      fillStyle: '#000000',
      lineWidth: 1,
      lineCap: 'round',
      lineJoin: 'round',
      shadowColor: 'transparent',
      shadowBlur: 0,
      globalAlpha: 1,
      font: 'sans-serif',
      textAlign: 'center',
      textBaseline: 'middle',
    };
    const fakeCanvas = {
      clientWidth: 640,
      clientHeight: 480,
      width: 640,
      height: 480,
      getContext: () => mockCtx,
    } as unknown as HTMLCanvasElement;

    const hand21 = Array.from({ length: 21 }, (_, idx) => ({
      x: 0.35 + (idx % 5) * 0.015,
      y: 0.45 - Math.floor(idx / 5) * 0.025,
      z: 0,
      visibility: 0.99,
    }));

    // 1. Clean form -> Emerald #10B981 + Target Zone arc (r=20/24) + 21 hand dots
    drawLivePoseOverlayOnCanvas(fakeCanvas, [createNeutralLandmarks()], {
      targetJoint: 'right_shoulder',
      romDeg: 92,
      targetRomDeg: 100,
      holdRatio: 0.5,
      trunkTiltDeg: 2,
      isMultiPerson: false,
      isImpostorOrEmergency: false,
      postureBannerTh: null,
      handLandmarks21: hand21,
      overlayHint: {
        pivotNorm: { x: 0.38, y: 0.40 },
        targetNorm: { x: 0.25, y: 0.22 },
        currentNorm: { x: 0.30, y: 0.26 },
        inTargetZone: true,
        labelTh: 'ยกมือถึงเป้าหมาย',
      },
    });
    expect(strokeColors).toContain('#10B981');
    expect(arcRadii).toContain(24);

    // 2. Compensation form -> Amber #F59E0B
    strokeColors.length = 0;
    drawLivePoseOverlayOnCanvas(fakeCanvas, [createNeutralLandmarks()], {
      targetJoint: 'right_shoulder',
      romDeg: 92,
      targetRomDeg: 100,
      holdRatio: 0,
      trunkTiltDeg: 15,
      isMultiPerson: false,
      isImpostorOrEmergency: false,
      postureBannerTh: 'อย่ายักไหล่ช่วยครับ ผ่อนคลายหัวไหล่ลง',
    });
    expect(strokeColors).toContain('#F59E0B');
  });

  it('enforces Strict Side Isolation Engine for LEFT, RIGHT, and BOTH exercises including simultaneous two-arm cheat', () => {
    const bothArmsRaised = createNeutralLandmarks({
      [POSE_INDEX.LEFT_ELBOW]: { x: 0.62, y: 0.19, z: -0.05, visibility: 0.99 },
      [POSE_INDEX.LEFT_WRIST]: { x: 0.62, y: 0.06, z: -0.05, visibility: 0.99 },
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.38, y: 0.19, z: -0.05, visibility: 0.99 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.38, y: 0.06, z: -0.05, visibility: 0.99 },
    });

    // 1. LEFT mode + raising BOTH arms -> RIGHT_ARM_RAISED_IN_LEFT_MODE
    const bothInLeft = measureLiveJointAngleAndTilt(bothArmsRaised, 'left_shoulder', 'flexion');
    expect(bothInLeft.sideViolation).toBe('RIGHT_ARM_RAISED_IN_LEFT_MODE');
    expect(bothInLeft.wrongSideRaised).toBe(true);
    expect(bothInLeft.romDeg).toBe(0);
    expect(bothInLeft.wrongSideBannerTh).toBe(
      'ท่านี้ฝึกเฉพาะข้างซ้าย! กรุณาลดแขนขวาลง และยกเฉพาะแขนซ้ายข้างเดียว',
    );

    // 2. RIGHT mode + raising BOTH arms -> LEFT_ARM_RAISED_IN_RIGHT_MODE
    const bothInRight = measureLiveJointAngleAndTilt(bothArmsRaised, 'right_shoulder', 'flexion');
    expect(bothInRight.sideViolation).toBe('LEFT_ARM_RAISED_IN_RIGHT_MODE');
    expect(bothInRight.wrongSideRaised).toBe(true);
    expect(bothInRight.romDeg).toBe(0);
    expect(bothInRight.wrongSideBannerTh).toBe(
      'ท่านี้ฝึกเฉพาะข้างขวา! กรุณาลดแขนซ้ายลง และยกเฉพาะแขนขวาข้างเดียว',
    );

    // 3. RIGHT elbow flexion + curling wrong (left) elbow -> LEFT_ARM_RAISED_IN_RIGHT_MODE
    const wrongElbowPose = createNeutralLandmarks({
      [POSE_INDEX.LEFT_ELBOW]: { x: 0.60, y: 0.55, z: 0, visibility: 0.98 },
      [POSE_INDEX.LEFT_WRIST]: { x: 0.59, y: 0.38, z: -0.06, visibility: 0.98 },
    });
    const elbWrong = measureLiveJointAngleAndTilt(wrongElbowPose, 'right_shoulder', 'any', undefined, {
      exercise_id: 'ELDERLY_ELB_FLEX_EXT_R',
      name_th: 'งอ-เหยียดข้อศอกขวา',
    });
    expect(elbWrong.sideViolation).toBe('LEFT_ARM_RAISED_IN_RIGHT_MODE');
    expect(elbWrong.wrongSideRaised).toBe(true);
    expect(elbWrong.romDeg).toBe(0);

    // 4. BOTH mode (`ELDERLY_CLASPED_ARM_RAISE`): single arm -> blocked (`SINGLE_ARM_IN_BOTH_MODE`); symmetric both -> average ROM
    const singleArmInBoth = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.38, y: 0.20, z: -0.05, visibility: 0.99 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.38, y: 0.06, z: -0.05, visibility: 0.99 },
    });
    const claspedMeta = {
      exercise_id: 'ELDERLY_CLASPED_ARM_RAISE',
      name_th: '[สธ. ผู้สูงอายุ] ประสานมือยกแขนขึ้นด้านหน้า',
    };
    const bothSingleBlocked = measureLiveJointAngleAndTilt(
      singleArmInBoth,
      'right_shoulder',
      'bilateral',
      undefined,
      claspedMeta,
    );
    expect(bothSingleBlocked.sideViolation).toBe('SINGLE_ARM_IN_BOTH_MODE');
    expect(bothSingleBlocked.wrongSideRaised).toBe(true);
    expect(bothSingleBlocked.romDeg).toBe(0);
    expect(bothSingleBlocked.wrongSideBannerTh).toBe(
      'ท่านี้ฝึกทั้งสองข้างพร้อมกัน กรุณายกแขนทั้ง 2 ข้างขึ้นพร้อมกันครับ',
    );

    const bothValid = measureLiveJointAngleAndTilt(
      bothArmsRaised,
      'right_shoulder',
      'bilateral',
      undefined,
      claspedMeta,
    );
    expect(bothValid.sideViolation).toBe('NONE');
    expect(bothValid.wrongSideRaised).toBe(false);
    expect(bothValid.leftArmRom!).toBeGreaterThan(140);
    expect(bothValid.rightArmRom!).toBeGreaterThan(140);
    expect(bothValid.romDeg!).toBeGreaterThan(140);
  });

  it('computes 60FPS Lerp (alpha=0.42), object-cover canvas mapping, and dashed red wrong-arm skeleton rendering', () => {
    // 1. Frame-to-frame Lerp (alpha = 0.42)
    const prevPts = createNeutralLandmarks();
    const targetPts = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.39, y: 0.18, z: -0.1, visibility: 0.99 },
    });
    const lerped = lerpPoseLandmarksAlpha(prevPts, targetPts, 0.42);
    expect(lerped[POSE_INDEX.RIGHT_WRIST].y).toBeCloseTo(0.68 + (0.18 - 0.68) * 0.42, 4);

    // 2. Object-cover + scale-x-[-1] mirroring: raw X > 0.5 (patient anatomical LEFT) renders on screen LEFT (< 0.5 * canvasW)
    const mappedLeftArm = mapVideoPointToCoverCanvas(0.75, 0.5, 640, 360, 800, 450, true);
    expect(mappedLeftArm.x).toBeCloseTo(200, 1);
    expect(mappedLeftArm.y).toBeCloseTo(225, 1);

    // 3. Dashed Red (#EF4444) overlay on violating arm in wrong-side mode
    const dashPatterns: number[][] = [];
    const strokes: string[] = [];
    const mockCtx = {
      save: () => {},
      restore: () => {},
      setTransform: () => {},
      clearRect: () => {},
      beginPath: () => {},
      closePath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      setLineDash: (arr: number[]) => {
        if (arr.length > 0) dashPatterns.push([...arr]);
      },
      roundRect: () => {},
      arc: () => {},
      stroke: () => {
        strokes.push(String(mockCtx.strokeStyle));
      },
      fill: () => {},
      fillText: () => {},
      measureText: (t: string) => ({ width: t.length * 7 }),
      strokeStyle: '#000000',
      fillStyle: '#000000',
      lineWidth: 1,
      lineCap: 'round',
      lineJoin: 'round',
      shadowColor: 'transparent',
      shadowBlur: 0,
      globalAlpha: 1,
      font: 'sans-serif',
      textAlign: 'center',
      textBaseline: 'middle',
    };
    const fakeCanvas = {
      clientWidth: 640,
      clientHeight: 360,
      width: 640,
      height: 360,
      getContext: () => mockCtx,
    } as unknown as HTMLCanvasElement;

    drawLivePoseOverlayOnCanvas(fakeCanvas, [createNeutralLandmarks()], {
      targetJoint: 'right_shoulder',
      expectedPlane: 'flexion',
      romDeg: 0,
      targetRomDeg: 125,
      holdRatio: 0,
      trunkTiltDeg: 2,
      isMultiPerson: false,
      isImpostorOrEmergency: false,
      sideViolation: 'LEFT_ARM_RAISED_IN_RIGHT_MODE',
      wrongSideRaised: true,
      wrongSideBannerTh: 'ท่านี้ฝึกเฉพาะข้างขวา! กรุณาลดแขนซ้ายลง และยกเฉพาะแขนขวาข้างเดียว',
      canvasWidth: 640,
      canvasHeight: 360,
    });
    expect(dashPatterns).toContainEqual([8, 6]);
    expect(strokes).toContain('#EF4444');
  });

  it('enforces Option A immediate rep bank + mandatory arm-lower gate without compensation/owner resets', () => {
    let state: ElderlyHoldRepState = {
      phase: 'PHASE_1_HOLDING',
      holdElapsedSec: 0,
      completedReps: 0,
      cooldownStartedAtMs: 0,
      repCelebrateUntilMs: 0,
      loweredFrameStreak: 0,
    };

    const stepTick = (
      romDeg: number | null,
      dtSec: number,
      nowMs: number,
      opts?: {
        sideViolation?: 'NONE' | 'LEFT_ARM_RAISED_IN_RIGHT_MODE' | 'SINGLE_ARM_IN_BOTH_MODE';
        exerciseCode?: string;
        exerciseSide?: 'LEFT' | 'RIGHT' | 'BOTH';
        targetRomDeg?: number;
        targetHoldSec?: number;
        leftArmRomDeg?: number | null;
        rightArmRomDeg?: number | null;
        isCompensatedNow?: boolean;
        postureBannerTh?: string | null;
        armWristLowered?: boolean;
        handsOutOfFrameRaised?: boolean;
        blockCounting?: boolean;
      },
    ) => {
      const sideViolation = opts?.sideViolation ?? 'NONE';
      const res = stepElderlyHoldAndRepStateMachine({
        state,
        activeRomDeg: romDeg,
        leftArmRomDeg: opts?.leftArmRomDeg,
        rightArmRomDeg: opts?.rightArmRomDeg,
        exerciseCode: opts?.exerciseCode,
        exerciseSide: opts?.exerciseSide ?? 'RIGHT',
        targetRomDeg: opts?.targetRomDeg ?? 115,
        targetHoldSec: opts?.targetHoldSec ?? 3.0,
        targetReps: 10,
        dtSec,
        nowMs,
        armWristLowered: opts?.armWristLowered,
        handsOutOfFrameRaised: opts?.handsOutOfFrameRaised,
        sideViolation,
        wrongSideBannerTh: sideViolation === 'NONE' ? null : 'wrong side',
        wrongPlaneRaised: false,
        wrongPlaneBannerTh: null,
        isCompensatedNow: opts?.isCompensatedNow ?? false,
        postureBannerTh: opts?.postureBannerTh ?? null,
        blockCounting: opts?.blockCounting ?? false,
      });
      state = res.nextState;
      return res;
    };

    // 1. Exact angle gate: 78 deg (< 0.82 * 115 = 94.3 deg) does NOT falsely enter hold; >= 95 deg accumulates smoothly!
    let nowCursor = 0;
    const belowExactGate = stepTick(78, 0.1, (nowCursor += 50), { blockCounting: false });
    expect(state.holdElapsedSec).toBe(0);
    expect(belowExactGate.statusKind).toBe('ACTIVE_REP');

    let lastRes = stepTick(98, 0.1, (nowCursor += 100), { blockCounting: false });
    expect(state.phase).toBe('PHASE_1_HOLDING');
    expect(state.holdElapsedSec).toBeCloseTo(0.1, 2);
    expect(state.completedReps).toBe(0);
    expect(lastRes.bannerTh).toContain('ค้างท่าไว้ในองศาที่ถูกต้อง');

    // 2. Continue holding at exact target ROM with posture compensation flag -> NEVER resets or stalls timer!
    for (let i = 0; i < 10; i += 1) {
      lastRes = stepTick(98, 0.1, (nowCursor += 100), {
        isCompensatedNow: true,
        postureBannerTh: 'อย่ายักไหล่ช่วยครับ',
      });
    }
    expect(state.holdElapsedSec).toBeCloseTo(1.1, 2);
    expect(lastRes.bannerTh).toContain('ค้างท่าไว้ในองศาที่ถูกต้อง');

    // 3. Brief dip < 0.82 * 115 decays gently at dt * 0.15 (NEVER warps to 0.0s!)
    lastRes = stepTick(50, 0.2, (nowCursor += 200));
    expect(state.holdElapsedSec).toBeCloseTo(1.1 - 0.2 * 0.15, 2);

    // 4. Moment hold reaches 100% (3.0s) -> IMMEDIATELY increments completedReps 0 -> 1 & locks WAIT_LOWER_ARM at 100%!
    for (let i = 0; i < 25; i += 1) {
      lastRes = stepTick(118, 0.1, (nowCursor += 100));
      if (lastRes.justCompletedRep) break;
    }
    expect(lastRes.justCompletedRep).toBe(true);
    expect(lastRes.holdCompleteWaitLower).toBe(true);
    expect(state.completedReps).toBe(1);
    expect(state.phase).toBe('PHASE_2_WAIT_LOWER_TO_SCORE');
    expect(state.holdElapsedSec).toBeCloseTo(3.0, 2);
    expect(lastRes.holdProgressPct).toBe(100);
    expect(lastRes.holdRemainingSec).toBe(0);
    expect(lastRes.bannerTh).toContain('ได้ +1 แต้มแล้ว! (รวม 1/10 ครั้ง)');
    expect(lastRes.bannerTh).toContain('กรุณาเอาแขนลงข้างลำตัวเพื่อเริ่มนับรอบถัดไป');

    // 5. CRITICAL CHECK: Keeping arm held up at 118 deg for 10 full seconds MUST stay locked at 1 rep (no spam!)
    for (let i = 0; i < 100; i += 1) {
      lastRes = stepTick(118, 0.1, (nowCursor += 100), { armWristLowered: false });
      expect(lastRes.justCompletedRep).toBe(false);
    }
    expect(state.completedReps).toBe(1);
    expect(state.phase).toBe('PHASE_2_WAIT_LOWER_TO_SCORE');
    expect(state.holdElapsedSec).toBeCloseTo(3.0, 2);
    expect(lastRes.holdProgressPct).toBe(100);

    // 6. Lowering arm (<= max(48, 115 * 0.62) = 71.3 deg, or wrist dropped) for 3 frames unlocks timer back to 0.0s for rep #2!
    for (let f = 1; f <= 2; f += 1) {
      const preUnlock = stepTick(45, 0.033, (nowCursor += 33), { armWristLowered: true });
      expect(preUnlock.unlockedToReady).toBeUndefined();
      expect(preUnlock.nextState.phase).toBe('PHASE_2_WAIT_LOWER_TO_SCORE');
    }
    const unlocked = stepTick(45, 0.033, (nowCursor += 33), { armWristLowered: true });
    expect(unlocked.unlockedToReady).toBe(true);
    expect(state.completedReps).toBe(1);
    expect(state.phase).toBe('PHASE_1_HOLDING');
    expect(state.holdElapsedSec).toBe(0);
    expect(unlocked.holdProgressPct).toBe(0);

    // 7. Temporary wrong-side glitch decays gently (0.15x), NEVER warps accumulated hold to 0.0s!
    stepTick(108, 0.2, (nowCursor += 200));
    stepTick(108, 0.2, (nowCursor += 200));
    expect(state.holdElapsedSec).toBeCloseTo(0.4, 2);
    const blockedRes = stepTick(108, 0.2, (nowCursor += 200), {
      sideViolation: 'LEFT_ARM_RAISED_IN_RIGHT_MODE',
    });
    expect(blockedRes.statusKind).toBe('WRONG_LIMB');
    expect(state.holdElapsedSec).toBeCloseTo(0.4 - 0.2 * 0.15, 2);
    expect(state.completedReps).toBe(1);

    // 8. Fine-motor ELDERLY_WRIST_FINGER at 2.5s hold + "hands out of frame while arm raised":
    // accumulates smoothly -> scores +1 at 2.5s -> unlocks after 1.2s wait!
    state = {
      phase: 'PHASE_1_HOLDING',
      holdElapsedSec: 0,
      completedReps: 0,
      cooldownStartedAtMs: 0,
      repCelebrateUntilMs: 0,
      loweredFrameStreak: 0,
    };
    let wristScored = false;
    for (let i = 0; i < 30; i += 1) {
      const r = stepTick(null, 0.1, (nowCursor += 100), {
        exerciseCode: 'ELDERLY_WRIST_FINGER',
        targetRomDeg: 70,
        targetHoldSec: 2.5,
        handsOutOfFrameRaised: true,
      });
      if (r.justCompletedRep) {
        wristScored = true;
        break;
      }
    }
    expect(wristScored).toBe(true);
    expect(state.completedReps).toBe(1);
    expect(state.phase).toBe('PHASE_2_WAIT_LOWER_TO_SCORE');

    // After 1.2s in Wait-Lower for fine-motor wrist exercise, unlocks ready for rep #2
    const unlockFine = stepTick(84, 0.1, (nowCursor += 1300), {
      exerciseCode: 'ELDERLY_WRIST_FINGER',
      targetRomDeg: 70,
      targetHoldSec: 2.5,
      handsOutOfFrameRaised: false,
      armWristLowered: false,
    });
    expect(unlockFine.unlockedToReady).toBe(true);
    expect(state.holdElapsedSec).toBe(0);
    expect(state.phase).toBe('PHASE_1_HOLDING');

    // 9. BOTH mode bilateral Option A rep bank: holds BOTH to 3.0s -> scores +1 immediately -> keeps locked until BOTH lowered!
    let bothState: ElderlyHoldRepState = {
      phase: 'PHASE_1_HOLDING',
      holdElapsedSec: 0,
      completedReps: 0,
      cooldownStartedAtMs: 0,
      repCelebrateUntilMs: 0,
      loweredFrameStreak: 0,
    };
    const stepBoth = (rom: number, lRom: number, rRom: number, dt: number, armWristLowered = false) => {
      const r = stepElderlyHoldAndRepStateMachine({
        state: bothState,
        activeRomDeg: rom,
        leftArmRomDeg: lRom,
        rightArmRomDeg: rRom,
        exerciseSide: 'BOTH',
        targetRomDeg: 115,
        targetHoldSec: 3.0,
        targetReps: 10,
        dtSec: dt,
        nowMs: (nowCursor += 33),
        armWristLowered,
        sideViolation: 'NONE',
        wrongSideBannerTh: null,
        wrongPlaneRaised: false,
        wrongPlaneBannerTh: null,
        isCompensatedNow: false,
        postureBannerTh: null,
      });
      bothState = r.nextState;
      return r;
    };
    for (let i = 0; i < 32; i += 1) {
      stepBoth(117.9, 117.0, 118.8, 0.1, false);
    }
    expect(bothState.phase).toBe('PHASE_2_WAIT_LOWER_TO_SCORE');
    expect(bothState.completedReps).toBe(1);

    // Lowering only left arm while right arm stays at 90 deg keeps locked in Wait-Lower without starting rep #2!
    for (let i = 0; i < 5; i += 1) {
      const partialLower = stepBoth(55, 20, 90, 0.033, false);
      expect(partialLower.unlockedToReady).toBeUndefined();
      expect(bothState.phase).toBe('PHASE_2_WAIT_LOWER_TO_SCORE');
    }

    // Lowering BOTH arms <= 71.3 deg for 3 consecutive frames unlocks for rep #2 while keeping completedReps === 1!
    stepBoth(22, 20, 24, 0.033, true);
    stepBoth(22, 20, 24, 0.033, true);
    const bothUnlocked = stepBoth(22, 20, 24, 0.033, true);
    expect(bothUnlocked.unlockedToReady).toBe(true);
    expect(bothState.completedReps).toBe(1);
    expect(bothState.phase).toBe('PHASE_1_HOLDING');
    expect(bothState.holdElapsedSec).toBe(0);

    // Check anatomical wrist height evaluator directly
    const raisedPose = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.39, y: 0.25, z: 0, visibility: 0.99 },
    });
    expect(
      evaluateActiveWristsLowered({
        landmarks: raisedPose,
        exerciseSide: 'RIGHT',
        targetJoint: 'right_shoulder',
      }),
    ).toBe(false);
    expect(
      evaluateActiveWristsLowered({
        landmarks: createNeutralLandmarks(),
        exerciseSide: 'RIGHT',
        targetJoint: 'right_shoulder',
      }),
    ).toBe(true);
  });

  it('resolves BOTH exercises consistently across metadata hints, limb prompts, and bilateral arm raises without false RIGHT-only alerts', () => {
    // 1. Even when prescribed_side is omitted and target_joint defaults to right_shoulder, name/schedule side resolves BOTH
    const bothByNameOnly = {
      exercise_id: 'ex-custom-abd',
      name_th: '[ผู้สูงอายุ] กางแขนด้านข้าง (ฝึกกางแขนสวมเสื้อ) — ทั้งสองข้างพร้อมกัน (Both)',
      name_en: 'Elderly Care: Shoulder Abduction (Both Sides Together)',
      target_joint: 'right_shoulder' as const,
      expected_plane: 'abduction' as const,
    };
    expect(resolveActiveExerciseSide(bothByNameOnly, undefined, 'right_shoulder', 'abduction')).toBe('BOTH');
    expect(
      resolveActiveExerciseSide(
        { exercise_id: 'ELDERLY_SH_ABD', target_joint: 'right_shoulder' },
        { side: 'BOTH' },
      ),
    ).toBe('BOTH');

    // 2. getPrescribedLimbPromptTh in BOTH mode NEVER returns right-arm or left-arm-only warning!
    const bothPrompt = getPrescribedLimbPromptTh('right_shoulder', 'abduction', 'BOTH');
    expect(bothPrompt.bannerAlertTh).toBe(
      'ท่านี้ฝึกทั้งสองข้างพร้อมกัน กรุณายกแขนทั้ง 2 ข้างขึ้นพร้อมกันครับ',
    );
    expect(bothPrompt.bannerAlertTh).not.toContain('เฉพาะข้างขวา');
    expect(bothPrompt.bannerAlertTh).not.toContain('เฉพาะข้างซ้าย');

    // 3. Raising both arms bilaterally (~118 deg & ~65 deg mild elderly asymmetry) NEVER triggers WRONG_LIMB!
    const asymmetricBothAbduction = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_SHOULDER]: { x: 0.40, y: 0.28, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.25, y: 0.22, z: -0.02, visibility: 0.99 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.14, y: 0.17, z: -0.04, visibility: 0.99 },
      [POSE_INDEX.LEFT_SHOULDER]: { x: 0.60, y: 0.28, z: 0, visibility: 0.99 },
      [POSE_INDEX.LEFT_ELBOW]: { x: 0.72, y: 0.31, z: -0.02, visibility: 0.99 },
      [POSE_INDEX.LEFT_WRIST]: { x: 0.82, y: 0.34, z: -0.04, visibility: 0.99 },
    });
    const bothAbdRes = measureLiveJointAngleAndTilt(
      asymmetricBothAbduction,
      'right_shoulder',
      'abduction',
      undefined,
      bothByNameOnly,
      { targetRomDeg: 115 },
    );
    expect(bothAbdRes.wrongSideRaised).toBe(false);
    expect(bothAbdRes.sideViolation).toBe('NONE');
    expect(bothAbdRes.romDeg).not.toBeNull();
    expect(bothAbdRes.romDeg!).toBeGreaterThan(75);
  });

  it('unifies catalog to 15 master exercises and enforces LEFT, RIGHT, and BOTH prescriptions end-to-end', () => {
    expect(CLINICAL_EXERCISES).toHaveLength(15);
    const mergedLegacy = mergeDuplicateSideExercises([
      ...CLINICAL_EXERCISES,
      { ...CLINICAL_EXERCISES[0], id: 'ELDERLY_SH_FLEX_R', code: 'ELDERLY_SH_FLEX_R' },
      { ...CLINICAL_EXERCISES[0], id: 'ELDERLY_SH_FLEX_L', code: 'ELDERLY_SH_FLEX_L' },
    ]);
    expect(mergedLegacy).toHaveLength(15);

    const todaySchedule = resolveTodayPatientSchedule({
      rehabSchedules: [
        {
          id: 'u-left',
          patientId: 'pat-1',
          exerciseId: 'ELDERLY_SH_FLEX_LEFT',
          exerciseCode: 'ELDERLY_SH_FLEX',
          side: 'LEFT',
          effectiveCode: 'ELDERLY_SH_FLEX_LEFT',
          scheduledDate: '2026-11-17',
          sets: 3,
          reps: 10,
          status: 'ACTIVE',
        },
        {
          id: 'u-right',
          patientId: 'pat-1',
          exerciseId: 'ELDERLY_SH_FLEX_RIGHT',
          exerciseCode: 'ELDERLY_SH_FLEX',
          side: 'RIGHT',
          effectiveCode: 'ELDERLY_SH_FLEX_RIGHT',
          scheduledDate: '2026-11-17',
          sets: 3,
          reps: 10,
          status: 'ACTIVE',
        },
        {
          id: 'u-both',
          patientId: 'pat-1',
          exerciseId: 'ELDERLY_SH_FLEX_BOTH',
          exerciseCode: 'ELDERLY_SH_FLEX',
          side: 'BOTH',
          effectiveCode: 'ELDERLY_SH_FLEX_BOTH',
          scheduledDate: '2026-11-17',
          sets: 3,
          reps: 10,
          status: 'ACTIVE',
        },
      ],
      nextAppointmentDate: '2026-11-17',
      now: new Date(2026, 10, 17, 10, 0, 0),
    });

    expect(todaySchedule.hasAppointmentToday).toBe(true);
    expect(todaySchedule.todayExercises).toHaveLength(3);
    expect(todaySchedule.todayExercises[0].nameTh).toContain('ข้างซ้าย');
    expect(todaySchedule.todayExercises[1].nameTh).toContain('ข้างขวา');
    expect(todaySchedule.todayExercises[2].nameTh).toContain('ทั้งสองข้าง');

    const mapped = mapTodayExercisesToPrescriptions(todaySchedule.todayExercises);
    expect(mapped[0].prescribed_side).toBe('LEFT');
    expect(mapped[0].target_joint).toBe('left_shoulder');
    expect(mapped[1].prescribed_side).toBe('RIGHT');
    expect(mapped[1].target_joint).toBe('right_shoulder');
    expect(mapped[2].prescribed_side).toBe('BOTH');

    // Mannequin follows prescribed_side cleanly
    expect(resolveExercisePostureSpec(mapped[0], 'th').side).toBe('left');
    expect(resolveExercisePostureSpec(mapped[1], 'th').side).toBe('right');
    expect(resolveExercisePostureSpec(mapped[2], 'th').side).toBe('both');

    // Pose AI enforces LEFT-only, RIGHT-only, and BOTH-simultaneous on ELDERLY_SH_FLEX
    const leftForwardPts = createNeutralLandmarks({
      [POSE_INDEX.LEFT_ELBOW]: { x: 0.58, y: 0.34, z: -0.22, visibility: 0.99 },
      [POSE_INDEX.LEFT_WRIST]: { x: 0.58, y: 0.34, z: -0.44, visibility: 0.99 },
    });
    const rightForwardPts = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.42, y: 0.34, z: -0.22, visibility: 0.99 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.42, y: 0.34, z: -0.44, visibility: 0.99 },
    });
    const bothForwardPts = createNeutralLandmarks({
      [POSE_INDEX.LEFT_ELBOW]: { x: 0.58, y: 0.34, z: -0.22, visibility: 0.99 },
      [POSE_INDEX.LEFT_WRIST]: { x: 0.58, y: 0.34, z: -0.44, visibility: 0.99 },
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.42, y: 0.34, z: -0.22, visibility: 0.99 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.42, y: 0.34, z: -0.44, visibility: 0.99 },
    });

    // LEFT prescription: accepts left arm only, rejects right arm & both arms
    const leftOk = measureLiveJointAngleAndTilt(leftForwardPts, mapped[0].target_joint, 'flexion', undefined, mapped[0]);
    expect(leftOk.wrongSideRaised).toBe(false);
    expect(leftOk.romDeg).toBeGreaterThan(75);
    const leftWrongRight = measureLiveJointAngleAndTilt(rightForwardPts, mapped[0].target_joint, 'flexion', undefined, mapped[0]);
    expect(leftWrongRight.wrongSideRaised).toBe(true);
    const leftWrongBoth = measureLiveJointAngleAndTilt(bothForwardPts, mapped[0].target_joint, 'flexion', undefined, mapped[0]);
    expect(leftWrongBoth.wrongSideRaised).toBe(true);

    // BOTH prescription on unified ELDERLY_SH_FLEX: blocks single-arm lift, accepts synchronized both arms
    const bothRejectSingle = measureLiveJointAngleAndTilt(rightForwardPts, mapped[2].target_joint, 'flexion', undefined, mapped[2]);
    expect(bothRejectSingle.wrongSideRaised).toBe(true);
    expect(bothRejectSingle.sideViolation).toBe('SINGLE_ARM_IN_BOTH_MODE');
    const bothAcceptTwo = measureLiveJointAngleAndTilt(bothForwardPts, mapped[2].target_joint, 'flexion', undefined, mapped[2]);
    expect(bothAcceptTwo.wrongSideRaised).toBe(false);
    expect(bothAcceptTwo.romDeg).toBeGreaterThan(75);
  });

  it('measures exact anatomical ROM across raises, proximity reaches, distal fallbacks, and neck tilt without artificial inflation', () => {
    // 1. Exact shoulder flexion goniometry: chest-level ~60 deg raise MUST NOT inflate to 112.5 deg; true ~120 deg raise reaches >= 110 deg
    const chestHighPose = createNeutralLandmarks({
      [POSE_INDEX.LEFT_SHOULDER]: { x: 0.60, y: 0.25, z: 0, visibility: 0.99 },
      [POSE_INDEX.LEFT_HIP]: { x: 0.57, y: 0.65, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_SHOULDER]: { x: 0.40, y: 0.25, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_HIP]: { x: 0.43, y: 0.65, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.40, y: 0.36, z: -0.18, visibility: 0.99 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.40, y: 0.30, z: -0.32, visibility: 0.99 },
    });
    const chestOnlyRes = solveElderlyClinicalJointBiomechanics({
      landmarks: chestHighPose,
      targetJoint: 'right_shoulder',
      exerciseSide: 'RIGHT',
      expectedPlane: 'flexion',
      targetRomDeg: 125,
      jointMode: 'default',
    });
    expect(chestOnlyRes.wrongSideRaised).toBe(false);
    expect(chestOnlyRes.romDeg).not.toBeNull();
    expect(chestOnlyRes.romDeg!).toBeGreaterThanOrEqual(50);
    expect(chestOnlyRes.romDeg!).toBeLessThan(95);

    const trueOverheadPose = createNeutralLandmarks({
      [POSE_INDEX.LEFT_SHOULDER]: { x: 0.60, y: 0.38, z: 0, visibility: 0.99 },
      [POSE_INDEX.LEFT_HIP]: { x: 0.57, y: 0.72, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_SHOULDER]: { x: 0.40, y: 0.38, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_HIP]: { x: 0.43, y: 0.72, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.40, y: 0.27, z: -0.18, visibility: 0.99 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.40, y: 0.16, z: -0.35, visibility: 0.99 },
    });
    const raiseRes = solveElderlyClinicalJointBiomechanics({
      landmarks: trueOverheadPose,
      targetJoint: 'right_shoulder',
      exerciseSide: 'RIGHT',
      expectedPlane: 'flexion',
      targetRomDeg: 125,
      jointMode: 'default',
    });
    expect(raiseRes.wrongSideRaised).toBe(false);
    expect(raiseRes.romDeg).not.toBeNull();
    expect(raiseRes.romDeg!).toBeGreaterThanOrEqual(112.5);

    // Resting opposite arm tilted out ~42 deg stays tolerated (<= 60 deg threshold)
    const mildRestSway = createNeutralLandmarks({
      [POSE_INDEX.LEFT_SHOULDER]: { x: 0.60, y: 0.25, z: 0, visibility: 0.99 },
      [POSE_INDEX.LEFT_HIP]: { x: 0.57, y: 0.65, z: 0, visibility: 0.99 },
      [POSE_INDEX.LEFT_ELBOW]: { x: 0.60, y: 0.38, z: -0.10, visibility: 0.99 },
      [POSE_INDEX.LEFT_WRIST]: { x: 0.60, y: 0.32, z: -0.22, visibility: 0.99 },
      [POSE_INDEX.RIGHT_SHOULDER]: { x: 0.40, y: 0.25, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_HIP]: { x: 0.43, y: 0.65, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.34, y: 0.43, z: -0.04, visibility: 0.99 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.29, y: 0.53, z: -0.04, visibility: 0.99 },
    });
    const mildToleranceRes = solveElderlyClinicalJointBiomechanics({
      landmarks: mildRestSway,
      targetJoint: 'left_shoulder',
      exerciseSide: 'LEFT',
      expectedPlane: 'flexion',
      targetRomDeg: 125,
      jointMode: 'default',
    });
    expect(mildToleranceRes.wrongSideRaised).toBe(false);

    // 2. Proximity reach (cross_body): entering 1.15 * shoulderWidth (0.20) hits ~100% of targetRomDeg (110)
    const crossBodyNearPose = createNeutralLandmarks({
      [POSE_INDEX.LEFT_SHOULDER]: { x: 0.60, y: 0.25, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_SHOULDER]: { x: 0.40, y: 0.25, z: 0, visibility: 0.99 },
      [POSE_INDEX.LEFT_ELBOW]: { x: 0.55, y: 0.42, z: -0.1, visibility: 0.99 },
      [POSE_INDEX.LEFT_WRIST]: { x: 0.46, y: 0.39, z: -0.18, visibility: 0.99 }, // dist to oppSh ~ 0.152 <= 1.15 * 0.20
    });
    const crossRes = solveElderlyClinicalJointBiomechanics({
      landmarks: crossBodyNearPose,
      targetJoint: 'left_shoulder',
      exerciseSide: 'LEFT',
      targetRomDeg: 110,
      jointMode: 'cross_body',
    });
    expect(crossRes.romDeg).not.toBeNull();
    expect(crossRes.romDeg!).toBeGreaterThanOrEqual(105);

    // 3. Distal fallback without HandLandmarker (handLandmarksBySide omitted): measures true wrist dorsiflexion angle
    const distalPose = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.45, y: 0.42, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.33, y: 0.42, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_INDEX]: { x: 0.30, y: 0.34, z: 0, visibility: 0.95 }, // ~69 deg true wrist extension upward
      [POSE_INDEX.RIGHT_THUMB]: { x: 0.32, y: 0.36, z: 0, visibility: 0.95 },
    });
    const distalRes = solveElderlyClinicalJointBiomechanics({
      landmarks: distalPose,
      targetJoint: 'right_shoulder',
      exerciseSide: 'RIGHT',
      targetRomDeg: 70,
      jointMode: 'wrist_finger',
    });
    expect(distalRes.lowVisibilityAlertTh).toBeNull();
    expect(distalRes.romDeg).not.toBeNull();
    expect(distalRes.romDeg!).toBeGreaterThanOrEqual(55);

    // 4. Neck lateral tilt reports EXACT geometric angle (zero fake 1.6x gain: ~14 deg tilt -> ~14 deg, ~28 deg tilt -> ~28 deg)
    const neckSmallTiltPose = createNeutralLandmarks({
      [POSE_INDEX.LEFT_SHOULDER]: { x: 0.60, y: 0.25, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_SHOULDER]: { x: 0.40, y: 0.25, z: 0, visibility: 0.99 },
      [POSE_INDEX.LEFT_EYE]: { x: 0.54, y: 0.145, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_EYE]: { x: 0.46, y: 0.125, z: 0, visibility: 0.99 },
    });
    const neckSmallRes = solveElderlyClinicalJointBiomechanics({
      landmarks: neckSmallTiltPose,
      targetJoint: 'spine',
      targetRomDeg: 35,
      jointMode: 'neck',
    });
    expect(neckSmallRes.romDeg!).toBeGreaterThanOrEqual(11);
    expect(neckSmallRes.romDeg!).toBeLessThanOrEqual(17);

    const neckFullTiltPose = createNeutralLandmarks({
      [POSE_INDEX.LEFT_SHOULDER]: { x: 0.60, y: 0.25, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_SHOULDER]: { x: 0.40, y: 0.25, z: 0, visibility: 0.99 },
      [POSE_INDEX.LEFT_EYE]: { x: 0.54, y: 0.165, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_EYE]: { x: 0.46, y: 0.122, z: 0, visibility: 0.99 }, // atan2(0.043, 0.08) = 28.3 deg
    });
    const neckFullRes = solveElderlyClinicalJointBiomechanics({
      landmarks: neckFullTiltPose,
      targetJoint: 'spine',
      targetRomDeg: 35,
      jointMode: 'neck',
    });
    expect(neckFullRes.romDeg!).toBeGreaterThanOrEqual(25);
    expect(neckFullRes.romDeg!).toBeLessThanOrEqual(32);
  });

  it('never leaks candidate name on Kiosk bounding box below 0.84 or before 6/6 streak completes', () => {
    const unknownState = resolveKioskFaceBoundingBoxOverlay({
      isSpoof: false,
      isBioVerified: true,
      rawCosine: 0.52,
      streak: 0,
      requiredStreak: 6,
      confirmedCandidateName: 'สมชาย ใจดี',
      confirmedCandidateHn: 'HN-75127',
    });
    expect(unknownState.variant).toBe('UNREGISTERED');
    expect(unknownState.boxColor).toBe('amber');
    expect(unknownState.displayName).toBeNull();
    expect(unknownState.label).toContain('กำลังตรวจสอบใบหน้า');
    expect(unknownState.label).not.toContain('สมชาย');

    const confirmingState = resolveKioskFaceBoundingBoxOverlay({
      isSpoof: false,
      isBioVerified: true,
      rawCosine: 0.88,
      streak: 2,
      requiredStreak: 6,
      confirmedCandidateName: 'สมชาย ใจดี',
      confirmedCandidateHn: 'HN-75127',
    });
    expect(confirmingState.variant).toBe('CONFIRMING');
    expect(confirmingState.boxColor).toBe('blue');
    expect(confirmingState.displayName).toBeNull();
    expect(confirmingState.label).toContain('กำลังตรวจสอบใบหน้า... (2/6)');
    expect(confirmingState.label).not.toContain('สมชาย');

    const verifiedState = resolveKioskFaceBoundingBoxOverlay({
      isSpoof: false,
      isBioVerified: true,
      rawCosine: 0.91,
      streak: 6,
      requiredStreak: 6,
      confirmedCandidateName: 'สมชาย ใจดี',
      confirmedCandidateHn: 'HN-75127',
    });
    expect(verifiedState.variant).toBe('VERIFIED');
    expect(verifiedState.boxColor).toBe('emerald');
    expect(verifiedState.displayName).toBe('สมชาย ใจดี');
    expect(verifiedState.label).toContain('ยืนยันเจ้าของบัญชี: สมชาย ใจดี');
  });

  it('rejects out-of-frame / teleported limb joints, suppresses glitching bone lines, and strictly tethers 21-pt hand mesh to valid wrist', () => {
    // 1. Border (3%) & confidence (>= 0.52) gate
    expect(
      isJointValidInFrame({
        lm: { x: 0.5, y: 0.02, z: 0, visibility: 0.95 },
        canvasPt: { x: 320, y: 9.6 },
        canvasW: 640,
        canvasH: 480,
      }),
    ).toBe(false);
    expect(
      isJointValidInFrame({
        lm: { x: 0.5, y: 0.5, z: 0, visibility: 0.45 },
        canvasPt: { x: 320, y: 240 },
        canvasW: 640,
        canvasH: 480,
      }),
    ).toBe(false);
    expect(
      isJointValidInFrame({
        lm: { x: 0.5, y: 0.5, z: 0, visibility: 0.92 },
        canvasPt: { x: 637, y: 240 },
        canvasW: 640,
        canvasH: 480,
      }),
    ).toBe(false);

    // 2. Kinematic anti-teleportation & border spike rejection
    const basePose = createNeutralLandmarks();
    const teleportedPose = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.39, y: 0.015, z: 0, visibility: 0.9 },
      [POSE_INDEX.LEFT_WRIST]: { x: 0.61, y: 0.15, z: 0, visibility: 0.95 }, // sudden jump > 0.38 * shoulderWidth
    });
    const locked = applyKinematicSkeletonLock({
      prevSmoothed: basePose,
      rawLandmarks: teleportedPose,
      videoW: 640,
      videoH: 480,
      canvasW: 640,
      canvasH: 480,
    });
    expect(locked.landmarks[POSE_INDEX.RIGHT_WRIST].visibility).toBe(0);
    // Clamped left wrist step must NOT jump full 0.53 -> stays <= 0.12 * shoulderWidth from prev (0.61, 0.68)
    const clampDistPx = Math.hypot(
      (locked.landmarks[POSE_INDEX.LEFT_WRIST].x - 0.61) * 640,
      (locked.landmarks[POSE_INDEX.LEFT_WRIST].y - 0.68) * 480,
    );
    expect(clampDistPx).toBeLessThanOrEqual(0.12 * (0.16 * 640) + 1.5);

    // 3. Draw gate: out-of-frame wrist (normY < 0.03) OR stretched forearm (> 1.3 * shoulderWidth) NEVER draws glitch line + shows badge
    for (const badWristPose of [
      createNeutralLandmarks({ [POSE_INDEX.RIGHT_WRIST]: { x: 0.40, y: 0.015, z: 0, visibility: 0.95 } }),
      createNeutralLandmarks({ [POSE_INDEX.RIGHT_WRIST]: { x: 0.12, y: 0.85, z: 0, visibility: 0.95 } }),
    ]) {
      const drawnLines: { x1: number; y1: number; x2: number; y2: number }[] = [];
      const fillTexts: string[] = [];
      let lastMove = { x: 0, y: 0 };
      const mockCtx = {
        save: () => {},
        restore: () => {},
        setTransform: () => {},
        clearRect: () => {},
        beginPath: () => {},
        closePath: () => {},
        moveTo: (x: number, y: number) => {
          lastMove = { x, y };
        },
        lineTo: (x: number, y: number) => {
          drawnLines.push({ x1: lastMove.x, y1: lastMove.y, x2: x, y2: y });
        },
        setLineDash: () => {},
        roundRect: () => {},
        arc: () => {},
        stroke: () => {},
        fill: () => {},
        fillText: (text: string) => {
          fillTexts.push(text);
        },
        measureText: (t: string) => ({ width: t.length * 7 }),
        strokeStyle: '#000',
        fillStyle: '#000',
        lineWidth: 1,
        lineCap: 'round',
        lineJoin: 'round',
        shadowColor: 'transparent',
        shadowBlur: 0,
        globalAlpha: 1,
        font: 'sans-serif',
        textAlign: 'center',
        textBaseline: 'middle',
      };
      const canvas = {
        clientWidth: 640,
        clientHeight: 480,
        width: 640,
        height: 480,
        getContext: () => mockCtx,
      } as unknown as HTMLCanvasElement;

      drawLivePoseOverlayOnCanvas(canvas, [badWristPose], {
        targetJoint: 'right_shoulder',
        romDeg: null,
        targetRomDeg: 110,
        holdRatio: 0,
        trunkTiltDeg: 0,
        isMultiPerson: false,
        isImpostorOrEmergency: false,
        canvasWidth: 640,
        canvasHeight: 480,
      });

      const badPt = mapVideoPointToCoverCanvas(
        badWristPose[POSE_INDEX.RIGHT_WRIST].x,
        badWristPose[POSE_INDEX.RIGHT_WRIST].y,
        640,
        480,
        640,
        480,
        true,
      );
      const drewToGlitchedWrist = drawnLines.some(
        (seg) =>
          (Math.hypot(seg.x1 - badPt.x, seg.y1 - badPt.y) < 4 ||
            Math.hypot(seg.x2 - badPt.x, seg.y2 - badPt.y) < 4),
      );
      expect(drewToGlitchedWrist).toBe(false);
      expect(fillTexts).toContain(HAND_OUT_OF_FRAME_BADGE_TH);
    }

    // 4. 21-point hand skeleton hides when detached (> 0.40 * shoulderWidth) or edge-clipped, and renders only when tethered
    const validPose = createNeutralLandmarks();
    const detachedHand21 = Array.from({ length: 21 }, (_, idx) => ({
      x: 0.75 + (idx % 5) * 0.01,
      y: 0.30 - Math.floor(idx / 5) * 0.015,
      z: 0,
      visibility: 0.99,
    }));
    expect(
      validateTetheredHandLandmarks21({
        handLandmarks21: detachedHand21,
        poseLandmarks: validPose,
        wristSide: 'right',
        videoW: 640,
        videoH: 480,
        canvasW: 640,
        canvasH: 480,
      }).valid,
    ).toBe(false);

    const stretchedFingerHand21 = Array.from({ length: 21 }, (_, idx) => ({
      x: idx === 8 ? 0.65 : 0.39 + (idx % 5) * 0.008,
      y: idx === 8 ? 0.40 : 0.68 - Math.floor(idx / 5) * 0.012,
      z: 0,
      visibility: 0.99,
    }));
    expect(
      validateTetheredHandLandmarks21({
        handLandmarks21: stretchedFingerHand21,
        poseLandmarks: validPose,
        wristSide: 'right',
        videoW: 640,
        videoH: 480,
        canvasW: 640,
        canvasH: 480,
      }).valid,
    ).toBe(false);

    const tetheredHand21 = Array.from({ length: 21 }, (_, idx) => ({
      x: 0.39 + (idx % 5) * 0.006,
      y: 0.68 - Math.floor(idx / 5) * 0.01,
      z: 0,
      visibility: 0.99,
    }));
    expect(
      validateTetheredHandLandmarks21({
        handLandmarks21: tetheredHand21,
        poseLandmarks: validPose,
        wristSide: 'right',
        videoW: 640,
        videoH: 480,
        canvasW: 640,
        canvasH: 480,
      }).valid,
    ).toBe(true);
  });

  it('resolves unified external coaching banner with dynamic BOTH/LEFT/RIGHT messages and hold-lower prompt', () => {
    const bothEx = {
      exercise_id: 'sched-both-flex',
      catalog_exercise_id: 'ELDERLY_SH_FLEX',
      effective_code: 'ELDERLY_SH_FLEX_BOTH',
      prescribed_side: 'BOTH' as const,
      name_th: '[ผู้สูงอายุ] ยกแขนไปด้านหน้า (ฝึกเอื้อม/สวมเสื้อ) — ทั้งสองข้างพร้อมกัน (Both)',
      name_en: 'Elderly Care: Forward Shoulder Flexion (Both Arms)',
      target_joint: 'right_shoulder' as const,
      expected_plane: 'flexion' as const,
      target_rom_deg: 125,
      hold_sec: 3,
      target_reps: 10,
    };
    const bothWrongBanner = resolveUnifiedKioskCoachingBanner({
      exercise: bothEx,
      expectedPlane: 'flexion',
      kioskState: 'ACTIVE_REP',
      wrongLimbAlert: true,
      wrongPlaneAlert: false,
      trunkLeanAlert: false,
      shoulderHikeAlert: false,
      tooFastAlert: false,
      isMultiPerson: false,
      isImpostor: false,
      holdRemainingSec: 3,
      holdTargetSec: 3,
      currentRomDeg: 10,
      targetRomDeg: 125,
      validReps: 0,
      targetReps: 10,
    });
    expect(bothWrongBanner.titleTh).toBe('ท่านี้ต้องยกแขนทั้ง 2 ข้างพร้อมกัน (Both Arms)');
    expect(bothWrongBanner.subtitleTh).not.toContain('เฉพาะข้างขวา');

    const leftWrongBanner = resolveUnifiedKioskCoachingBanner({
      exercise: { ...bothEx, prescribed_side: 'LEFT', target_joint: 'left_shoulder', name_th: 'ยกแขนซ้าย' },
      expectedPlane: 'flexion',
      kioskState: 'ACTIVE_REP',
      wrongLimbAlert: true,
      wrongPlaneAlert: false,
      trunkLeanAlert: false,
      shoulderHikeAlert: false,
      tooFastAlert: false,
      isMultiPerson: false,
      isImpostor: false,
      holdRemainingSec: 3,
      holdTargetSec: 3,
      currentRomDeg: 10,
      targetRomDeg: 125,
      validReps: 0,
      targetReps: 10,
    });
    expect(leftWrongBanner.titleTh).toBe('ท่านี้ฝึกเฉพาะข้างซ้าย (Left Arm Only)');
    expect(leftWrongBanner.subtitleTh).toContain('ลดแขนขวาลง');

    const holdDoneWaitLower = resolveUnifiedKioskCoachingBanner({
      exercise: bothEx,
      expectedPlane: 'flexion',
      kioskState: 'HOLD_PHASE',
      wrongLimbAlert: false,
      wrongPlaneAlert: false,
      trunkLeanAlert: false,
      shoulderHikeAlert: false,
      tooFastAlert: false,
      isMultiPerson: false,
      isImpostor: false,
      holdRemainingSec: 0,
      holdTargetSec: 3,
      currentRomDeg: 128,
      targetRomDeg: 125,
      validReps: 1,
      targetReps: 10,
    });
    expect(holdDoneWaitLower.tone).toBe('sky');
    expect(holdDoneWaitLower.titleTh).toBe('ค้างครบเวลาแล้ว! ค่อยๆ เอาแขนลงข้างลำตัวเพื่อนับ +1 ครั้ง');
  });

  it('provides Pose Test Mode bypassing face login with all 15 exercises, dynamic LEFT/RIGHT/BOTH side switcher, and Portal launch buttons', () => {
    const all15 = buildAll15ClinicalExercisePrescriptions();
    expect(all15).toHaveLength(15);
    expect(all15.map((ex) => ex.catalog_exercise_id)).toEqual(CLINICAL_EXERCISES.map((ex) => ex.id));
    expect(all15.every((ex) => ex.target_reps === 10)).toBe(true);
    expect(POSE_TEST_PATIENT.hn).toBe('HN-TEST-POSE');

    // Dynamic side switching updates exercise_id, effective_code, prescribed_side, target_joint, and copy
    const firstEx = all15[0];
    const leftSwitched = applyExerciseSideOverride(firstEx, 'LEFT');
    expect(leftSwitched.prescribed_side).toBe('LEFT');
    expect(leftSwitched.target_joint).toBe('left_shoulder');
    expect(leftSwitched.exercise_id).toBe('ELDERLY_SH_FLEX_LEFT');
    expect(leftSwitched.name_th).toContain('ข้างซ้าย (L)');
    expect(resolveActiveExerciseSide(leftSwitched)).toBe('LEFT');

    const rightSwitched = applyExerciseSideOverride(leftSwitched, 'RIGHT');
    expect(rightSwitched.prescribed_side).toBe('RIGHT');
    expect(rightSwitched.target_joint).toBe('right_shoulder');
    expect(rightSwitched.exercise_id).toBe('ELDERLY_SH_FLEX_RIGHT');
    expect(resolveActiveExerciseSide(rightSwitched)).toBe('RIGHT');

    const bothSwitched = applyExerciseSideOverride(rightSwitched, 'BOTH');
    expect(bothSwitched.prescribed_side).toBe('BOTH');
    expect(bothSwitched.exercise_id).toBe('ELDERLY_SH_FLEX_BOTH');
    expect(bothSwitched.name_th).toContain('ทั้งสองข้าง');
    expect(resolveActiveExerciseSide(bothSwitched)).toBe('BOTH');

    const switchedLeftBanner = resolveUnifiedKioskCoachingBanner({
      exercise: leftSwitched,
      expectedPlane: resolveExpectedPlaneForExercise(leftSwitched),
      kioskState: 'ACTIVE_REP',
      wrongLimbAlert: true,
      wrongPlaneAlert: false,
      trunkLeanAlert: false,
      shoulderHikeAlert: false,
      tooFastAlert: false,
      isMultiPerson: false,
      isImpostor: false,
      holdRemainingSec: 3,
      holdTargetSec: 3,
      currentRomDeg: 10,
      targetRomDeg: 125,
      validReps: 0,
      targetReps: 10,
    });
    expect(switchedLeftBanner.titleTh).toContain('เฉพาะข้างซ้าย');

    // SmartRehabKioskUI renders Quick Exercise & Side Switcher Bar when isPoseTestMode=true (bypassing face login)
    const testUiHtml = renderToStaticMarkup(
      React.createElement(SmartRehabKioskUI, {
        isPoseTestMode: true,
        patient: POSE_TEST_PATIENT,
        ownerBiometrics: null,
        prescribedExercises: all15,
        initialExerciseCode: 'ELDERLY_WRIST_FINGER',
        isStaffAuthorized: true,
        onBackToAdminPortal: () => {},
      }),
    );
    expect(testUiHtml).toContain('h-[100dvh] max-h-[100dvh] w-full overflow-hidden');
    expect(testUiHtml).toContain('flex-1 min-h-0');
    expect(testUiHtml).toContain('pose-test-switcher-bar');
    expect(testUiHtml).toContain('HN-TEST-POSE');
    expect(testUiHtml).toContain('ผู้ทดลองระบบ (โหมดทดสอบท่ากายภาพ 15 ท่า)');
    expect(testUiHtml).toContain('Dr.Tech.Care • โหมดทดสอบท่าทาง');
    expect(testUiHtml).toContain('ออนไลน์ (ระบบกล้องพร้อม)');
    expect(testUiHtml).toContain('เลือกท่าที่จะทดลอง 1–15');
    expect(testUiHtml).toContain('1. ');
    expect(testUiHtml).toContain('15. ');
    expect(testUiHtml).toContain('ก่อนหน้า');
    expect(testUiHtml).toContain('ถัดไป');
    expect(testUiHtml).toContain('ซ้าย (L)');
    expect(testUiHtml).toContain('ขวา (R)');
    expect(testUiHtml).toContain('ทั้งสองข้าง (Both)');
    expect(testUiHtml).toContain('รีเซ็ต (0/10)');
    expect(testUiHtml).toContain('กลับหน้า Admin Portal');
    expect(testUiHtml).toContain('kiosk-unified-coaching-banner');
    expect(testUiHtml).toContain('จำนวนครั้งสำเร็จ');
    expect(testUiHtml).toContain('ค้างท่าเป้าหมาย');
    expect(testUiHtml).toContain('kiosk-hold-timer-display');
    expect(testUiHtml).not.toContain('มุมการเคลื่อนไหว ROM');
    expect(testUiHtml).not.toContain('kiosk-pip-coach-box');
    expect(testUiHtml).toContain('kiosk-coach-expand-btn');
    expect(testUiHtml).toContain('ขยายใหญ่');
    expect(testUiHtml).toContain('น้องหมอเทคสาธิต');
    expect(testUiHtml).toContain('mascot-coach-character');
    expect(testUiHtml).not.toContain('zone4-elderly-arm-callout');
    expect(testUiHtml).not.toContain('kiosk-step-card-1');
    expect(testUiHtml).not.toContain('kiosk-step-card-2');
    expect(testUiHtml).not.toContain('kiosk-step-card-3');
    expect(testUiHtml).not.toContain('กำลังทำขั้นนี้');
    expect(testUiHtml).toContain('animated-rehab-coach-model');
    expect(testUiHtml).not.toContain('ตารางตรวจสอบเช็คลิสต์');
    expect(testUiHtml).not.toContain('THAI AI VOICE COACH:');
    expect(testUiHtml).not.toContain('เสียงพากย์');
    expect(testUiHtml).not.toContain('kiosk-voice-mute-toggle');
    expect(testUiHtml).toContain('animate-status-halo');
    expect(testUiHtml).toContain('transition-[width,background-color]');
    const emojiPattern = /[\p{Extended_Pictographic}\u{FE0F}\u{2600}-\u{27BF}\u{23E9}-\u{23FA}]/u;
    expect(emojiPattern.test(testUiHtml)).toBe(false);

    // ClinicalStaffPortalShell renders all 3 quick-launch Pose Test buttons (sidebar, top header, Tab 4)
    const mockApi = new DrTechCaresApiClient();
    const portalHtml = renderToStaticMarkup(
      React.createElement(
        ClinicalI18nProvider,
        null,
        React.createElement(ClinicalStaffPortalShell, {
          apiClient: mockApi,
          currentUser: {
            id: 'user-super-1',
            username: 'admin',
            role: 'super_admin',
            fullName: 'ผอ.สมชาย ทดสอบ',
            phone: '0810000000',
            active: true,
            createdAt: new Date().toISOString(),
          },
          initialTab: 'exercises',
          onLogout: () => {},
          onReturnToKiosk: () => {},
          onOpenPoseTestMode: () => {},
        }),
      ),
    );
    expect(portalHtml).toContain('sidebar-pose-test-btn');
    expect(portalHtml).toContain('ทดลองท่าทางกายภาพ (15 ท่า)');
    expect(portalHtml).toContain('header-pose-test-btn');
    expect(portalHtml).toContain('ทดลองท่ากายภาพ');
    expect(portalHtml).toContain('tab4-pose-test-btn');
    expect(portalHtml).toContain('exercise-card-pose-test-ELDERLY_SH_FLEX');
    expect(portalHtml).toContain('ทดลองทำท่านี้ด้วยกล้องทันที');
    expect(portalHtml).toContain('animate-view-enter');
    expect(portalHtml).toContain('animate-status-halo');
    expect(emojiPattern.test(portalHtml)).toBe(false);

    const schedulePortalHtml = renderToStaticMarkup(
      React.createElement(
        ClinicalI18nProvider,
        null,
        React.createElement(ClinicalStaffPortalShell, {
          apiClient: mockApi,
          currentUser: {
            id: 'user-super-1',
            username: 'admin',
            role: 'super_admin',
            fullName: 'ผอ.สมชาย ทดสอบ',
            phone: '0810000000',
            active: true,
            createdAt: new Date().toISOString(),
          },
          initialTab: 'schedules',
          onLogout: () => {},
          onReturnToKiosk: () => {},
          onOpenPoseTestMode: () => {},
        }),
      ),
    );
    expect(schedulePortalHtml).toContain('animate-calendar-month');
    expect(schedulePortalHtml).toContain('calendar-day-tile');
    expect(schedulePortalHtml).toContain('animate-card-enter');
    expect(schedulePortalHtml).toContain('card-hover-lift');
    expect(emojiPattern.test(schedulePortalHtml)).toBe(false);
  });

  it('renders synchronized 60FPS AnimatedRehabCoachModel for all 15 clinical exercises and LEFT/RIGHT/BOTH across all 4 timeline phases', () => {
    const fPrepare = computeCoachTimelineFrame(0.5, 3);
    expect(fPrepare.phase).toBe('prepare');
    expect(fPrepare.activeStepNumber).toBe(1);
    expect(fPrepare.motionProgress).toBe(0);

    const fMove = computeCoachTimelineFrame(2.1, 3);
    expect(fMove.phase).toBe('move');
    expect(fMove.activeStepNumber).toBe(2);
    expect(fMove.motionProgress).toBeGreaterThan(0.2);
    expect(fMove.motionProgress).toBeLessThan(0.9);

    const fHold = computeCoachTimelineFrame(4.0, 3);
    expect(fHold.phase).toBe('hold');
    expect(fHold.activeStepNumber).toBe(3);
    expect(fHold.motionProgress).toBe(1);

    const fLower = computeCoachTimelineFrame(5.6, 3);
    expect(fLower.phase).toBe('lower');
    expect(fLower.activeStepNumber).toBe(3);
    expect(fLower.motionProgress).toBeLessThan(1);

    // Verify all 7 3D Doctor Otter coach assets exist on disk as non-empty PNGs
    for (const assetUrl of Object.values(OTTER_COACH_3D_ASSETS)) {
      const cleanRel = assetUrl.split('?')[0].replace(/^\/+/, '');
      const fullAssetPath = path.resolve(process.cwd(), 'public', cleanRel);
      expect(fs.existsSync(fullAssetPath), `Missing 3D coach asset ${cleanRel}`).toBe(true);
      expect(fs.statSync(fullAssetPath).size).toBeGreaterThan(1000);
    }

    const all15 = buildAll15ClinicalExercisePrescriptions();
    expect(all15).toHaveLength(15);

    for (const ex of all15) {
      for (const side of ['LEFT', 'RIGHT', 'BOTH'] as const) {
        const htmlHold = renderToStaticMarkup(
          React.createElement(AnimatedRehabCoachModel, {
            exercise: ex,
            targetSide: side,
            cycleElapsedSec: 4.0,
          }),
        );
        expect(htmlHold).toContain('animated-rehab-coach-model');
        expect(htmlHold).toContain('data-coach-phase="hold"');
        expect(htmlHold).toContain('data-render-style="3d"');
        expect(htmlHold).toContain('/mascot/coach3d/');
        expect(htmlHold).not.toContain('#9C6644');
        expect(htmlHold).toContain('#10b981');
        expect(htmlHold).toContain(
          side === 'LEFT' ? 'ซ้าย (L)' : side === 'RIGHT' ? 'ขวา (R)' : 'ทั้ง 2 ข้าง',
        );
      }
      const htmlLower = renderToStaticMarkup(
        React.createElement(AnimatedRehabCoachModel, {
          exercise: ex,
          targetSide: 'RIGHT',
          cycleElapsedSec: 5.5,
        }),
      );
      expect(htmlLower).toContain('+1 ครั้ง!');
      const emojiPattern = /[\p{Extended_Pictographic}\u{FE0F}\u{2600}-\u{27BF}\u{23E9}-\u{23FA}]/u;
      expect(emojiPattern.test(htmlLower)).toBe(false);
    }
  });

  it('keeps all non-test source files free of Unicode emojis and sanitizes speech text before TTS', () => {
    expect(sanitizeSpeechText('🎉 ได้ +1 แต้มแล้ว! ⏳ กรุณาค้างท่า ✅')).toBe(
      'ได้ +1 แต้มแล้ว! กรุณาค้างท่า',
    );
    expect(sanitizeSpeechText('  ⚠️ Hold 3s ▶️ and relax 🔊  ')).toBe('Hold 3s and relax');
    expect(sanitizeSpeechText('')).toBe('');
    expect(sanitizeSpeechText('   ')).toBe('');

    const emojiPattern = /[\p{Extended_Pictographic}\u{FE0F}\u{2600}-\u{27BF}\u{23E9}-\u{23FA}]/u;
    const repoRoot = path.resolve(process.cwd());
    const violations: string[] = [];

    const scanDir = (dirPath: string) => {
      for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === 'dist') continue;
        const fullPath = path.join(dirPath, entry.name);
        if (entry.isDirectory()) {
          scanDir(fullPath);
          continue;
        }
        if (!/\.(ts|tsx|html|css)$/i.test(entry.name)) continue;
        if (/__tests__|\.test\./i.test(fullPath)) continue;
        const content = fs.readFileSync(fullPath, 'utf8');
        if (emojiPattern.test(content)) {
          violations.push(path.relative(repoRoot, fullPath));
        }
      }
    };

    for (const rootSubdir of ['src', 'packages', 'apps']) {
      const target = path.join(repoRoot, rootSubdir);
      if (fs.existsSync(target)) scanDir(target);
    }
    const indexHtml = path.join(repoRoot, 'index.html');
    if (fs.existsSync(indexHtml) && emojiPattern.test(fs.readFileSync(indexHtml, 'utf8'))) {
      violations.push('index.html');
    }

    expect(violations).toEqual([]);
  });

  it('defines GPU clinical motion keyframes, tactile button states, and reduced-motion safeguards in index.css', () => {
    const cssPath = path.resolve(process.cwd(), 'src', 'index.css');
    const css = fs.readFileSync(cssPath, 'utf8');
    for (const token of [
      '@keyframes popupSpringIn',
      '@keyframes cardPopIn',
      '@keyframes calendarMonthEnter',
      '@keyframes floatGentle',
      '@keyframes backdropFadeIn',
      '@keyframes repScorePop',
      '@keyframes viewSlideFadeIn',
      '@keyframes toastSlideDown',
      '@keyframes gentleShake',
      '@keyframes statusHaloPulse',
      '.animate-popup-spring',
      '.animate-card-enter',
      '.animate-calendar-month',
      '.animate-float-gentle',
      '.animate-backdrop-fade',
      '.animate-rep-pop',
      '.animate-view-enter',
      '.animate-toast-in',
      '.animate-gentle-shake',
      '.animate-status-halo',
      '.card-hover-lift',
      '.calendar-day-tile',
      '.btn-tactile',
      '@media (prefers-reduced-motion: reduce)',
    ]) {
      expect(css).toContain(token);
    }
  });

  it('enforces 1.5-second hold across all 15 exercises and counts 10 continuous seated/fatigued reps without permanent red-line lockout', () => {
    // 1. All 15 master exercises enforce exact 1.5-second hold
    for (const ex of CLINICAL_EXERCISES) {
      expect(ex.detection.holdSec, `${ex.code} holdSec must be 1.5s`).toBe(1.5);
    }

    // Legacy schedules with holdSec: 3 or 2 are normalized to 1.5s on Kiosk prescriptions
    const mappedLegacyHold = mapTodayExercisesToPrescriptions([
      {
        id: 'legacy-hold-3',
        exerciseId: 'ELDERLY_ELB_FLEX_EXT',
        exerciseCode: 'ELDERLY_ELB_FLEX_EXT',
        side: 'RIGHT',
        nameTh: 'งอ-เหยียดข้อศอก',
        nameEn: 'Elbow Flexion',
        targetJoint: 'elbow',
        activityType: 'physio_exercise',
        holdSec: 3,
        sets: 2,
        reps: 10,
        status: 'ACTIVE',
      },
    ]);
    expect(mappedLegacyHold[0].hold_sec).toBe(1.5);

    // 2. High overhead abduction (~140 deg where hands converge inward) MUST NOT false-flag wrongPlaneRaised red!
    const highOverheadAbduction = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_SHOULDER]: { x: 0.40, y: 0.36, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.33, y: 0.21, z: -0.02, visibility: 0.99 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.35, y: 0.08, z: -0.02, visibility: 0.99 },
    });
    const highAbdRes = solveElderlyClinicalJointBiomechanics({
      landmarks: highOverheadAbduction,
      targetJoint: 'right_shoulder',
      exerciseSide: 'RIGHT',
      expectedPlane: 'abduction',
      targetRomDeg: 115,
      jointMode: 'default',
    });
    expect(highAbdRes.wrongPlaneRaised).toBe(false);
    expect(highAbdRes.romDeg).not.toBeNull();
    expect(highAbdRes.romDeg!).toBeGreaterThan(115);

    // 3. Seated opposite hand resting down on lap/desk MUST NOT falsely trigger wrongSideRaised red!
    const seatedRestingOppArm = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_SHOULDER]: { x: 0.40, y: 0.34, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.40, y: 0.22, z: -0.22, visibility: 0.99 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.40, y: 0.14, z: -0.40, visibility: 0.99 },
      [POSE_INDEX.LEFT_SHOULDER]: { x: 0.60, y: 0.34, z: 0, visibility: 0.99 },
      [POSE_INDEX.LEFT_ELBOW]: { x: 0.61, y: 0.54, z: -0.08, visibility: 0.99 },
      [POSE_INDEX.LEFT_WRIST]: { x: 0.60, y: 0.62, z: -0.18, visibility: 0.99 },
    });
    const seatedRightRes = solveElderlyClinicalJointBiomechanics({
      landmarks: seatedRestingOppArm,
      targetJoint: 'right_shoulder',
      exerciseSide: 'RIGHT',
      expectedPlane: 'flexion',
      targetRomDeg: 115,
      jointMode: 'default',
    });
    expect(seatedRightRes.wrongSideRaised).toBe(false);

    // 4. Seated wrist lowered near bottom camera edge (dim visibility 0.32, previously rejected by 0.45 gate) unlocks Wait-Lower!
    const seatedLoweredWristDimEdge = createNeutralLandmarks({
      [POSE_INDEX.RIGHT_SHOULDER]: { x: 0.40, y: 0.38, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.38, y: 0.64, z: 0, visibility: 0.92 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.39, y: 0.90, z: 0, visibility: 0.32 },
    });
    expect(
      evaluateActiveWristsLowered({
        landmarks: seatedLoweredWristDimEdge,
        exerciseSide: 'RIGHT',
        targetJoint: 'right_shoulder',
      }),
    ).toBe(true);

    // 5. Continuous 10-rep endurance test (3.0s hold per rep) with seated resting angle 40 deg + post-rep5 fatigue:
    //    MUST count all 10 reps cleanly without stalling after rep 5!
    let repState: ElderlyHoldRepState = {
      phase: 'PHASE_1_HOLDING',
      holdElapsedSec: 0,
      completedReps: 0,
      cooldownStartedAtMs: 0,
      repCelebrateUntilMs: 0,
      loweredFrameStreak: 0,
    };
    let planeLock = createRepPlaneTrajectoryLockState();
    let nowMs = 1000;

    for (let rep = 1; rep <= 10; rep += 1) {
      // Simulate brief 2-frame fatigue wobble on rep 6 -> taint triggers, then clears cleanly on 40 deg seated lower!
      if (rep === 6) {
        planeLock = stepRepPlaneTrajectoryLock(planeLock, {
          expectedPlane: 'flexion',
          rawRomDeg: 62,
          frameWrongPlane: true,
        }).nextState;
        const taintedRes = stepRepPlaneTrajectoryLock(planeLock, {
          expectedPlane: 'flexion',
          rawRomDeg: 70,
          frameWrongPlane: true,
        });
        expect(taintedRes.tainted).toBe(true);
        planeLock = taintedRes.nextState;

        // Seated rest at 40 deg for 3 frames MUST clear taint cleanly (previously stuck forever at >32 deg!)
        for (let f = 0; f < 3; f += 1) {
          const cleared = stepRepPlaneTrajectoryLock(planeLock, {
            expectedPlane: 'flexion',
            rawRomDeg: 40,
            frameWrongPlane: false,
            armWristLowered: true,
          });
          planeLock = cleared.nextState;
        }
        expect(planeLock.tainted).toBe(false);
      }

      // Hold at target ROM for full 3.0 seconds (30 ticks x 0.1s)
      let scoredThisRep = false;
      for (let t = 0; t < 35; t += 1) {
        nowMs += 100;
        const step = stepElderlyHoldAndRepStateMachine({
          state: repState,
          activeRomDeg: 112,
          rightArmRomDeg: 112,
          exerciseSide: 'RIGHT',
          targetRomDeg: 115,
          targetHoldSec: 3.0,
          targetReps: 10,
          dtSec: 0.1,
          nowMs,
          armWristLowered: false,
          sideViolation: 'NONE',
          wrongSideBannerTh: null,
          wrongPlaneRaised: planeLock.tainted,
          wrongPlaneBannerTh: null,
          isCompensatedNow: false,
          postureBannerTh: null,
        });
        repState = step.nextState;
        if (step.justCompletedRep) {
          scoredThisRep = true;
          break;
        }
      }
      expect(scoredThisRep, `Rep ${rep}/10 must complete cleanly at 3.0s`).toBe(true);
      expect(repState.completedReps).toBe(rep);

      if (rep < 10) {
        // Lower to seated resting angle (40 deg) for 3 frames -> MUST unlock for next rep!
        let unlocked = false;
        for (let f = 0; f < 5; f += 1) {
          nowMs += 33;
          const lowerStep = stepElderlyHoldAndRepStateMachine({
            state: repState,
            activeRomDeg: 40,
            rightArmRomDeg: 40,
            exerciseSide: 'RIGHT',
            targetRomDeg: 115,
            targetHoldSec: 3.0,
            targetReps: 10,
            dtSec: 0.033,
            nowMs,
            armWristLowered: false,
            sideViolation: 'NONE',
            wrongSideBannerTh: null,
            wrongPlaneRaised: false,
            wrongPlaneBannerTh: null,
            isCompensatedNow: false,
            postureBannerTh: null,
          });
          repState = lowerStep.nextState;
          if (lowerStep.unlockedToReady) {
            unlocked = true;
            break;
          }
        }
        expect(unlocked, `Wait-Lower must unlock after rep ${rep} at 40 deg seated rest`).toBe(true);
      }
    }
    expect(repState.completedReps).toBe(10);
  });

  it('executes all 15 canonical exercises end-to-end with realistic human kinematics (3s hold, +1 rep, clean reset) and tolerates natural scapular planes', () => {
    expect(MIN_REHAB_COUNT_ROM_DEG).toBe(90);
    expect(resolveRehabCountMinRomDeg(180)).toBe(90);
    expect(resolveRehabCountMinRomDeg(115)).toBe(90);
    expect(resolveRehabCountMinRomDeg(35)).toBe(23.8);
    expect(resolveRehabCountMinRomDeg(50)).toBe(34);
    expect(resolveRehabCountMinRomDeg(60)).toBe(40.8);
    expect(resolveRehabCountMinRomDeg(70)).toBe(47.6);
    expect(resolveRehabCountMinRomDeg(80, { isRotation: true })).toBe(44);
    expect(resolveRehabCountMinRomDeg(65, { isRotation: true })).toBe(35.8);
    expect(resolveRehabCountMinRomDeg(45, { isRotation: true })).toBe(24.8);

    const makeRealPose = (
      overrides: Partial<Record<number, NormalizedLandmark>> = {},
    ): NormalizedLandmark[] => {
      const base = createNeutralLandmarks({
        [POSE_INDEX.NOSE]: { x: 0.50, y: 0.21, z: -0.04, visibility: 0.99 },
        [POSE_INDEX.LEFT_EYE]: { x: 0.53, y: 0.19, z: -0.03, visibility: 0.99 },
        [POSE_INDEX.RIGHT_EYE]: { x: 0.47, y: 0.19, z: -0.03, visibility: 0.99 },
        [POSE_INDEX.LEFT_EAR]: { x: 0.56, y: 0.21, z: 0.0, visibility: 0.99 },
        [POSE_INDEX.RIGHT_EAR]: { x: 0.44, y: 0.21, z: 0.0, visibility: 0.99 },
        [POSE_INDEX.LEFT_INDEX]: { x: 0.61, y: 0.72, z: 0, visibility: 0.95 },
        [POSE_INDEX.LEFT_PINKY]: { x: 0.63, y: 0.71, z: 0, visibility: 0.95 },
        [POSE_INDEX.LEFT_THUMB]: { x: 0.59, y: 0.70, z: 0, visibility: 0.95 },
        [POSE_INDEX.RIGHT_INDEX]: { x: 0.39, y: 0.72, z: 0, visibility: 0.95 },
        [POSE_INDEX.RIGHT_PINKY]: { x: 0.37, y: 0.71, z: 0, visibility: 0.95 },
        [POSE_INDEX.RIGHT_THUMB]: { x: 0.41, y: 0.70, z: 0, visibility: 0.95 },
        ...overrides,
      });
      return base;
    };

    const makeRightHand21 = (opts: {
      mode: 'open_extended' | 'fist' | 'pinch_touch' | 'pinch_open' | 'supinated' | 'pronated';
    }): NormalizedLandmark[] => {
      const w = { x: 0.38, y: 0.46, z: -0.10, visibility: 1 };
      const pts: NormalizedLandmark[] = Array.from({ length: 21 }, () => ({ ...w }));
      const set = (idx: number, dx: number, dy: number, dz = 0) => {
        pts[idx] = { x: w.x + dx, y: w.y + dy, z: w.z + dz, visibility: 1 };
      };
      if (opts.mode === 'supinated' || opts.mode === 'pronated') {
        const flip = opts.mode === 'supinated' ? 1 : -1;
        // Palm oriented facing up/camera (supinated) vs down/away (pronated)
        set(HAND21_INDEX.MIDDLE_MCP, 0, -0.06, -0.02);
        set(HAND21_INDEX.INDEX_MCP, 0.025 * flip, -0.055, -0.01);
        set(HAND21_INDEX.PINKY_MCP, -0.025 * flip, -0.055, -0.01);
        set(HAND21_INDEX.THUMB_CMC, 0.02 * flip, -0.015, 0);
        set(HAND21_INDEX.THUMB_MCP, 0.032 * flip, -0.03, 0);
        set(HAND21_INDEX.THUMB_IP, 0.042 * flip, -0.045, 0);
        set(HAND21_INDEX.THUMB_TIP, 0.05 * flip, -0.06, 0);
        for (const [m, p, d, t, ox] of [
          [5, 6, 7, 8, 0.025 * flip],
          [9, 10, 11, 12, 0],
          [13, 14, 15, 16, -0.014 * flip],
          [17, 18, 19, 20, -0.025 * flip],
        ]) {
          set(m, ox, -0.055, -0.01);
          set(p, ox, -0.08, -0.015);
          set(d, ox, -0.10, -0.02);
          set(t, ox, -0.118, -0.025);
        }
        return pts;
      }

      // Common upright palm layout (palmWidth ~ 0.05, palmLength ~ 0.06)
      set(HAND21_INDEX.INDEX_MCP, 0.025, -0.058, 0);
      set(HAND21_INDEX.MIDDLE_MCP, 0.0, -0.062, 0);
      set(HAND21_INDEX.RING_MCP, -0.014, -0.058, 0);
      set(HAND21_INDEX.PINKY_MCP, -0.025, -0.052, 0);

      if (opts.mode === 'open_extended' || opts.mode === 'pinch_open') {
        set(HAND21_INDEX.THUMB_CMC, 0.022, -0.015, 0);
        set(HAND21_INDEX.THUMB_MCP, 0.042, -0.035, 0);
        set(HAND21_INDEX.THUMB_IP, 0.058, -0.055, 0);
        set(HAND21_INDEX.THUMB_TIP, 0.072, -0.075, 0);
        for (const [m, p, d, t, ox, topY] of [
          [5, 6, 7, 8, 0.025, -0.122],
          [9, 10, 11, 12, 0.0, -0.130],
          [13, 14, 15, 16, -0.014, -0.122],
          [17, 18, 19, 20, -0.025, -0.108],
        ]) {
          set(m, ox, -0.058, 0);
          set(p, ox * 1.05, -0.082, 0);
          set(d, ox * 1.08, -0.104, 0);
          set(t, ox * 1.12, topY, 0);
        }
        return pts;
      }

      if (opts.mode === 'fist') {
        set(HAND21_INDEX.THUMB_CMC, 0.018, -0.015, 0);
        set(HAND21_INDEX.THUMB_MCP, 0.024, -0.032, 0);
        set(HAND21_INDEX.THUMB_IP, 0.012, -0.042, -0.01);
        set(HAND21_INDEX.THUMB_TIP, 0.0, -0.044, -0.015);
        for (const [m, p, d, t, ox] of [
          [5, 6, 7, 8, 0.025],
          [9, 10, 11, 12, 0.0],
          [13, 14, 15, 16, -0.014],
          [17, 18, 19, 20, -0.025],
        ]) {
          set(m, ox, -0.058, 0);
          set(p, ox, -0.070, -0.02);
          set(d, ox, -0.052, -0.035);
          set(t, ox, -0.034, -0.02);
        }
        return pts;
      }

      // pinch_touch: realistic 2m webcam thumb-to-index pinch (minPinchRatio ~ 0.36)
      set(HAND21_INDEX.THUMB_CMC, 0.020, -0.015, 0);
      set(HAND21_INDEX.THUMB_MCP, 0.032, -0.036, -0.01);
      set(HAND21_INDEX.THUMB_IP, 0.030, -0.060, -0.02);
      set(HAND21_INDEX.THUMB_TIP, 0.026, -0.084, -0.02);
      set(HAND21_INDEX.INDEX_PIP, 0.024, -0.076, -0.01);
      set(HAND21_INDEX.INDEX_DIP, 0.022, -0.086, -0.015);
      set(HAND21_INDEX.INDEX_TIP, 0.020, -0.095, -0.02);
      for (const [m, p, d, t, ox] of [
        [9, 10, 11, 12, 0.0],
        [13, 14, 15, 16, -0.014],
        [17, 18, 19, 20, -0.025],
      ]) {
        set(m, ox, -0.058, 0);
        set(p, ox, -0.082, 0);
        set(d, ox, -0.104, 0);
        set(t, ox, -0.120, 0);
      }
      return pts;
    };

    const all15 = buildAll15ClinicalExercisePrescriptions();
    expect(all15).toHaveLength(15);

    const restPose = makeRealPose();
    const calibrator = new AutoBoneBaselineCalibrator();
    let baseline = calibrator.update(restPose);
    for (let i = 0; i < 6; i += 1) {
      baseline = calibrator.update(restPose);
    }

    interface ExerciseKinematicsScenario {
      prepFrames?: Array<{
        pose: NormalizedLandmark[];
        handRight?: NormalizedLandmark[];
      }>;
      holdPose: NormalizedLandmark[];
      holdHandRight?: NormalizedLandmark[];
      returnPose: NormalizedLandmark[];
      returnHandRight?: NormalizedLandmark[];
    }

    const scenarios: Record<string, ExerciseKinematicsScenario> = {
      ELDERLY_SH_FLEX: {
        // Realistic seated 105-deg forward raise with slight natural scapular outward angle
        holdPose: makeRealPose({
          [POSE_INDEX.RIGHT_ELBOW]: { x: 0.39, y: 0.31, z: -0.14, visibility: 0.99 },
          [POSE_INDEX.RIGHT_WRIST]: { x: 0.38, y: 0.25, z: -0.26, visibility: 0.99 },
        }),
        returnPose: restPose,
      },
      ELDERLY_SH_ABD: {
        // Realistic 100-deg side abduction
        holdPose: makeRealPose({
          [POSE_INDEX.RIGHT_ELBOW]: { x: 0.24, y: 0.33, z: -0.03, visibility: 0.99 },
          [POSE_INDEX.RIGHT_WRIST]: { x: 0.10, y: 0.30, z: -0.05, visibility: 0.99 },
        }),
        returnPose: restPose,
      },
      ELDERLY_CROSS_BODY: {
        // Right wrist reaches across chest toward left shoulder
        holdPose: makeRealPose({
          [POSE_INDEX.RIGHT_ELBOW]: { x: 0.48, y: 0.44, z: -0.10, visibility: 0.99 },
          [POSE_INDEX.RIGHT_WRIST]: { x: 0.56, y: 0.37, z: -0.12, visibility: 0.99 },
        }),
        returnPose: restPose,
      },
      ELDERLY_SH_ROT: {
        // Start with 90-deg elbow tucked pointing forward, then sweep outward ~48 deg, then return neutral
        prepFrames: [
          {
            pose: makeRealPose({
              [POSE_INDEX.RIGHT_ELBOW]: { x: 0.41, y: 0.50, z: -0.02, visibility: 0.99 },
              [POSE_INDEX.RIGHT_WRIST]: { x: 0.40, y: 0.50, z: -0.16, visibility: 0.99 },
            }),
          },
          {
            pose: makeRealPose({
              [POSE_INDEX.RIGHT_ELBOW]: { x: 0.41, y: 0.50, z: -0.02, visibility: 0.99 },
              [POSE_INDEX.RIGHT_WRIST]: { x: 0.33, y: 0.50, z: -0.13, visibility: 0.99 },
            }),
          },
        ],
        holdPose: makeRealPose({
          [POSE_INDEX.RIGHT_ELBOW]: { x: 0.41, y: 0.50, z: -0.02, visibility: 0.99 },
          [POSE_INDEX.RIGHT_WRIST]: { x: 0.26, y: 0.50, z: -0.09, visibility: 0.99 },
        }),
        returnPose: makeRealPose({
          [POSE_INDEX.RIGHT_ELBOW]: { x: 0.41, y: 0.50, z: -0.02, visibility: 0.99 },
          [POSE_INDEX.RIGHT_WRIST]: { x: 0.40, y: 0.50, z: -0.16, visibility: 0.99 },
        }),
      },
      ELDERLY_SCAP_PROTRACT: {
        // Straight chest-height forward push (~90 deg shoulder + forward reach)
        holdPose: makeRealPose({
          [POSE_INDEX.RIGHT_ELBOW]: { x: 0.41, y: 0.35, z: -0.14, visibility: 0.99 },
          [POSE_INDEX.RIGHT_WRIST]: { x: 0.40, y: 0.35, z: -0.28, visibility: 0.99 },
        }),
        returnPose: restPose,
      },
      ELDERLY_ELB_FLEX_EXT: {
        // Realistic human anatomical elbow curl (~125 deg flexion, NOT impossible 147.6 deg!)
        holdPose: makeRealPose({
          [POSE_INDEX.RIGHT_ELBOW]: { x: 0.41, y: 0.52, z: -0.02, visibility: 0.99 },
          [POSE_INDEX.RIGHT_WRIST]: { x: 0.37, y: 0.38, z: -0.09, visibility: 0.99 },
        }),
        returnPose: restPose,
      },
      ELDERLY_HAND_TO_HEAD: {
        // Right hand lifted near crown/forehead without dropping neck
        holdPose: makeRealPose({
          [POSE_INDEX.RIGHT_ELBOW]: { x: 0.33, y: 0.31, z: -0.06, visibility: 0.99 },
          [POSE_INDEX.RIGHT_WRIST]: { x: 0.46, y: 0.18, z: -0.06, visibility: 0.99 },
        }),
        returnPose: restPose,
      },
      ELDERLY_FOREARM_TURN: {
        // Start pronated, flip smoothly to supinated (~100 deg sweep), hold 3s, then flip back pronated
        prepFrames: [
          {
            pose: makeRealPose({
              [POSE_INDEX.RIGHT_ELBOW]: { x: 0.40, y: 0.50, z: -0.04, visibility: 0.99 },
              [POSE_INDEX.RIGHT_WRIST]: { x: 0.38, y: 0.46, z: -0.10, visibility: 0.99 },
            }),
            handRight: makeRightHand21({ mode: 'pronated' }),
          },
        ],
        holdPose: makeRealPose({
          [POSE_INDEX.RIGHT_ELBOW]: { x: 0.40, y: 0.50, z: -0.04, visibility: 0.99 },
          [POSE_INDEX.RIGHT_WRIST]: { x: 0.38, y: 0.46, z: -0.10, visibility: 0.99 },
        }),
        holdHandRight: makeRightHand21({ mode: 'supinated' }),
        returnPose: makeRealPose({
          [POSE_INDEX.RIGHT_ELBOW]: { x: 0.40, y: 0.50, z: -0.04, visibility: 0.99 },
          [POSE_INDEX.RIGHT_WRIST]: { x: 0.38, y: 0.46, z: -0.10, visibility: 0.99 },
        }),
        returnHandRight: makeRightHand21({ mode: 'pronated' }),
      },
      ELDERLY_WRIST_FINGER: {
        holdPose: makeRealPose({
          [POSE_INDEX.RIGHT_ELBOW]: { x: 0.40, y: 0.50, z: -0.04, visibility: 0.99 },
          [POSE_INDEX.RIGHT_WRIST]: { x: 0.38, y: 0.46, z: -0.10, visibility: 0.99 },
        }),
        holdHandRight: makeRightHand21({ mode: 'open_extended' }),
        returnPose: makeRealPose({
          [POSE_INDEX.RIGHT_ELBOW]: { x: 0.40, y: 0.50, z: -0.04, visibility: 0.99 },
          [POSE_INDEX.RIGHT_WRIST]: { x: 0.38, y: 0.46, z: -0.10, visibility: 0.99 },
        }),
        returnHandRight: makeRightHand21({ mode: 'fist' }),
      },
      ELDERLY_THUMB_PINCH: {
        holdPose: makeRealPose({
          [POSE_INDEX.RIGHT_ELBOW]: { x: 0.40, y: 0.50, z: -0.04, visibility: 0.99 },
          [POSE_INDEX.RIGHT_WRIST]: { x: 0.38, y: 0.46, z: -0.10, visibility: 0.99 },
        }),
        holdHandRight: makeRightHand21({ mode: 'pinch_touch' }),
        returnPose: makeRealPose({
          [POSE_INDEX.RIGHT_ELBOW]: { x: 0.40, y: 0.50, z: -0.04, visibility: 0.99 },
          [POSE_INDEX.RIGHT_WRIST]: { x: 0.38, y: 0.46, z: -0.10, visibility: 0.99 },
        }),
        returnHandRight: makeRightHand21({ mode: 'pinch_open' }),
      },
      ELDERLY_CLASPED_ARM_RAISE: {
        holdPose: makeRealPose({
          [POSE_INDEX.LEFT_ELBOW]: { x: 0.55, y: 0.24, z: -0.10, visibility: 0.99 },
          [POSE_INDEX.LEFT_WRIST]: { x: 0.51, y: 0.14, z: -0.12, visibility: 0.99 },
          [POSE_INDEX.RIGHT_ELBOW]: { x: 0.45, y: 0.24, z: -0.10, visibility: 0.99 },
          [POSE_INDEX.RIGHT_WRIST]: { x: 0.49, y: 0.14, z: -0.12, visibility: 0.99 },
        }),
        returnPose: restPose,
      },
      ELDERLY_CLASPED_FORWARD_PUSH: {
        // Straight bilateral chest push, then pull clasped elbows back to chest (~82 deg) to unlock rep #2
        holdPose: makeRealPose({
          [POSE_INDEX.LEFT_ELBOW]: { x: 0.55, y: 0.37, z: -0.14, visibility: 0.99 },
          [POSE_INDEX.LEFT_WRIST]: { x: 0.51, y: 0.36, z: -0.28, visibility: 0.99 },
          [POSE_INDEX.RIGHT_ELBOW]: { x: 0.45, y: 0.37, z: -0.14, visibility: 0.99 },
          [POSE_INDEX.RIGHT_WRIST]: { x: 0.49, y: 0.36, z: -0.28, visibility: 0.99 },
        }),
        returnPose: makeRealPose({
          [POSE_INDEX.LEFT_ELBOW]: { x: 0.61, y: 0.47, z: -0.05, visibility: 0.99 },
          [POSE_INDEX.LEFT_WRIST]: { x: 0.52, y: 0.41, z: -0.09, visibility: 0.99 },
          [POSE_INDEX.RIGHT_ELBOW]: { x: 0.39, y: 0.47, z: -0.05, visibility: 0.99 },
          [POSE_INDEX.RIGHT_WRIST]: { x: 0.48, y: 0.41, z: -0.09, visibility: 0.99 },
        }),
      },
      MOPH_NECK_TILT: {
        // Realistic ~28 deg lateral neck tilt
        holdPose: makeRealPose({
          [POSE_INDEX.NOSE]: { x: 0.54, y: 0.22, z: -0.04, visibility: 0.99 },
          [POSE_INDEX.LEFT_EYE]: { x: 0.56, y: 0.215, z: -0.03, visibility: 0.99 },
          [POSE_INDEX.RIGHT_EYE]: { x: 0.507, y: 0.187, z: -0.03, visibility: 0.99 },
          [POSE_INDEX.LEFT_EAR]: { x: 0.59, y: 0.24, z: 0, visibility: 0.99 },
          [POSE_INDEX.RIGHT_EAR]: { x: 0.484, y: 0.184, z: 0, visibility: 0.99 },
        }),
        returnPose: restPose,
      },
      MOPH_NECK_TURN: {
        // Realistic ~45 deg head turn where far ear is occluded behind cheek (vis = 0.10)
        holdPose: makeRealPose({
          [POSE_INDEX.NOSE]: { x: 0.545, y: 0.21, z: -0.04, visibility: 0.99 },
          [POSE_INDEX.LEFT_EYE]: { x: 0.555, y: 0.19, z: -0.01, visibility: 0.99 },
          [POSE_INDEX.RIGHT_EYE]: { x: 0.505, y: 0.19, z: -0.04, visibility: 0.99 },
          [POSE_INDEX.LEFT_EAR]: { x: 0.56, y: 0.21, z: 0.04, visibility: 0.10 },
          [POSE_INDEX.RIGHT_EAR]: { x: 0.46, y: 0.21, z: -0.04, visibility: 0.95 },
        }),
        returnPose: restPose,
      },
      MOPH_SHOULDER_SHRUG_ROLL: {
        // Realistic 14% vertical shoulder lift (0.35 -> 0.326) + subtle backward circular roll
        prepFrames: [
          { pose: restPose },
          {
            pose: makeRealPose({
              [POSE_INDEX.LEFT_SHOULDER]: { x: 0.576, y: 0.334, z: -0.02, visibility: 0.99 },
              [POSE_INDEX.RIGHT_SHOULDER]: { x: 0.424, y: 0.334, z: -0.02, visibility: 0.99 },
            }),
          },
        ],
        holdPose: makeRealPose({
          [POSE_INDEX.LEFT_SHOULDER]: { x: 0.584, y: 0.326, z: 0.022, visibility: 0.99 },
          [POSE_INDEX.RIGHT_SHOULDER]: { x: 0.416, y: 0.326, z: 0.022, visibility: 0.99 },
        }),
        returnPose: restPose,
      },
    };

    for (const ex of all15) {
      const code = ex.catalog_exercise_id ?? ex.exercise_id;
      const sc = scenarios[code];
      expect(sc, `Scenario missing for ${code}`).toBeDefined();

      const expectedPlane = resolveExpectedPlaneForExercise(ex);
      const exSide = resolveActiveExerciseSide(ex, undefined, ex.target_joint, expectedPlane);
      const rotTracker = new ClinicalRotationCycleTracker();
      let repState: ElderlyHoldRepState = {
        phase: 'PHASE_1_HOLDING',
        holdElapsedSec: 0,
        completedReps: 0,
        cooldownStartedAtMs: 0,
        repCelebrateUntilMs: 0,
        loweredFrameStreak: 0,
      };
      let nowMs = 1000;

      const runFrame = (
        pose: NormalizedLandmark[],
        handRight: NormalizedLandmark[] | undefined,
        dtSec: number,
      ) => {
        nowMs += Math.round(dtSec * 1000);
        const measured = measureLiveJointAngleAndTilt(
          pose,
          ex.target_joint,
          expectedPlane,
          undefined,
          ex,
          {
            handLandmarksBySide: handRight ? { right: handRight } : undefined,
            baseline,
            targetRomDeg: ex.target_rom_deg,
          },
        );
        const rotEval = measured.rotationTelemetry
          ? rotTracker.update({
              mode: measured.rotationTelemetry.mode,
              signedAngleDeg: measured.rotationTelemetry.signedAngleDeg,
              secondaryRollSignal: measured.rotationTelemetry.secondaryRollSignal,
              postureReady: measured.rotationTelemetry.postureReady,
              targetRomDeg: ex.target_rom_deg,
              nowMs,
            })
          : null;
        const activeRom = rotEval ? rotEval.effectiveRotationRomDeg : measured.romDeg;
        const step = stepElderlyHoldAndRepStateMachine({
          state: repState,
          activeRomDeg: activeRom,
          leftArmRomDeg: measured.leftArmRom,
          rightArmRomDeg: measured.rightArmRom,
          exerciseCode: ex.exercise_id,
          exerciseSide: exSide,
          targetRomDeg: ex.target_rom_deg,
          targetHoldSec: ex.hold_sec,
          targetReps: ex.target_reps,
          dtSec,
          nowMs,
          armWristLowered: false,
          sideViolation: measured.sideViolation ?? 'NONE',
          wrongSideBannerTh: measured.wrongSideBannerTh,
          wrongPlaneRaised: measured.wrongPlaneRaised,
          wrongPlaneBannerTh: measured.wrongPlaneBannerTh,
          isCompensatedNow: false,
          postureBannerTh: null,
          rotationGate: rotEval
            ? {
                required: true,
                rotationVerified: rotEval.rotationVerified,
                returnedToStart: rotEval.returnedToStart,
                guidanceBannerTh: rotEval.guidanceBannerTh,
              }
            : undefined,
        });
        repState = step.nextState;
        if (step.justCompletedRep && rotEval) {
          rotTracker.notifyRepCompleted();
        }
        return { measured, rotEval, step };
      };

      for (const prep of sc.prepFrames ?? []) {
        runFrame(prep.pose, prep.handRight, 0.1);
      }

      // Hold realistic posture for 1.5s (max 18 ticks x 0.1s) -> MUST bank +1 rep with zero false wrong-plane/wrong-side!
      let banked = false;
      for (let i = 0; i < 18; i += 1) {
        const { measured, step } = runFrame(sc.holdPose, sc.holdHandRight, 0.1);
        expect(measured.wrongPlaneRaised, `${code} must not falsely flag wrongPlaneRaised`).toBe(false);
        expect(measured.wrongSideRaised, `${code} must not falsely flag wrongSideRaised`).toBe(false);
        if (step.justCompletedRep) {
          banked = true;
          break;
        }
      }
      expect(banked, `${code} MUST complete a 1.5s hold rep from realistic human pose`).toBe(true);
      expect(repState.completedReps, `${code} completedReps should be 1`).toBe(1);
      expect(repState.phase).toBe('PHASE_2_WAIT_LOWER_TO_SCORE');

      // Return to natural rest/reverse position -> MUST unlock cleanly for Rep #2!
      let unlocked = false;
      for (let i = 0; i < 6; i += 1) {
        const { step } = runFrame(sc.returnPose, sc.returnHandRight, 0.1);
        if (step.unlockedToReady) {
          unlocked = true;
          break;
        }
      }
      expect(unlocked, `${code} MUST unlock cleanly on return to rest for rep #2`).toBe(true);
      expect(repState.phase).toBe('PHASE_1_HOLDING');
    }

    // Natural scapular-plane raises (~25 deg outward during flexion, ~25 deg forward during abduction)
    // MUST NOT falsely trigger red wrongPlaneRaised!
    const naturalScapularFlex2d = makeRealPose({
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.36, y: 0.32, z: -0.14, visibility: 0.99 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.33, y: 0.29, z: -0.26, visibility: 0.99 },
    });
    const naturalScapularFlex3d = makeRealPose({
      [POSE_INDEX.LEFT_SHOULDER]: { x: 0.16, y: 0, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_SHOULDER]: { x: -0.16, y: 0, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_ELBOW]: { x: -0.26, y: -0.05, z: -0.22, visibility: 0.99 },
      [POSE_INDEX.RIGHT_WRIST]: { x: -0.36, y: -0.10, z: -0.44, visibility: 0.99 },
    });
    const scapFlexCheck = measureLiveJointAngleAndTilt(
      naturalScapularFlex2d,
      'right_shoulder',
      'flexion',
      naturalScapularFlex3d,
    );
    expect(scapFlexCheck.wrongPlaneRaised).toBe(false);
    expect(scapFlexCheck.romDeg ?? 0).toBeGreaterThanOrEqual(90);

    const naturalScapularAbd2d = makeRealPose({
      [POSE_INDEX.RIGHT_ELBOW]: { x: 0.28, y: 0.34, z: -0.08, visibility: 0.99 },
      [POSE_INDEX.RIGHT_WRIST]: { x: 0.16, y: 0.32, z: -0.14, visibility: 0.99 },
    });
    const naturalScapularAbd3d = makeRealPose({
      [POSE_INDEX.LEFT_SHOULDER]: { x: 0.16, y: 0, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_SHOULDER]: { x: -0.16, y: 0, z: 0, visibility: 0.99 },
      [POSE_INDEX.RIGHT_ELBOW]: { x: -0.36, y: -0.04, z: -0.11, visibility: 0.99 },
      [POSE_INDEX.RIGHT_WRIST]: { x: -0.56, y: -0.08, z: -0.22, visibility: 0.99 },
    });
    const scapAbdCheck = measureLiveJointAngleAndTilt(
      naturalScapularAbd2d,
      'right_shoulder',
      'abduction',
      naturalScapularAbd3d,
    );
    expect(scapAbdCheck.wrongPlaneRaised).toBe(false);
    expect(scapAbdCheck.romDeg ?? 0).toBeGreaterThanOrEqual(90);

    // Kiosk HUD renders the clear minimum counting ROM badge ("เริ่มนับ 90° ขึ้นไป")
    const hudHtml = renderToStaticMarkup(
      React.createElement(SmartRehabKioskUI, {
        isPoseTestMode: true,
        patient: POSE_TEST_PATIENT,
        ownerBiometrics: null,
        prescribedExercises: all15,
        initialExerciseCode: 'ELDERLY_SH_FLEX',
        isStaffAuthorized: true,
        onBackToAdminPortal: () => {},
      }),
    );
    expect(hudHtml).toContain('data-testid="kiosk-min-count-rom-badge"');
    expect(hudHtml).toContain('เริ่มนับ 90° ขึ้นไป');
    expect(hudHtml).toContain('/ 1.5s');
    expect(hudHtml).not.toContain('zone4-elderly-arm-callout');
  });
});

