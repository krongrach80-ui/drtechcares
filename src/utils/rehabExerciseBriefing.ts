import {
  CLINICAL_MASTER_EXERCISE_MAP,
  POSE_INDEX,
  parseExerciseCodeAndSide,
  type ExerciseSideCode,
} from '@drtechcares/pose-engine';
import type { ExercisePrescriptionOption } from '../hooks/useKioskSocket';
import {
  buildTtsProxyUrl,
  cancelAllKioskVoiceSpeech,
  pickSpeechVoice,
  sanitizeSpeechText,
  type VoiceCoachLanguage,
} from '../components/VoiceCoachBanner';

export const REHAB_POST_SPEECH_COOLDOWN_SEC = 3;
export const REHAB_BRIEFING_SKIP_HOLD_MS = 900;
export const REHAB_BRIEFING_SKIP_MIN_ELAPSED_MS = 450;

export type RehabBriefingPhase = 'SPEAKING_BRIEFING' | 'COUNTDOWN' | 'READY';

export interface BriefingSkipLandmarkLike {
  x: number;
  y: number;
  visibility?: number;
}

export interface BriefingTwoHandsEvaluation {
  bothHandsRaised: boolean;
  /** True when EITHER hand (left or right) OR both hands are clearly raised — supports single-hand elderly users. */
  anyHandRaised: boolean;
  leftRaised: boolean;
  rightRaised: boolean;
}

export interface BriefingSkipHoldStepResult {
  nextHoldMs: number;
  progressPct: number;
  triggered: boolean;
  blockedByOwner: boolean;
}

/**
 * Evaluates whether the tracked patient is clearly raising BOTH hands (at or above shoulder height)
 * to skip the AI exercise voice briefing touchlessly.
 */
export function evaluateBothHandsRaisedForBriefingSkip(
  landmarks: readonly BriefingSkipLandmarkLike[] | null | undefined,
): BriefingTwoHandsEvaluation {
  if (!landmarks || landmarks.length <= POSE_INDEX.RIGHT_WRIST) {
    return { bothHandsRaised: false, anyHandRaised: false, leftRaised: false, rightRaised: false };
  }
  const lSh = landmarks[POSE_INDEX.LEFT_SHOULDER];
  const rSh = landmarks[POSE_INDEX.RIGHT_SHOULDER];
  const lEl = landmarks[POSE_INDEX.LEFT_ELBOW];
  const rEl = landmarks[POSE_INDEX.RIGHT_ELBOW];
  const lWr = landmarks[POSE_INDEX.LEFT_WRIST];
  const rWr = landmarks[POSE_INDEX.RIGHT_WRIST];

  const isVisible = (pt: BriefingSkipLandmarkLike | undefined, minVis = 0.35): boolean =>
    Boolean(
      pt &&
        Number.isFinite(pt.x) &&
        Number.isFinite(pt.y) &&
        (pt.visibility ?? 1) >= minVis &&
        pt.x >= 0.01 &&
        pt.x <= 0.99 &&
        pt.y >= 0.01 &&
        pt.y <= 0.98,
    );

  if (!isVisible(lSh) || !isVisible(rSh)) {
    return { bothHandsRaised: false, anyHandRaised: false, leftRaised: false, rightRaised: false };
  }

  const shoulderSpan = Math.max(0.08, Math.hypot(rSh.x - lSh.x, rSh.y - lSh.y));
  const wristHeightTolerance = shoulderSpan * 0.14;
  const forearmLiftTolerance = shoulderSpan * 0.18;

  const leftRaised =
    isVisible(lWr) &&
    lWr.y <= lSh.y + wristHeightTolerance &&
    (!isVisible(lEl, 0.3) || lWr.y <= lEl.y + forearmLiftTolerance);

  const rightRaised =
    isVisible(rWr) &&
    rWr.y <= rSh.y + wristHeightTolerance &&
    (!isVisible(rEl, 0.3) || rWr.y <= rEl.y + forearmLiftTolerance);

  return {
    bothHandsRaised: leftRaised && rightRaised,
    anyHandRaised: leftRaised || rightRaised,
    leftRaised,
    rightRaised,
  };
}

/**
 * Pure hold accumulator for touchlessly skipping the AI voice briefing by raising 1 hand or both hands.
 * Strictly blocked when Account Owner Face Guard locks or multiple people are present,
 * and applies an initial grace window so hands still lowering from the previous exercise never false-skip.
 */
