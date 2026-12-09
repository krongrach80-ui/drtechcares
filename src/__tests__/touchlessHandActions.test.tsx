import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { POSE_INDEX } from '@drtechcares/pose-engine';
import {
  TOUCHLESS_ACTION_HOLD_MS,
  TouchlessHandActionTracker,
  assignRandomHandGestures,
  formatTouchlessOwnerGuardText,
  getTouchlessGestureCopy,
  resolveDetectedHandGesture,
  resolveOwnerGatedTouchlessGesture,
  type HandLandmarkPoint,
} from '../lib/touchlessHandActionController';
import {
  TouchlessHandStatusBanner,
  type TouchlessHandActionSessionHandle,
} from '../components/TouchlessHandActionBar';
import type { OwnerFaceBoxMetrics } from '../lib/ownerBiometricLock';
import { KioskCompletedTodayScreen } from '../components/KioskCompletedTodayScreen';
import {
  KioskOverviewTouchlessStart,
  getOverviewHandStartCopy,
  pickRandomOverviewStartHand,
} from '../components/KioskOverviewTouchlessStart';
import { PatientProgressSummaryModal } from '../components/PatientProgressSummaryModal';
import { resolvePostCompletionKioskMode } from '../App';
import type { PatientProgressSummaryReport } from '../utils/unifiedRehabMinigameSummary';

const EMOJI_RE = /[\p{Extended_Pictographic}\u{FE0F}\u{2600}-\u{27BF}\u{23E9}-\u{23FA}]/u;

function makeHand(centerX: number, wristY = 0.62): HandLandmarkPoint[] {
  const pts: HandLandmarkPoint[] = Array.from({ length: 21 }, () => ({
    x: centerX,
    y: wristY - 0.08,
  }));
  pts[0] = { x: centerX, y: wristY };
  pts[9] = { x: centerX, y: wristY - 0.07 };
  pts[12] = { x: centerX, y: wristY - 0.16 };
  return pts;
}

function makePoseWithArms(leftUp: boolean, rightUp: boolean) {
  const pose = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.88, visibility: 0.9 }));
  pose[POSE_INDEX.LEFT_SHOULDER] = { x: 0.62, y: 0.52, visibility: 0.95 };
  pose[POSE_INDEX.RIGHT_SHOULDER] = { x: 0.38, y: 0.52, visibility: 0.95 };
  pose[POSE_INDEX.LEFT_ELBOW] = { x: 0.68, y: leftUp ? 0.44 : 0.72, visibility: 0.95 };
  pose[POSE_INDEX.RIGHT_ELBOW] = { x: 0.32, y: rightUp ? 0.44 : 0.72, visibility: 0.95 };
  pose[POSE_INDEX.LEFT_WRIST] = { x: 0.72, y: leftUp ? 0.28 : 0.86, visibility: 0.95 };
  pose[POSE_INDEX.RIGHT_WRIST] = { x: 0.28, y: rightUp ? 0.28 : 0.86, visibility: 0.95 };
  pose[19] = { x: 0.73, y: leftUp ? 0.22 : 0.91, visibility: 0.95 };
  pose[20] = { x: 0.27, y: rightUp ? 0.22 : 0.91, visibility: 0.95 };
  pose[POSE_INDEX.LEFT_HIP] = { x: 0.6, y: 0.82, visibility: 0.9 };
  pose[POSE_INDEX.RIGHT_HIP] = { x: 0.4, y: 0.82, visibility: 0.9 };
  return pose;
}

