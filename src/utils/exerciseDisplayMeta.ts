import type { ClinicalLang } from '@drtechcares/clinical-i18n';
import type { ManagedExerciseRecord } from '@drtechcares/api-client';

export type ExerciseBodyPartFilter = 'all' | 'shoulder' | 'elbow' | 'wrist' | 'neck_trunk';

export interface ParsedExerciseDisplayMeta {
  prefix: string | null;
  title: string;
  goal: string;
  bodyPart: Exclude<ExerciseBodyPartFilter, 'all'>;
  bodyPartLabel: Record<ClinicalLang, string>;
  sideLabel: 'L/R' | 'L+R';
}

export const BODY_PART_LABELS: Record<ExerciseBodyPartFilter, Record<ClinicalLang, string>> = {
  all: { th: 'ทั้งหมด', en: 'All', cn: '全部' },
  shoulder: { th: 'ข้อไหล่', en: 'Shoulder', cn: '肩关节' },
  elbow: { th: 'ข้อศอก & แขน', en: 'Elbow & Arm', cn: '肘部与手臂' },
  wrist: { th: 'ข้อมือ & นิ้วมือ', en: 'Wrist & Fingers', cn: '手腕与手指' },
  neck_trunk: { th: 'คอ บ่า & ลำตัว', en: 'Neck & Trunk', cn: '颈肩与躯干' },
};

export const BODY_PART_FILTER_ORDER: readonly ExerciseBodyPartFilter[] = [
  'all',
  'shoulder',
  'elbow',
  'wrist',
  'neck_trunk',
];

export function resolveExerciseBodyPartGroup(
  ex: Pick<ManagedExerciseRecord, 'code' | 'category' | 'detection'>,
): Exclude<ExerciseBodyPartFilter, 'all'> {
  const codeUp = (ex.code || '').toUpperCase();
  const joint = ex.detection?.jointGroup;
  if (ex.category === 'neck_trunk' || joint === 'neck' || codeUp.startsWith('MOPH_')) {
    return 'neck_trunk';
  }
  if (joint === 'wrist' || ex.detection?.mode === 'wrist_finger') {
    return 'wrist';
  }
  if (joint === 'elbow' || codeUp.includes('ELB') || codeUp.includes('FORWARD_PUSH')) {
    return 'elbow';
  }
  return 'shoulder';
}

export function resolveExerciseSideLabel(
  ex: Pick<ManagedExerciseRecord, 'code' | 'detection'>,
): 'L/R' | 'L+R' {
  if (
    ex.detection?.side === 'both' ||
    ex.code === 'ELDERLY_CLASPED_ARM_RAISE' ||
    ex.code === 'ELDERLY_CLASPED_FORWARD_PUSH' ||
    ex.code === 'MOPH_NECK_TURN' ||
    ex.code === 'MOPH_NECK_TILT' ||
    ex.code === 'MOPH_SHOULDER_SHRUG_ROLL'
  ) {
    return 'L+R';
  }
  return 'L/R';
}

/**
 * Splits canonical exercise strings such as:
 *   "[ผู้สูงอายุ] ยกแขนไปด้านหน้า (ฝึกเอื้อมหยิบของ/สวมเสื้อ)"
 * into clean display parts:
 *   prefix: "[ผู้สูงอายุ]"
 *   title:  "ยกแขนไปด้านหน้า"
 *   goal:   "ฝึกเอื้อมหยิบของ/สวมเสื้อ"
 */
export function parseExerciseDisplayMeta(
  ex: ManagedExerciseRecord,
  lang: ClinicalLang,
): ParsedExerciseDisplayMeta {
  const rawName = (ex.name?.[lang] || ex.name?.th || ex.code || '').trim();
  const rawInstruction = (ex.instruction?.[lang] || ex.instruction?.th || '').trim();

  let prefix: string | null = null;
  let remainder = rawName;

  const bracketMatch = /^(\[[^\]]+\])\s*(.+)$/.exec(remainder);
  if (bracketMatch) {
    prefix = bracketMatch[1].trim();
    remainder = bracketMatch[2].trim();
  }

  let title = remainder;
  let goal = rawInstruction;

  const parenMatch = /^(.+?)\s*\(([^()]+)\)\s*$/.exec(remainder);
  if (parenMatch) {
    title = parenMatch[1].trim();
    goal = parenMatch[2].trim();
  } else {
    const cnParenMatch = /^(.+?)\s*（([^（）]+)）\s*$/.exec(remainder);
    if (cnParenMatch) {
      title = cnParenMatch[1].trim();
      goal = cnParenMatch[2].trim();
    }
  }

  if (!goal) {
    goal =
      lang === 'en'
        ? 'Follow clinical posture guidance'
        : lang === 'cn'
          ? '按康复师指导进行训练'
          : 'ฝึกตามคำแนะนำนักกายภาพบำบัด';
  }

  const bodyPart = resolveExerciseBodyPartGroup(ex);

  return {
    prefix,
    title: title || rawName,
    goal,
    bodyPart,
    bodyPartLabel: BODY_PART_LABELS[bodyPart],
    sideLabel: resolveExerciseSideLabel(ex),
  };
}