export function stepBriefingSkipHoldState(input: {
  holdMs: number;
  dtMs: number;
  elapsedSinceBriefingStartMs: number;
  bothHandsRaised: boolean;
  /** Optional single-hand friendly signal (true when either 1 hand OR both hands are raised). */
  anyHandRaised?: boolean;
  ownerBlocked: boolean;
  holdTargetMs?: number;
  minElapsedMs?: number;
}): BriefingSkipHoldStepResult {
  const targetMs = Math.max(250, input.holdTargetMs ?? REHAB_BRIEFING_SKIP_HOLD_MS);
  const minElapsedMs = Math.max(0, input.minElapsedMs ?? REHAB_BRIEFING_SKIP_MIN_ELAPSED_MS);
  const safeDt = Math.max(0, Math.min(250, Number.isFinite(input.dtMs) ? input.dtMs : 0));
  const curHold = Math.max(0, Number.isFinite(input.holdMs) ? input.holdMs : 0);

  if (input.ownerBlocked) {
    return { nextHoldMs: 0, progressPct: 0, triggered: false, blockedByOwner: true };
  }
  if (input.elapsedSinceBriefingStartMs < minElapsedMs) {
    return { nextHoldMs: 0, progressPct: 0, triggered: false, blockedByOwner: false };
  }

  const handsRaisedNow = input.anyHandRaised ?? input.bothHandsRaised;
  const nextHoldMs = handsRaisedNow
    ? Math.min(targetMs, curHold + safeDt)
    : Math.max(0, curHold - safeDt * 2.2);
  const progressPct = Math.min(100, Math.max(0, Math.round((nextHoldMs / targetMs) * 100)));

  return {
    nextHoldMs,
    progressPct,
    triggered: handsRaisedNow && nextHoldMs >= targetMs,
    blockedByOwner: false,
  };
}

export interface RehabExerciseBriefingContent {
  baseCode: string;
  side: ExerciseSideCode;
  lang: VoiceCoachLanguage;
  exerciseName: string;
  sideLabel: string;
  howTo: string;
  spokenText: string;
}

interface ExerciseHowToEntry {
  bodyPart: 'arm' | 'hand' | 'shoulder' | 'neck';
  th: string;
  en: string;
  zh: string;
}