function makeSampleSummaryReport(): PatientProgressSummaryReport {
  return {
    patientName: 'นายสุรพล สุขใจ',
    patientHn: 'HN-963544',
    periodTitleTh: 'สัปดาห์ที่ 1',
    periodRangeTh: 'สัปดาห์ที่ 1 (27 พ.ย. 2569 - 3 ธ.ค. 2569)',
    overallProgressPct: 76,
    weeklySessionCount: 24,
    weeklyGoalCount: 3,
    weeklyGoalMet: true,
    avgScore0To6: 5.7,
    avgScoreOutOf10: 9.5,
    scoredActivityCount: 24,
    avgRomDeg: 180,
    avgRomDeltaDeg: 0,
    exerciseBars: [],
    minigameComparison: {
      played: true,
      totalRounds: 1,
      currentAccuracyPct: 40,
      previousAccuracyPct: null,
      deltaAccuracyPct: null,
      currentCorrect: 4,
      currentTotal: 10,
      verdict: {
        code: 'TRY_HARDER',
        tone: 'amber',
        badgeTh: 'พยายามเพิ่มอีกนิด',
        headlineTh: 'เกมฝึกสมอง 40%',
        detailTh: 'ตอบถูก 4/10 ข้อ',
        adviceTh: 'ฝึกต่ออีกนิดจะแม่นยำขึ้น',
      },
    },
    overallVerdict: {
      code: 'TRY_HARDER',
      tone: 'amber',
      badgeTh: 'พยายามเพิ่มอีกนิด',
      headlineTh: 'ท่านทำได้ไม่เลว พยายามมากขึ้นกว่านี้นะครับ',
      detailTh: 'กายภาพทำได้ดี 6/6 แต่เกมฝึกสมองยังเพิ่มได้อีก',
      adviceTh: 'ลองฟังคำถามให้จบก่อนยกมือตอบ',
    },
    recommendationTh: 'ฝึกต่อเนื่องตามตารางนัดเพื่อคงความแข็งแรงของข้อต่อและกล้ามเนื้อครับ',
    voiceSummaryTh: 'สรุปผลการฝึกของคุณสุรพล สัปดาห์นี้ฝึกครบเป้าแล้วครับ',
  };
}