const EXERCISE_HOW_TO_BY_CODE: Record<string, ExerciseHowToEntry> = {
  ELDERLY_SH_FLEX: {
    bodyPart: 'arm',
    th: 'ค่อยๆ ยกแขนตรงไปด้านหน้าให้ถึงระดับเป้าหมาย ค้างไว้สักครู่แล้วค่อยๆ ลดแขนลงครับ',
    en: 'Slowly raise your arm straight forward to the target height, hold briefly, then lower it gently.',
    zh: '缓慢将手臂向前上方平举至目标高度，保持片刻后轻柔放下。',
  },
  ELDERLY_SH_ABD: {
    bodyPart: 'arm',
    th: 'ค่อยๆ กางแขนออกด้านข้างขึ้นให้ถึงระดับเป้าหมาย โดยไม่เอียงลำตัว ค้างไว้สักครู่แล้วลดแขนลงครับ',
    en: 'Slowly raise your arm out to the side without leaning your body, hold briefly, then lower it gently.',
    zh: '缓慢向体侧外展抬起手臂，保持身体挺直不倾斜，保持片刻后放下。',
  },
  ELDERLY_CROSS_BODY: {
    bodyPart: 'arm',
    th: 'ค่อยๆ วาดแขนผ่านหน้าอกไปแตะหัวไหล่ฝั่งตรงข้าม ค้างไว้สักครู่แล้วกางแขนกลับครับ',
    en: 'Slowly bring your arm across your chest to touch the opposite shoulder, hold briefly, then return smoothly.',
    zh: '缓慢将手臂横跨胸前轻触对侧肩膀，保持片刻后收回。',
  },
  ELDERLY_SH_ROT: {
    bodyPart: 'arm',
    th: 'แนบข้อศอกชิดลำตัว แล้วค่อยๆ หมุนปลายแขนออกด้านข้าง ค้างไว้สักครู่แล้วหมุนกลับครับ',
    en: 'Keep your elbow tucked by your side, rotate your forearm gently outward, hold briefly, then return.',
    zh: '手肘贴紧腰侧，缓慢向外旋转前臂，保持片刻后再转回。',
  },
  ELDERLY_SCAP_PROTRACT: {
    bodyPart: 'arm',
    th: 'เหยียดแขนตรงไปด้านหน้าระดับหน้าอก แล้วค่อยๆ ดันสะบักยืดไปข้างหน้า ค้างไว้สักครู่แล้วดึงกลับครับ',
    en: 'Extend your arm straight forward at chest height, gently push your shoulder blade forward, hold briefly, then pull back.',
    zh: '手臂平胸向前伸直，轻柔向前推展肩胛骨，保持片刻后收回。',
  },
  ELDERLY_ELB_FLEX_EXT: {
    bodyPart: 'arm',
    th: 'แนบต้นแขนข้างลำตัว ค่อยๆ พับข้อศอกดึงมือเข้าหาหัวไหล่ ค้างไว้สักครู่แล้วเหยียดแขนลงครับ',
    en: 'Keep your upper arm by your side, slowly bend your elbow to bring your hand toward your shoulder, hold briefly, then straighten.',
    zh: '上臂贴紧体侧，缓慢屈肘将手弯向肩膀，保持片刻后伸直放下。',
  },
  ELDERLY_HAND_TO_HEAD: {
    bodyPart: 'arm',
    th: 'ค่อยๆ ยกมือขึ้นแตะศีรษะโดยตั้งศีรษะตรงไม่ก้มคอ ค้างไว้สักครู่แล้วค่อยๆ ลดแขนลงครับ',
    en: 'Slowly lift your hand to touch your head while keeping your head upright, hold briefly, then lower gently.',
    zh: '缓慢举手轻触头顶，保持头部正直不低头，保持片刻后放下。',
  },
  ELDERLY_FOREARM_TURN: {
    bodyPart: 'hand',
    th: 'ตั้งข้อศอกข้างลำตัว ค่อยๆ พลิกหงายฝ่ามือขึ้น ค้างไว้สักครู่แล้วพลิกคว่ำฝ่ามือลงครับ',
    en: 'Tuck your elbow by your waist, slowly turn your palm face up, hold briefly, then turn your palm face down.',
    zh: '手肘贴紧腰侧，缓慢将掌心向上翻转，保持片刻后再向下翻转。',
  },
  ELDERLY_WRIST_FINGER: {
    bodyPart: 'hand',
    th: 'ยกมือขึ้นหน้ากล้อง กระดกข้อมือพร้อมกางนิ้วทั้งห้านิ้วให้กว้างที่สุด ค้างไว้สักครู่แล้วค่อยๆ กำมือหลวมๆ ครับ',
    en: 'Hold your hand in view, lift your wrist and spread all five fingers wide, hold briefly, then close into a gentle fist.',
    zh: '将手举至镜头前，手腕上抬同时用力张开五指，保持片刻后轻柔握拳。',
  },
  ELDERLY_THUMB_PINCH: {
    bodyPart: 'hand',
    th: 'ยกมือขึ้นหน้ากล้อง ค่อยๆ แตะปลายนิ้วโป้งเข้ากับปลายนิ้วแต่ละนิ้ว ค้างไว้สักครู่แล้วกางออกครับ',
    en: 'Hold your hand in view, touch your thumb tip to each fingertip one by one, hold briefly, then open wide.',
    zh: '将手举至镜头前，用拇指尖依次轻触其余四指指尖，保持片刻后张开。',
  },
  ELDERLY_CLASPED_ARM_RAISE: {
    bodyPart: 'arm',
    th: 'ประสานนิ้วมือทั้งสองข้างเข้าด้วยกัน แล้วค่อยๆ ชูแขนขึ้นเหนือศีรษะพร้อมกัน ค้างไว้สักครู่แล้วค่อยๆ ลดลงครับ',
    en: 'Clasp both hands together, slowly raise both arms overhead together, hold briefly, then lower gently.',
    zh: '双手十指交叉握紧，缓慢平稳向上高举过头顶，保持片刻后放下。',
  },
  ELDERLY_CLASPED_FORWARD_PUSH: {
    bodyPart: 'arm',
    th: 'ประสานมือระดับหน้าอก แล้วค่อยๆ ดันเหยียดแขนตรงไปด้านหน้า ค้างไว้สักครู่แล้วดึงมือกลับมาที่อกครับ',
    en: 'Clasp both hands at chest level, push both arms straight forward, hold briefly, then bring them back to your chest.',
    zh: '双手胸前交叉握紧，向前伸直双臂推展，保持片刻后收回胸前。',
  },
  MOPH_NECK_TILT: {
    bodyPart: 'neck',
    th: 'นั่งหรือยืนหลังตรง ลดไหล่ลง ค่อยๆ เอียงศีรษะเข้าหาหัวไหล่ช้าๆ ค้างไว้สักครู่แล้วตั้งศีรษะกลับตรงครับ',
    en: 'Sit or stand upright with relaxed shoulders, slowly tilt your ear toward your shoulder, hold briefly, then return upright.',
    zh: '正坐或站直并放松双肩，缓慢将头部向肩侧轻柔倾斜，保持片刻后回正。',
  },
  MOPH_NECK_TURN: {
    bodyPart: 'neck',
    th: 'นั่งหรือยืนหลังตรง ค่อยๆ หันศีรษะมองด้านข้างช้าๆ ค้างไว้สักครู่แล้วหันกลับมาตรงกลางครับ',
    en: 'Sit or stand upright, slowly turn your head to look to the side, hold briefly, then return to center.',
    zh: '正坐或站直，缓慢向侧方转头，保持片刻后再缓慢转回正中。',
  },
  MOPH_SHOULDER_SHRUG_ROLL: {
    bodyPart: 'shoulder',
    th: 'ค่อยๆ ยกหัวไหล่ขึ้นช้าๆ ค้างไว้สักครู่ แล้วหมุนหัวไหล่ลงผ่อนคลายครับ',
    en: 'Slowly shrug your shoulders upward, hold briefly, then roll them back and down to relax.',
    zh: '缓慢向上耸肩，保持片刻后向后下沉环绕放松。',
  },
};

export function cleanSpokenExerciseName(rawName: string, lang: VoiceCoachLanguage): string {
  let clean = sanitizeSpeechText(rawName);
  // 1. Strip catalog prefixes like [ผู้สูงอายุ], [สธ. ผู้สูงอายุ], Elderly Care:, MOPH Elderly:, 老年康复训练：
  clean = clean
    .replace(/^\[[^\]]+\]\s*/g, '')
    .replace(/^(?:Elderly Care|MOPH Elderly)\s*:\s*/i, '')
    .replace(/^(?:老年康复训练|卫生部老年保健)\s*[：:]\s*/g, '');
  // 2. Strip parenthetical ADL sub-notes and side codes like (ฝึก...) / (R) / (L) / (Both) FIRST
  clean = clean
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/\s*（[^）]*）/g, '');
  // 3. Then strip trailing side tags ("— ข้างขวา", "- ข้างซ้าย", "— ทั้งสองข้าง") so side is never repeated twice
  clean = clean.replace(
    /\s*[—–-]\s*(?:ข้างขวา|ข้างซ้าย|ทั้งสองข้าง|ซ้าย|ขวา|Left|Right|Both|左侧|右侧|双侧)\s*$/i,
    '',
  );
  // 4. Replace '&' so TTS pronounces naturally
  if (lang === 'th') {
    clean = clean.replace(/\s*&\s*/g, 'และ');
  } else if (lang === 'en') {
    clean = clean.replace(/\s*&\s*/g, ' and ');
  } else {
    clean = clean.replace(/\s*&\s*/g, '与');
  }
  clean = clean.replace(/\s+/g, ' ').trim();
  if (!clean) {
    return lang === 'en' ? 'Physical Therapy Exercise' : lang === 'zh' ? '康复训练动作' : 'กายภาพบำบัด';
  }
  return clean;
}