describe('Randomized Touchless Hand-Raise Controls (Completed Screen & Progress Summary Modal)', () => {
  it('assigns strictly unique randomized hand gestures across buttons and shuffles across seeds', () => {
    const actions = ['start_next_round', 'open_summary', 'back_to_standby'] as const;
    const seenPermutations = new Set<string>();

    for (let seed = 0; seed < 18; seed += 1) {
      let s = (seed + 1) * 9301;
      const seededRng = () => {
        s = (s * 49297 + 233280) % 233280;
        return s / 233280;
      };
      const assigned = assignRandomHandGestures(actions, seededRng);
      const values = [assigned.start_next_round, assigned.open_summary, assigned.back_to_standby];
      expect(new Set(values).size).toBe(3);
      expect(values.sort()).toEqual(['both', 'left', 'right']);
      seenPermutations.add(
        `${assigned.start_next_round}|${assigned.open_summary}|${assigned.back_to_standby}`,
      );
    }

    expect(seenPermutations.size).toBeGreaterThanOrEqual(3);
  });

  it('classifies left hand, right hand, both hands, ignores resting lap hands, and falls back to Pose at distance', () => {
    // Raw unmirrored front camera: x >= 0.5 is user's LEFT hand, x < 0.5 is user's RIGHT hand
    expect(resolveDetectedHandGesture([makeHand(0.74, 0.55)], null)).toEqual({
      gesture: 'left',
      leftRaised: true,
      rightRaised: false,
    });
    expect(resolveDetectedHandGesture([makeHand(0.24, 0.55)], null)).toEqual({
      gesture: 'right',
      leftRaised: false,
      rightRaised: true,
    });
    expect(resolveDetectedHandGesture([makeHand(0.24, 0.52), makeHand(0.76, 0.52)], null)).toEqual({
      gesture: 'both',
      leftRaised: true,
      rightRaised: true,
    });

    // Low resting hand near bottom of frame with downward fingers MUST NOT trigger accidentally
    const restingHand: HandLandmarkPoint[] = Array.from({ length: 21 }, () => ({
      x: 0.28,
      y: 0.95,
    }));
    expect(resolveDetectedHandGesture([restingHand], null).gesture).toBe('none');

    // Distant seated user (> 1.8m) with 0 HandLandmarker detections falls back smoothly to Pose wrists
    expect(resolveDetectedHandGesture([], makePoseWithArms(false, true)).gesture).toBe('right');
    expect(resolveDetectedHandGesture([], makePoseWithArms(true, true)).gesture).toBe('both');
    expect(resolveDetectedHandGesture([], makePoseWithArms(false, false)).gesture).toBe('none');
  });

  it('smoothly holds across brief frame flickers, confirms at holdMs, and requires hand lower before next trigger', () => {
    const tracker = new TouchlessHandActionTracker({
      holdMs: TOUCHLESS_ACTION_HOLD_MS,
      glitchGraceMs: 280,
      neutralReleaseMs: 160,
    });
    const allowed = ['left', 'right', 'both'] as const;

    // Hold right hand for 500ms -> partial smooth progress, not triggered yet
    let now = 1000;
    let out = tracker.step({ detectedGesture: 'right', allowedGestures: allowed, nowMs: now, dtMs: 50 });
    for (let i = 0; i < 9; i += 1) {
      now += 50;
      out = tracker.step({ detectedGesture: 'right', allowedGestures: allowed, nowMs: now, dtMs: 50 });
    }
    expect(out.activeGesture).toBe('right');
    expect(out.triggeredGesture).toBeNull();
    expect(out.progress.right).toBeGreaterThan(0.4);
    expect(out.progress.left).toBe(0);

    // Brief 150ms single-frame detection dropout (< 280ms grace) MUST NOT lose progress
    now += 150;
    out = tracker.step({ detectedGesture: 'none', allowedGestures: allowed, nowMs: now, dtMs: 150 });
    expect(out.activeGesture).toBe('right');
    expect(out.progress.right).toBeGreaterThan(0.4);

    // Resume holding right hand for another 400ms -> reaches 900ms and triggers cleanly!
    let triggered: string | null = null;
    for (let i = 0; i < 10; i += 1) {
      now += 50;
      out = tracker.step({ detectedGesture: 'right', allowedGestures: allowed, nowMs: now, dtMs: 50 });
      if (out.triggeredGesture) {
        triggered = out.triggeredGesture;
        break;
      }
    }
    expect(triggered).toBe('right');
    expect(out.waitingForHandLower).toBe(true);

    // Keeping right hand raised right after trigger MUST NOT fire again immediately
    now += 100;
    const stillHeld = tracker.step({
      detectedGesture: 'right',
      allowedGestures: allowed,
      nowMs: now,
      dtMs: 100,
    });
    expect(stillHeld.triggeredGesture).toBeNull();
    expect(stillHeld.waitingForHandLower).toBe(true);

    // Lower hands briefly (>= 160ms neutral) -> unlocks cleanly for next gesture!
    now += 100;
    tracker.step({ detectedGesture: 'none', allowedGestures: allowed, nowMs: now, dtMs: 100 });
    now += 100;
    const unlocked = tracker.step({
      detectedGesture: 'none',
      allowedGestures: allowed,
      nowMs: now,
      dtMs: 100,
    });
    expect(unlocked.waitingForHandLower).toBe(false);
  });

  it('renders both Completed Today screen and Progress Summary modal with randomized hand-raise pills and zero Unicode emojis', () => {
    const report = makeSampleSummaryReport();

    const completedHtml = renderToStaticMarkup(
      <KioskCompletedTodayScreen
        lang="th"
        completedHeaderBadge="ฝึกครบแล้ววันนี้"
        patientLabel="ผู้ป่วย:"
        patientFullName="นายสุรพล สุขใจ"
        patientHn="HN-963544"
        backToStandbyLabel="← กลับหน้าพักจอ (Standby)"
        completedDailyLimitBadge="บันทึกผลกายภาพรอบนี้แล้ว • รองรับการฝึกหลายรอบในวันเดียวกัน (2026-12-03)"
        completedHeading="ทำกายภาพรอบนี้เรียบร้อยแล้ว ( นายสุรพล สุขใจ )"
        completedDescPart1="บันทึกผลการกายภาพของคุณในรอบนี้แล้ว"
        completedDescLimit="สามารถเพิ่มคอร์สใหม่หรือเริ่มฝึกรอบถัดไปในวันนี้ได้ทันที"
        completedDescPart2="โดยไม่ต้องรอวันถัดไป"
        completedNextAppt="กรุณากลับมาฝึกอีกครั้งในวันนัดหมายถัดไปตามตารางนัดหมาย"
        doneTodayTag="ทำครบแล้ววันนี้"
        retestButtonLabel="เริ่มกายภาพรอบถัดไปวันนี้"
        todayIso="2026-12-03"
        todayExercises={[
          {
            id: 'ex-1',
            nameTh: '[ผู้สูงอายุ] ยกแขนไปด้านหน้า',
            nameEn: 'Elderly Care: Shoulder Forward Flexion',
          },
        ]}
        kioskUnifiedProgress={null}
        kioskPatientSummaryReport={report}
        showPatientSummaryModal={false}
        onOpenSummaryModal={() => {}}
        onCloseSummaryModal={() => {}}
        onStartAnotherRound={() => {}}
        onExitToStandby={() => {}}
        renderLangSwitcher={() => null}
        initialCompletedGestures={{
          start_next_round: 'left',
          open_summary: 'both',
          back_to_standby: 'right',
        }}
      />,
    );

    expect(completedHtml).toContain('data-testid="completed-screen-hand-status-banner"');
    expect(completedHtml).toContain('data-testid="kiosk-start-another-round-today-btn"');
    expect(completedHtml).toContain('data-testid="kiosk-completed-back-to-standby-btn"');
    expect(completedHtml).toContain('← กลับหน้าพักจอ (Standby)');
    expect(completedHtml).toContain('data-hand-gesture="left"');
    expect(completedHtml).toContain('data-hand-gesture="both"');
    expect(completedHtml).toContain('data-hand-gesture="right"');
    expect(completedHtml).toContain(getTouchlessGestureCopy('left', 'th').shortLabel);
    expect(completedHtml).toContain(getTouchlessGestureCopy('right', 'th').shortLabel);
    expect(completedHtml).toContain(getTouchlessGestureCopy('both', 'th').shortLabel);
    expect(EMOJI_RE.test(completedHtml)).toBe(false);

    const summaryHtml = renderToStaticMarkup(
      <PatientProgressSummaryModal
        open
        report={report}
        onClose={() => {}}
        enableHandGestures
        handGestureAssignments={{
          read_aloud: 'left',
          print_summary: 'both',
          close_modal: 'right',
        }}
      />,
    );

    expect(summaryHtml).toContain('data-testid="summary-modal-hand-status-banner"');
    expect(summaryHtml).toContain('data-testid="summary-modal-close-btn"');
    expect(summaryHtml).toContain('data-hand-gesture="right"');
    expect(summaryHtml).toContain('data-hand-gesture="left"');
    expect(summaryHtml).toContain('data-hand-gesture="both"');
    expect(summaryHtml).toContain('ยกมือขวา');
    expect(summaryHtml).toContain('ยกมือซ้าย');
    expect(summaryHtml).toContain('ยกสองมือ');
    expect(EMOJI_RE.test(summaryHtml)).toBe(false);

    // Post-completion exit from KioskCompletedTodayScreen must route to Standby Screen (not Face Login)
    // to prevent immediate duplicate face scanning while the patient steps away.
    expect(resolvePostCompletionKioskMode()).toBe('standby');
    const appSource = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
    expect(appSource).toContain('onExitToStandby={handleExitToStandby}');
    expect(appSource).toContain('setKioskMode(resolvePostCompletionKioskMode())');

    // Zero Unicode emoji audit across all new and edited touchless hand-action files
    const root = process.cwd();
    const files = [
      'src/lib/touchlessHandActionController.ts',
      'src/components/TouchlessHandActionBar.tsx',
      'src/components/KioskCompletedTodayScreen.tsx',
      'src/components/KioskOverviewTouchlessStart.tsx',
      'src/components/PatientProgressSummaryModal.tsx',
      'src/App.tsx',
      'src/__tests__/touchlessHandActions.test.tsx',
    ];
    for (const rel of files) {
      const content = fs.readFileSync(path.join(root, rel), 'utf8');
      expect(EMOJI_RE.test(content), `Unexpected Unicode emoji in ${rel}`).toBe(false);
    }
  });

  it('randomizes left/right touchless start hand on Kiosk daily rehab overview screen with zero emojis', () => {
    expect(pickRandomOverviewStartHand(() => 0.12)).toBe('left');
    expect(pickRandomOverviewStartHand(() => 0.88)).toBe('right');

    const leftCopyTh = getOverviewHandStartCopy('left', 'th');
    const rightCopyTh = getOverviewHandStartCopy('right', 'th');
    expect(leftCopyTh.buttonLabel).toContain('ยกมือซ้าย');
    expect(rightCopyTh.buttonLabel).toContain('ยกมือขวา');
    expect(leftCopyTh.wrongHandWarning).toContain('กรุณายกมือซ้าย');
    expect(rightCopyTh.wrongHandWarning).toContain('กรุณายกมือขวา');

    const overviewStartHtml = renderToStaticMarkup(
      <KioskOverviewTouchlessStart
        lang="th"
        targetSide="left"
        onStartRehab={() => {}}
        onReshuffleSide={() => {}}
        renderStartButton={({ targetSide, copy }) => (
          <button
            type="button"
            data-testid="kiosk-overview-start-rehab-btn"
            data-hand-gesture={targetSide}
          >
            {copy.buttonLabel}
          </button>
        )}
      />,
    );
    expect(overviewStartHtml).toContain('data-testid="kiosk-overview-touchless-start-zone"');
    expect(overviewStartHtml).toContain('data-testid="kiosk-overview-hand-status-banner"');
    expect(overviewStartHtml).toContain('data-testid="kiosk-overview-start-rehab-btn"');
    expect(overviewStartHtml).toContain('data-hand-gesture="left"');
    expect(overviewStartHtml).toContain('ยกมือซ้าย');
    expect(EMOJI_RE.test(overviewStartHtml)).toBe(false);

    const appSource = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
    expect(appSource).toContain('<KioskOverviewTouchlessStart');
    expect(appSource).toContain('handSide: overviewStartHandSide');
  });

  it('locks touchless hand-raise loading bars strictly to the verified account owner', () => {
    const ownerName = 'นายครองราช เหล่าพาณิชยางกูร';
    const ownerFaceBox: OwnerFaceBoxMetrics = {
      xMin: 0.39,
      xMax: 0.61,
      yMin: 0.28,
      yMax: 0.62,
      centerX: 0.5,
      centerY: 0.45,
      width: 0.22,
      height: 0.34,
      rawPx: {
        xMin: 62,
        xMax: 98,
        yMin: 27,
        yMax: 60,
        centerX: 80,
        centerY: 43,
        width: 35,
        height: 33,
      },
    };
    const baseInput = {
      ownerFaceVerified: true,
      hasCompletedFirstVerify: true,
      ownerFaceBox,
      faceCount: 1,
      ownerName,
      hands: [makeHand(0.74, 0.52)],
      pose: null,
      poseCount: 1,
      videoW: 640,
      videoH: 360,
      canvasW: 160,
      canvasH: 96,
      lang: 'th' as const,
    };

    // 1. Multiple judges/bystanders in frame (faceCount > 1 or poseCount > 1) -> HARD BLOCK
    const multiFace = resolveOwnerGatedTouchlessGesture({
      ...baseInput,
      faceCount: 2,
      hands: [makeHand(0.26, 0.52), makeHand(0.74, 0.52)],
    });
    expect(multiFace.blocked).toBe(true);
    expect(multiFace.gesture).toBe('none');
    expect(multiFace.status).toBe('MULTI_PERSON');
    expect(multiFace.alertText).toContain('พบผู้อื่นอยู่ในเฟรม');

    const multiPose = resolveOwnerGatedTouchlessGesture({
      ...baseInput,
      faceCount: 1,
      poseCount: 2,
    });
    expect(multiPose.blocked).toBe(true);
    expect(multiPose.gesture).toBe('none');
    expect(multiPose.status).toBe('MULTI_PERSON');

    // 2. Owner face missing -> BLOCKED
    const noOwnerFace = resolveOwnerGatedTouchlessGesture({
      ...baseInput,
      faceCount: 0,
      ownerFaceBox: null,
    });
    expect(noOwnerFace.blocked).toBe(true);
    expect(noOwnerFace.gesture).toBe('none');
    expect(noOwnerFace.status).toBe('NO_OWNER_FACE');
    expect(noOwnerFace.alertText).toContain('ไม่พบใบหน้าเจ้าของบัญชี');

    // 3. Pending first 1:1 embedding check -> verifying lock (blocks loading without impostor flash)
    const verifyingPending = resolveOwnerGatedTouchlessGesture({
      ...baseInput,
      ownerFaceVerified: false,
      hasCompletedFirstVerify: false,
    });
    expect(verifyingPending.blocked).toBe(true);
    expect(verifyingPending.verifying).toBe(true);
    expect(verifyingPending.gesture).toBe('none');
    expect(verifyingPending.alertText).toBe('กำลังยืนยันตัวตนเจ้าของบัญชี...');

    // 4. Verified mismatch (impostor sitting in front of camera) -> HARD BLOCK
    const impostor = resolveOwnerGatedTouchlessGesture({
      ...baseInput,
      ownerFaceVerified: false,
      hasCompletedFirstVerify: true,
    });
    expect(impostor.blocked).toBe(true);
    expect(impostor.verifying).toBe(false);
    expect(impostor.gesture).toBe('none');
    expect(impostor.status).toBe('IMPOSTOR_FACE');
    expect(impostor.alertText).toContain(ownerName);

    // 5. Intruder hand (3rd hand or poking outside owner's 2.8*faceW wingspan) -> HARD BLOCK
    const threeHands = resolveOwnerGatedTouchlessGesture({
      ...baseInput,
      hands: [makeHand(0.26, 0.52), makeHand(0.74, 0.52), makeHand(0.88, 0.45)],
    });
    expect(threeHands.blocked).toBe(true);
    expect(threeHands.gesture).toBe('none');
    expect(threeHands.status).toBe('INTRUDER_HAND');

    const outsideWingspan = resolveOwnerGatedTouchlessGesture({
      ...baseInput,
      ownerFaceBox: { ...ownerFaceBox, width: 0.14, xMin: 0.43, xMax: 0.57 },
      hands: [makeHand(0.95, 0.45)],
    });
    expect(outsideWingspan.blocked).toBe(true);
    expect(outsideWingspan.gesture).toBe('none');
    expect(outsideWingspan.status).toBe('INTRUDER_HAND');

    // 6. Verified owner alone lifting left, right, or both hands -> ALLOWED cleanly
    const ownerLeft = resolveOwnerGatedTouchlessGesture({
      ...baseInput,
      hands: [makeHand(0.74, 0.52)],
    });
    expect(ownerLeft.blocked).toBe(false);
    expect(ownerLeft.gesture).toBe('left');

    const ownerRight = resolveOwnerGatedTouchlessGesture({
      ...baseInput,
      hands: [makeHand(0.26, 0.52)],
    });
    expect(ownerRight.blocked).toBe(false);
    expect(ownerRight.gesture).toBe('right');

    const ownerBoth = resolveOwnerGatedTouchlessGesture({
      ...baseInput,
      hands: [makeHand(0.26, 0.52), makeHand(0.74, 0.52)],
    });
    expect(ownerBoth.blocked).toBe(false);
    expect(ownerBoth.gesture).toBe('both');

    // 7. Status banner renders owner lock states cleanly without Unicode emojis
    const baseSession: TouchlessHandActionSessionHandle = {
      enabled: true,
      activeLayerKey: 'kiosk_overview_start',
      cameraReady: true,
      detectorReady: true,
      cameraUnavailable: false,
      detectedGesture: 'none',
      waitingForHandLower: false,
      stream: null,
      ownerLockEnabled: true,
      ownerVerified: false,
      ownerVerifying: false,
      ownerName,
      ownerGuardStatus: 'MULTI_PERSON',
      ownerGuardBlocked: true,
      ownerGuardText: formatTouchlessOwnerGuardText('MULTI_PERSON', false, ownerName, 'th'),
      registerProgressBar: () => {},
      registerProgressLabel: () => {},
      registerPreviewCanvas: () => {},
    };

    const blockedBannerHtml = renderToStaticMarkup(
      <TouchlessHandStatusBanner session={baseSession} lang="th" />,
    );
    expect(blockedBannerHtml).toContain('data-owner-guard-status="MULTI_PERSON"');
    expect(blockedBannerHtml).toContain('พบผู้อื่นอยู่ในเฟรม');
    expect(EMOJI_RE.test(blockedBannerHtml)).toBe(false);

    const verifiedBannerHtml = renderToStaticMarkup(
      <TouchlessHandStatusBanner
        session={{
          ...baseSession,
          ownerVerified: true,
          ownerGuardStatus: 'OK_WAITING_BOTH',
          ownerGuardBlocked: false,
          ownerGuardText: null,
        }}
        lang="th"
      />,
    );
    expect(verifiedBannerHtml).toContain('data-testid="touchless-owner-verified-badge"');
    expect(verifiedBannerHtml).toContain(ownerName);
    expect(EMOJI_RE.test(verifiedBannerHtml)).toBe(false);

    // 8. App.tsx wraps authenticated Kiosk touchless screens with TouchlessOwnerBiometricsContext.Provider
    const appSource = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
    expect(appSource).toContain('<TouchlessOwnerBiometricsContext.Provider value={touchlessOwnerBiometrics}>');
    expect(appSource).toContain('return withOwnerLock(');
  });

  it('rejects bystander-as-arm pose hallucinations and detached bystander hands while preserving genuine owner raises', () => {
    const ownerName = 'นายครองราช เหล่าพาณิชยางกูร';
    const closeOwnerFaceBox: OwnerFaceBoxMetrics = {
      xMin: 0.39,
      xMax: 0.61,
      yMin: 0.28,
      yMax: 0.62,
      centerX: 0.5,
      centerY: 0.45,
      width: 0.22,
      height: 0.3,
      rawPx: {
        xMin: 62,
        xMax: 98,
        yMin: 27,
        yMax: 58,
        centerX: 80,
        centerY: 43,
        width: 35,
        height: 29,
      },
    };

    const makeLinkedPose = (opts: {
      headX?: number;
      headY?: number;
      leftWrist?: { x: number; y: number; visibility?: number };
      rightWrist?: { x: number; y: number; visibility?: number };
      leftElbow?: { x: number; y: number; visibility?: number };
      leftShoulder?: { x: number; y: number; visibility?: number };
    }) => {
      const pose = makePoseWithArms(false, false);
      const hx = opts.headX ?? 0.5;
      const hy = opts.headY ?? 0.45;
      pose[0] = { x: hx, y: hy, visibility: 0.95 };
      pose[2] = { x: hx - 0.02, y: hy - 0.02, visibility: 0.95 };
      pose[5] = { x: hx + 0.02, y: hy - 0.02, visibility: 0.95 };
      if (opts.leftShoulder) {
        pose[POSE_INDEX.LEFT_SHOULDER] = {
          x: opts.leftShoulder.x,
          y: opts.leftShoulder.y,
          visibility: opts.leftShoulder.visibility ?? 0.95,
        };
      }
      if (opts.leftElbow) {
        pose[POSE_INDEX.LEFT_ELBOW] = {
          x: opts.leftElbow.x,
          y: opts.leftElbow.y,
          visibility: opts.leftElbow.visibility ?? 0.95,
        };
      }
      if (opts.leftWrist) {
        pose[POSE_INDEX.LEFT_WRIST] = {
          x: opts.leftWrist.x,
          y: opts.leftWrist.y,
          visibility: opts.leftWrist.visibility ?? 0.95,
        };
      }
      if (opts.rightWrist) {
        pose[POSE_INDEX.RIGHT_WRIST] = {
          x: opts.rightWrist.x,
          y: opts.rightWrist.y,
          visibility: opts.rightWrist.visibility ?? 0.95,
        };
      }
      return pose;
    };

    // 1. Reproduces screenshot: owner sitting close with hands DOWN (`hands: []`) while Pose stretches
    //    `LEFT_WRIST` onto a neighboring person sitting beside them -> must stay `'none'` (0% bar).
    const poseBystanderHallucination = makeLinkedPose({
      leftWrist: { x: 0.8, y: 0.42, visibility: 0.95 },
      leftElbow: { x: 0.72, y: 0.48, visibility: 0.95 },
    });
    const screenshotRepro = resolveOwnerGatedTouchlessGesture({
      ownerFaceVerified: true,
      hasCompletedFirstVerify: true,
      ownerFaceBox: closeOwnerFaceBox,
      faceCount: 1,
      ownerName,
      hands: [],
      pose: poseBystanderHallucination,
      poseCount: 1,
      videoW: 640,
      videoH: 360,
      canvasW: 160,
      canvasH: 96,
      lang: 'th',
    });
    expect(screenshotRepro.gesture).toBe('none');
    expect(screenshotRepro.leftRaised).toBe(false);
    expect(screenshotRepro.rightRaised).toBe(false);
    expect(screenshotRepro.blocked).toBe(false);

    // 2. Owner's own arms clearly down while a bystander raises a hand beside them (detached from
    //    owner's lowered wrist OR beyond tighter 1.95*faceW wingspan) -> INTRUDER_HAND block.
    const loweredArmsPose = makeLinkedPose({
      leftWrist: { x: 0.64, y: 0.86, visibility: 0.95 },
      rightWrist: { x: 0.36, y: 0.86, visibility: 0.95 },
    });
    const detachedBystanderHand = resolveOwnerGatedTouchlessGesture({
      ownerFaceVerified: true,
      hasCompletedFirstVerify: true,
      ownerFaceBox: closeOwnerFaceBox,
      faceCount: 1,
      ownerName,
      hands: [makeHand(0.76, 0.48)],
      pose: loweredArmsPose,
      poseCount: 1,
      videoW: 640,
      videoH: 360,
      canvasW: 160,
      canvasH: 96,
      lang: 'th',
    });
    expect(detachedBystanderHand.blocked).toBe(true);
    expect(detachedBystanderHand.status).toBe('INTRUDER_HAND');
    expect(detachedBystanderHand.gesture).toBe('none');

    const outsideTightWingspan = resolveOwnerGatedTouchlessGesture({
      ownerFaceVerified: true,
      hasCompletedFirstVerify: true,
      ownerFaceBox: closeOwnerFaceBox,
      faceCount: 1,
      ownerName,
      hands: [makeHand(0.92, 0.48)],
      pose: null,
      poseCount: 1,
      videoW: 640,
      videoH: 360,
      canvasW: 160,
      canvasH: 96,
      lang: 'th',
    });
    expect(outsideTightWingspan.blocked).toBe(true);
    expect(outsideTightWingspan.status).toBe('INTRUDER_HAND');
    expect(outsideTightWingspan.gesture).toBe('none');

    // 3. Far-distance owner (`faceH: 0.11`, `hands: []`): genuine above-shoulder arm raise passes,
    //    while stretched/below-shoulder limbs are ignored.
    const farOwnerFaceBox: OwnerFaceBoxMetrics = {
      xMin: 0.455,
      xMax: 0.545,
      yMin: 0.365,
      yMax: 0.475,
      centerX: 0.5,
      centerY: 0.42,
      width: 0.09,
      height: 0.11,
      rawPx: {
        xMin: 73,
        xMax: 87,
        yMin: 35,
        yMax: 46,
        centerX: 80,
        centerY: 40,
        width: 14,
        height: 11,
      },
    };
    const farGenuineLeftPose = makeLinkedPose({
      headX: 0.5,
      headY: 0.42,
      leftShoulder: { x: 0.56, y: 0.58, visibility: 0.95 },
      leftElbow: { x: 0.6, y: 0.5, visibility: 0.95 },
      leftWrist: { x: 0.62, y: 0.4, visibility: 0.95 },
    });
    const farGenuine = resolveOwnerGatedTouchlessGesture({
      ownerFaceVerified: true,
      hasCompletedFirstVerify: true,
      ownerFaceBox: farOwnerFaceBox,
      faceCount: 1,
      ownerName,
      hands: [],
      pose: farGenuineLeftPose,
      poseCount: 1,
      videoW: 640,
      videoH: 360,
      canvasW: 160,
      canvasH: 96,
      lang: 'th',
    });
    expect(farGenuine.blocked).toBe(false);
    expect(farGenuine.gesture).toBe('left');

    const farStretchedBystanderPose = makeLinkedPose({
      headX: 0.5,
      headY: 0.42,
      leftShoulder: { x: 0.56, y: 0.58, visibility: 0.95 },
      leftElbow: { x: 0.72, y: 0.5, visibility: 0.95 },
      leftWrist: { x: 0.85, y: 0.42, visibility: 0.95 },
    });
    const farStretched = resolveOwnerGatedTouchlessGesture({
      ownerFaceVerified: true,
      hasCompletedFirstVerify: true,
      ownerFaceBox: farOwnerFaceBox,
      faceCount: 1,
      ownerName,
      hands: [],
      pose: farStretchedBystanderPose,
      poseCount: 1,
      videoW: 640,
      videoH: 360,
      canvasW: 160,
      canvasH: 96,
      lang: 'th',
    });
    expect(farStretched.gesture).toBe('none');

    // 4. Legitimate close-range owner hand raise WITH owner Pose arms lifted works cleanly
    const ownerRaisedLeftPose = makeLinkedPose({
      leftWrist: { x: 0.72, y: 0.44, visibility: 0.95 },
      rightWrist: { x: 0.36, y: 0.86, visibility: 0.95 },
    });
    const genuineCloseLeft = resolveOwnerGatedTouchlessGesture({
      ownerFaceVerified: true,
      hasCompletedFirstVerify: true,
      ownerFaceBox: closeOwnerFaceBox,
      faceCount: 1,
      ownerName,
      hands: [makeHand(0.74, 0.52)],
      pose: ownerRaisedLeftPose,
      poseCount: 1,
      videoW: 640,
      videoH: 360,
      canvasW: 160,
      canvasH: 96,
      lang: 'th',
    });
    expect(genuineCloseLeft.blocked).toBe(false);
    expect(genuineCloseLeft.gesture).toBe('left');

    // 5. Distant background spectator small hand inside horizontal envelope (`0.08` span vs `0.30` faceH -> ~0.27x)
    //    MUST be blocked as INTRUDER_HAND via 3D perspective hand-to-face scale check.
    const tinyDistantHand = Array.from({ length: 21 }, (_, idx) => ({
      x: 0.72,
      y: idx === 0 ? 0.5 : idx === 12 ? 0.42 : 0.46,
    }));
    const tinyBgBlocked = resolveOwnerGatedTouchlessGesture({
      ownerFaceVerified: true,
      hasCompletedFirstVerify: true,
      ownerFaceBox: closeOwnerFaceBox,
      faceCount: 1,
      ownerName,
      hands: [tinyDistantHand],
      pose: null,
      poseCount: 1,
      videoW: 640,
      videoH: 360,
      canvasW: 160,
      canvasH: 96,
      lang: 'th',
    });
    expect(tinyBgBlocked.blocked).toBe(true);
    expect(tinyBgBlocked.status).toBe('INTRUDER_HAND');
    expect(tinyBgBlocked.gesture).toBe('none');
  });
});