export function formatBriefingSideLabel(
  side: ExerciseSideCode,
  bodyPart: ExerciseHowToEntry['bodyPart'],
  lang: VoiceCoachLanguage,
): string {
  if (lang === 'en') {
    if (bodyPart === 'neck') {
      return side === 'LEFT'
        ? 'the left side'
        : side === 'RIGHT'
          ? 'the right side'
          : 'both left and right sides';
    }
    if (bodyPart === 'hand') {
      return side === 'LEFT'
        ? 'your left hand'
        : side === 'RIGHT'
          ? 'your right hand'
          : 'both hands';
    }
    if (bodyPart === 'shoulder') {
      return side === 'LEFT'
        ? 'your left shoulder'
        : side === 'RIGHT'
          ? 'your right shoulder'
          : 'both shoulders';
    }
    return side === 'LEFT'
      ? 'your left arm'
      : side === 'RIGHT'
        ? 'your right arm'
        : 'both arms';
  }

  if (lang === 'zh') {
    if (bodyPart === 'neck') {
      return side === 'LEFT' ? '左侧' : side === 'RIGHT' ? '右侧' : '左右两侧';
    }
    if (bodyPart === 'hand') {
      return side === 'LEFT' ? '左手' : side === 'RIGHT' ? '右手' : '双手';
    }
    if (bodyPart === 'shoulder') {
      return side === 'LEFT' ? '左肩' : side === 'RIGHT' ? '右肩' : '双肩';
    }
    return side === 'LEFT' ? '左臂' : side === 'RIGHT' ? '右臂' : '双臂';
  }

  if (bodyPart === 'neck') {
    return side === 'LEFT'
      ? 'ด้านซ้าย'
      : side === 'RIGHT'
        ? 'ด้านขวา'
        : 'ทั้งด้านซ้ายและด้านขวา';
  }
  if (bodyPart === 'hand') {
    return side === 'LEFT' ? 'มือซ้าย' : side === 'RIGHT' ? 'มือขวา' : 'มือทั้งสองข้าง';
  }
  if (bodyPart === 'shoulder') {
    return side === 'LEFT' ? 'ไหล่ซ้าย' : side === 'RIGHT' ? 'ไหล่ขวา' : 'ไหล่ทั้งสองข้าง';
  }
  return side === 'LEFT' ? 'แขนซ้าย' : side === 'RIGHT' ? 'แขนขวา' : 'แขนทั้งสองข้าง';
}

function inferBodyPartFromJoint(targetJoint: string | undefined): ExerciseHowToEntry['bodyPart'] {
  const j = (targetJoint ?? '').toLowerCase();
  if (j.includes('neck') || j.includes('cervical')) return 'neck';
  if (j.includes('wrist') || j.includes('hand') || j.includes('finger')) return 'hand';
  return 'arm';
}

/**
 * Builds the ONLY spoken voice announcement allowed on the physical therapy screen:
 * strictly `[Exercise Name] + [Which Side] + [How To Perform]`, concise and polite (`ครับ`).
 */
export function buildRehabExerciseBriefing(
  exercise: Pick<
    ExercisePrescriptionOption,
    'exercise_id' | 'base_code' | 'catalog_exercise_id' | 'effective_code' | 'name_th' | 'name_en' | 'target_joint' | 'prescribed_side'
  >,
  sideOverride: ExerciseSideCode | null | undefined,
  lang: VoiceCoachLanguage = 'th',
): RehabExerciseBriefingContent {
  const parsed = parseExerciseCodeAndSide(
    exercise.effective_code || exercise.base_code || exercise.catalog_exercise_id || exercise.exercise_id,
    sideOverride ?? exercise.prescribed_side,
  );
  const baseCode = parsed.baseCode.toUpperCase();
  const side: ExerciseSideCode = sideOverride ?? parsed.side;
  const master = CLINICAL_MASTER_EXERCISE_MAP.get(baseCode);
  const howToEntry = EXERCISE_HOW_TO_BY_CODE[baseCode];
  const bodyPart = howToEntry?.bodyPart ?? inferBodyPartFromJoint(exercise.target_joint);

  const rawName =
    lang === 'en'
      ? master?.name.en || exercise.name_en || exercise.name_th
      : lang === 'zh'
        ? master?.name.cn || exercise.name_en || exercise.name_th
        : exercise.name_th || master?.name.th || exercise.name_en;

  const exerciseName = cleanSpokenExerciseName(rawName, lang);
  const sideLabel = formatBriefingSideLabel(side, bodyPart, lang);

  const fallbackHowToTh = sanitizeSpeechText(
    master?.instruction.th || 'ค่อยๆ เคลื่อนไหวช้าๆ ให้ถึงระดับเป้าหมาย ค้างไว้สักครู่แล้วค่อยๆ กลับสู่ท่าเริ่มต้นครับ',
  );
  const fallbackHowToEn = sanitizeSpeechText(
    master?.instruction.en || 'Move slowly to the target angle, hold briefly, then return gently to the starting position.',
  );
  const fallbackHowToZh = sanitizeSpeechText(
    master?.instruction.cn || '缓慢移动至目标角度，保持片刻后轻柔回到起始姿势。',
  );

  const rawHowTo = howToEntry
    ? howToEntry[lang]
    : lang === 'en'
      ? fallbackHowToEn
      : lang === 'zh'
        ? fallbackHowToZh
        : fallbackHowToTh;
  const howTo =
    lang === 'th' && rawHowTo && !rawHowTo.endsWith('ครับ')
      ? `${rawHowTo}ครับ`
      : rawHowTo;

  let spokenText: string;
  if (lang === 'en') {
    spokenText = `Exercise: ${exerciseName}. Use ${sideLabel}. ${howTo}`;
  } else if (lang === 'zh') {
    spokenText = `动作：${exerciseName}，请使用${sideLabel}。做法：${howTo}`;
  } else {
    const prefixedName = exerciseName.startsWith('ท่า') ? exerciseName : `ท่า${exerciseName}`;
    const sideClause =
      bodyPart === 'neck' ? `ทำ${sideLabel}` : `ทำด้วย${sideLabel}`;
    spokenText = `${prefixedName} ${sideClause} วิธีทำคือ ${howTo}`;
  }

  return {
    baseCode,
    side,
    lang,
    exerciseName,
    sideLabel,
    howTo,
    spokenText: sanitizeSpeechText(spokenText),
  };
}

/**
 * Computes a safe maximum watchdog duration so briefing speech can finish naturally
 * while guaranteeing the 3-second countdown is never stuck if browser audio fails to fire `onended`.
 */
export function computeRehabBriefingWatchdogMs(spokenText: string): number {
  const len = spokenText.trim().length;
  return Math.max(8500, Math.min(20000, len * 145 + 3200));
}

export function isRehabExerciseLockedByBriefing(phase: RehabBriefingPhase): boolean {
  return phase !== 'READY';
}

function pickPreferredFemaleSpeechVoice(
  voices: readonly SpeechSynthesisVoice[],
  bcp47: string,
): SpeechSynthesisVoice | null {
  if (!voices.length) return null;
  const targetPrefix = bcp47.toLowerCase().split('-')[0];
  const langMatches = voices.filter((v) => v.lang.toLowerCase().startsWith(targetPrefix));
  if (langMatches.length > 0) {
    const femalePreferred = langMatches.find((v) => {
      const n = v.name.toLowerCase();
      return (
        n.includes('premwadee') ||
        n.includes('achara') ||
        n.includes('kanya') ||
        n.includes('female') ||
        n.includes('aria') ||
        n.includes('xiaoxiao') ||
        n.includes('google')
      );
    });
    if (femalePreferred) return femalePreferred;
  }
  return pickSpeechVoice(voices, bcp47);
}

/**
 * Plays a single exercise briefing via same-origin `/api/tts` with Web Speech API fallback
 * (preferring natural Thai female voice), invoking `onComplete` exactly once after speech finishes.
 * Returns a cleanup stop handle that cancels active audio without invoking `onComplete`.
 */
export function playRehabBriefingSpeech(
  spokenText: string,
  lang: VoiceCoachLanguage,
  onComplete: () => void,
): () => void {
  const clean = sanitizeSpeechText(spokenText);
  if (!clean || typeof window === 'undefined') {
    onComplete();
    return () => {};
  }

  let disposed = false;
  let completed = false;
  let audioEl: HTMLAudioElement | null = null;
  let activeUtterance: SpeechSynthesisUtterance | null = null;
  let startDelayTimer: number | null = null;
  let watchdogTimer: number | null = null;

  const clearTimers = () => {
    if (startDelayTimer !== null) {
      window.clearTimeout(startDelayTimer);
      startDelayTimer = null;
    }
    if (watchdogTimer !== null) {
      window.clearTimeout(watchdogTimer);
      watchdogTimer = null;
    }
  };

  const stopMedia = () => {
    if (audioEl) {
      try {
        audioEl.onended = null;
        audioEl.onerror = null;
        audioEl.pause();
        audioEl.currentTime = 0;
        audioEl.src = '';
      } catch {
        // Ignore audio teardown errors
      }
      audioEl = null;
    }
    if (activeUtterance) {
      activeUtterance.onend = null;
      activeUtterance.onerror = null;
      activeUtterance = null;
    }
    cancelAllKioskVoiceSpeech();
  };

  const finishOnce = () => {
    if (disposed || completed) return;
    completed = true;
    clearTimers();
    onComplete();
  };

  const bcp47 = lang === 'en' ? 'en-US' : lang === 'zh' ? 'zh-CN' : 'th-TH';

  const speakWithWebSpeech = () => {
    if (disposed || completed) return;
    if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
      // No speech backend available — give a short reading pause before starting 3s countdown
      watchdogTimer = window.setTimeout(finishOnce, 2200);
      return;
    }
    try {
      const synth = window.speechSynthesis;
      if (synth.speaking || synth.pending) {
        synth.cancel();
      }
      if (synth.paused) {
        synth.resume();
      }
      const utter = new SpeechSynthesisUtterance(clean);
      const matched = pickSpeechVoice(synth.getVoices(), bcp47) ?? pickPreferredFemaleSpeechVoice(synth.getVoices(), bcp47);
      utter.lang = matched?.lang || bcp47;
      if (matched) utter.voice = matched;
      utter.rate = lang === 'th' ? 0.90 : 0.94;
      utter.pitch = 1.0;
      utter.volume = 1.0;
      activeUtterance = utter;
      const startedAtMs = Date.now();
      utter.onend = () => finishOnce();
      utter.onerror = () => {
        // If browser autoplay rejected Web Speech immediately (<350ms), keep briefing readable briefly before countdown
        const elapsed = Date.now() - startedAtMs;
        if (elapsed < 350) {
          clearTimers();
          watchdogTimer = window.setTimeout(finishOnce, 2200);
          return;
        }
        finishOnce();
      };
      clearTimers();
      watchdogTimer = window.setTimeout(finishOnce, computeRehabBriefingWatchdogMs(clean));
      synth.speak(utter);
    } catch {
      clearTimers();
      watchdogTimer = window.setTimeout(finishOnce, 2200);
    }
  };

  // Cancel any leftover audio from previous screens/exercises first, then begin after a brief settle tick
  cancelAllKioskVoiceSpeech();
  startDelayTimer = window.setTimeout(() => {
    startDelayTimer = null;
    if (disposed || completed) return;

    if (typeof Audio !== 'undefined') {
      try {
        const audio = new Audio();
        audio.preload = 'auto';
        audio.muted = false;
        audio.volume = 1.0;
        audio.playbackRate = lang === 'th' ? 0.93 : lang === 'zh' ? 0.95 : 0.96;
        const pitchAudio = audio as HTMLAudioElement & {
          preservesPitch?: boolean;
          webkitPreservesPitch?: boolean;
        };
        if ('preservesPitch' in pitchAudio) pitchAudio.preservesPitch = true;
        if ('webkitPreservesPitch' in pitchAudio) pitchAudio.webkitPreservesPitch = true;
        audioEl = audio;
        let fallbackStarted = false;
        const triggerFallbackOnce = () => {
          if (disposed || completed || fallbackStarted) return;
          fallbackStarted = true;
          clearTimers();
          if (audioEl === audio) {
            try {
              audio.onended = null;
              audio.onerror = null;
              audio.pause();
            } catch {
              // Ignore audio reset errors
            }
            audioEl = null;
          }
          speakWithWebSpeech();
        };

        audio.onended = () => finishOnce();
        audio.onerror = triggerFallbackOnce;
        audio.src = buildTtsProxyUrl(clean, lang);

        watchdogTimer = window.setTimeout(finishOnce, computeRehabBriefingWatchdogMs(clean));
        const playPromise = audio.play();
        if (playPromise && typeof playPromise.catch === 'function') {
          playPromise.catch(() => {
            triggerFallbackOnce();
          });
        }
        return;
      } catch {
        // Fall through to Web Speech API
      }
    }

    speakWithWebSpeech();
  }, 140);

  return () => {
    disposed = true;
    clearTimers();
    stopMedia();
  };
}

