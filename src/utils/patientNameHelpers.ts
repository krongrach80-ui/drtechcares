export type ThaiNamePrefix = 'นาย' | 'นางสาว' | 'นาง' | 'ด.ช.' | 'ด.ญ.' | '';

export type PatientGenderTh = 'ชาย' | 'หญิง' | 'อื่นๆ';

export interface ThaiNamePrefixOption {
  value: ThaiNamePrefix;
  label: string;
  subLabel: string;
  syncedGender: PatientGenderTh | null;
}

export const PATIENT_MIN_AGE = 1;
export const PATIENT_MAX_AGE = 120;
export const ELDERLY_MIN_AGE = 60;

export const THAI_NAME_PREFIX_OPTIONS: readonly ThaiNamePrefixOption[] = [
  { value: 'นาย', label: 'นาย', subLabel: 'ชาย', syncedGender: 'ชาย' },
  { value: 'นางสาว', label: 'นางสาว', subLabel: 'หญิง', syncedGender: 'หญิง' },
  { value: 'นาง', label: 'นาง', subLabel: 'หญิง', syncedGender: 'หญิง' },
  { value: 'ด.ช.', label: 'ด.ช.', subLabel: 'เด็กชาย', syncedGender: 'ชาย' },
  { value: 'ด.ญ.', label: 'ด.ญ.', subLabel: 'เด็กหญิง', syncedGender: 'หญิง' },
  { value: '', label: 'ไม่ระบุ', subLabel: 'กำหนดเอง', syncedGender: null },
] as const;

/** Elderly-only registration prefixes (excludes child prefixes ด.ช. / ด.ญ.). */
export const ELDERLY_THAI_NAME_PREFIX_OPTIONS: readonly ThaiNamePrefixOption[] =
  THAI_NAME_PREFIX_OPTIONS.filter((opt) => opt.value !== 'ด.ช.' && opt.value !== 'ด.ญ.');

export type ElderlyMusclePowerLevel = 1 | 2 | 3 | 4 | 5;

export interface ElderlyMusclePowerLevelSpec {
  level: ElderlyMusclePowerLevel;
  maxRomDeg: number;
  romRangeLabelTh: string;
  shortTitleTh: string;
  descTh: string;
}

/**
 * 5-Level Elderly Upper-Limb Muscle Power & Arm Elevation Scale.
 * Level 5 (top level) = 180 deg full arm elevation range.
 */
export const ELDERLY_MUSCLE_POWER_5_LEVELS: readonly ElderlyMusclePowerLevelSpec[] = [
  {
    level: 1,
    maxRomDeg: 60,
    romRangeLabelTh: '0°–60°',
    shortTitleTh: 'เริ่มต้น (ประคองช่วยขยับ)',
    descTh: 'ยกแขนเองได้น้อยหรือเกร็งกล้ามเนื้อได้เล็กน้อย ควรฝึกแบบช่วยประคองในระยะปลอดภัยไม่เกิน 60°',
  },
  {
    level: 2,
    maxRomDeg: 90,
    romRangeLabelTh: '61°–90°',
    shortTitleTh: 'พอใช้ (ระดับหัวไหล่)',
    descTh: 'ยกแขนในแนวราบหรือขึ้นได้ประมาณระดับหัวไหล่ (90°) เริ่มฝึกขยับข้อไหล่และข้อศอกได้เอง',
  },
  {
    level: 3,
    maxRomDeg: 120,
    romRangeLabelTh: '91°–120°',
    shortTitleTh: 'ปานกลาง (ต้านแรงโน้มถ่วง)',
    descTh: 'ยกแขนต้านแรงโน้มถ่วงได้เหนือระดับหัวไหล่ (120°) ทำกิจวัตรพื้นฐาน เช่น ทานอาหาร ล้างหน้าได้',
  },
  {
    level: 4,
    maxRomDeg: 150,
    romRangeLabelTh: '121°–150°',
    shortTitleTh: 'ดี (ยกสูงและคุมจังหวะได้)',
    descTh: 'ยกแขนสูงต้านแรงเบาได้ดี (150°) เอื้อมหยิบของบนชั้น หวีผม และใส่เสื้อผ้าได้ด้วยตนเอง',
  },
  {
    level: 5,
    maxRomDeg: 180,
    romRangeLabelTh: '151°–180°',
    shortTitleTh: 'ดีเยี่ยม (เต็มช่วง 180°)',
    descTh: 'กำลังกล้ามเนื้อผู้สูงอายุแข็งแรงสมบูรณ์ ยกแขนเหยียดตรงเหนือศีรษะได้เต็มช่วงสูงสุด 180 องศา',
  },
] as const;

export function clampElderlyMusclePowerLevel(level: number): ElderlyMusclePowerLevel {
  if (!Number.isFinite(level)) return 3;
  const rounded = Math.round(level);
  return Math.max(1, Math.min(5, rounded)) as ElderlyMusclePowerLevel;
}

export function getElderlyMusclePowerSpec(level: number): ElderlyMusclePowerLevelSpec {
  const safe = clampElderlyMusclePowerLevel(level);
  return ELDERLY_MUSCLE_POWER_5_LEVELS[safe - 1];
}

export function deriveElderlyMusclePowerLevelFromRom(romDeg: number): ElderlyMusclePowerLevel {
  if (!Number.isFinite(romDeg) || romDeg <= 60) return 1;
  if (romDeg <= 90) return 2;
  if (romDeg <= 120) return 3;
  if (romDeg <= 150) return 4;
  return 5;
}

export const PATIENT_GENDER_OPTIONS: ReadonlyArray<{
  value: PatientGenderTh;
  label: string;
  enLabel: string;
}> = [
  { value: 'ชาย', label: 'ชาย', enLabel: 'Male' },
  { value: 'หญิง', label: 'หญิง', enLabel: 'Female' },
  { value: 'อื่นๆ', label: 'อื่นๆ', enLabel: 'Other' },
];

export const QUICK_CHIEF_COMPLAINT_PRESETS: readonly string[] = [
  'ยกแขนไม่สุด / ข้อไหล่ติดขัด',
  'ปวดหัวไหล่เวลาใส่เสื้อหรือหวีผม',
  'แขนอ่อนแรง / หยิบจับของไม่ถนัด',
  'ปวดตึงคอ-บ่าเรื้อรัง',
  'ฝึกเสริมกำลังแขนและข้อต่อผู้สูงอายุ',
] as const;

export const QUICK_CC_DURATION_PRESETS: readonly string[] = [
  'น้อยกว่า 1 สัปดาห์',
  '1–4 สัปดาห์',
  '1–3 เดือน',
  '3–6 เดือน',
  'มากกว่า 6 เดือน (เรื้อรัง)',
] as const;

export const QUICK_CLINICAL_DIAGNOSIS_PRESETS: readonly string[] = [
  'ข้อไหล่ติดผู้สูงอายุ (Frozen Shoulder)',
  'เอ็นข้อไหล่อักเสบ (Rotator Cuff Tendinitis)',
  'กล้ามเนื้อแขนอ่อนแรงผู้สูงอายุ',
  'ปวดคอ-บ่า และข้อเสื่อมผู้สูงอายุ',
  'ส่งเสริมสมรรถภาพข้อต่อผู้สูงอายุ',
] as const;

export const QUICK_SURGICAL_HISTORY_PRESETS: readonly string[] = [
  'เปลี่ยนข้อเข่าเทียม',
  'เปลี่ยนข้อสะโพกเทียม',
  'เปลี่ยนข้อไหล่เทียม',
  'ผ่าตัดซ่อมเอ็นข้อไหล่',
  'ผ่าตัดดามเหล็กกระดูกแขน / ไหปลาร้า',
  'ผ่าตัดกระดูกสันหลัง / คอ',
  'ผ่าตัดหัวใจ / ใส่เครื่องกระตุ้นหัวใจ',
] as const;

export const QUICK_HISTORY_TAKING_PRESETS: readonly string[] = [
  'แข็งแรงดี ไม่มีโรคประจำตัว',
  'ความดันโลหิตสูง',
  'เบาหวาน',
  'ปวดข้อ / ข้อเข่าเสื่อม',
  'เคยหกล้มในรอบ 6 เดือน',
  'ใช้ยาประจำต่อเนื่อง',
] as const;

export const QUICK_EMERGENCY_RELATION_PRESETS: readonly string[] = [
  'บุตร',
  'คู่สมรส',
  'พี่น้อง',
  'ผู้ดูแล',
] as const;

interface PrefixMatchRule {
  canonical: Exclude<ThaiNamePrefix, ''>;
  pattern: RegExp;
}

// Longest / most specific prefixes MUST appear before shorter ones (e.g. นางสาว before นาง).
const PREFIX_MATCH_RULES: readonly PrefixMatchRule[] = [
  { canonical: 'นางสาว', pattern: /^(?:นางสาว|น\.ส\.)\s*/u },
  { canonical: 'ด.ช.', pattern: /^(?:ด\.ช\.|เด็กชาย)\s*/u },
  { canonical: 'ด.ญ.', pattern: /^(?:ด\.ญ\.|เด็กหญิง)\s*/u },
  { canonical: 'นาย', pattern: /^นาย\s*/u },
  { canonical: 'นาง', pattern: /^นาง\s*/u },
];

function stripDuplicateLeadingPrefix(rawFirstName: string, activePrefix: ThaiNamePrefix): string {
  const trimmed = rawFirstName.trim();
  if (!trimmed || !activePrefix) return trimmed;
  for (const rule of PREFIX_MATCH_RULES) {
    if (rule.pattern.test(trimmed)) {
      const stripped = trimmed.replace(rule.pattern, '').trim();
      if (stripped.length > 0) {
        return stripped;
      }
    }
  }
  return trimmed;
}

function isThaiCharacterStart(text: string): boolean {
  return /^[\u0E00-\u0E7F]/.test(text);
}

/**
 * Composes canonical Thai hospital full name from separate prefix, first name, and last name.
 * - Attaches 'นาย', 'นาง', 'นางสาว' directly before Thai first names (e.g., "นายธนกร รุ่งเรือง").
 * - Adds a single space after 'ด.ช.' / 'ด.ญ.' or before Latin names (e.g., "ด.ช. ภูผา ใจดี").
 * - Deduplicates if the operator accidentally typed the title inside `firstName`.
 */
export function composeThaiFullName(
  prefix: ThaiNamePrefix,
  firstName: string,
  lastName: string,
): string {
  const cleanFirst = stripDuplicateLeadingPrefix(firstName, prefix).replace(/\s+/g, ' ');
  const cleanLast = lastName.trim().replace(/\s+/g, ' ');

  if (!cleanFirst && !cleanLast) {
    return '';
  }

  let givenPart = cleanFirst;
  if (prefix) {
    if (cleanFirst) {
      const needsSpace = prefix.endsWith('.') || !isThaiCharacterStart(cleanFirst);
      givenPart = needsSpace ? `${prefix} ${cleanFirst}` : `${prefix}${cleanFirst}`;
    } else {
      givenPart = prefix;
    }
  }

  if (givenPart && cleanLast) {
    return `${givenPart} ${cleanLast}`;
  }
  return givenPart || cleanLast;
}

export interface SplitThaiNameResult {
  prefix: ThaiNamePrefix;
  firstName: string;
  lastName: string;
}

/**
 * Splits a stored Thai full name back into `{ prefix, firstName, lastName }`
 * so editing or re-enrolling an existing patient pre-fills all three fields accurately.
 */
export function splitThaiFullName(fullName: string): SplitThaiNameResult {
  const normalized = fullName.trim().replace(/\s+/g, ' ');
  if (!normalized) {
    return { prefix: 'นาย', firstName: '', lastName: '' };
  }

  let prefix: ThaiNamePrefix = '';
  let remainder = normalized;

  for (const rule of PREFIX_MATCH_RULES) {
    if (rule.pattern.test(remainder)) {
      const candidate = remainder.replace(rule.pattern, '').trim();
      if (candidate.length > 0) {
        prefix = rule.canonical;
        remainder = candidate;
      }
      break;
    }
  }

  const tokens = remainder.split(' ').filter(Boolean);
  if (tokens.length === 0) {
    return { prefix, firstName: '', lastName: '' };
  }
  if (tokens.length === 1) {
    return { prefix, firstName: tokens[0], lastName: '' };
  }
  return {
    prefix,
    firstName: tokens[0],
    lastName: tokens.slice(1).join(' '),
  };
}

/**
 * Resolves the synchronized gender when the operator selects a Thai title prefix.
 */
export function resolveGenderForPrefix(
  prefix: ThaiNamePrefix,
  currentGender: PatientGenderTh,
): PatientGenderTh {
  const option = THAI_NAME_PREFIX_OPTIONS.find((item) => item.value === prefix);
  return option?.syncedGender ?? currentGender;
}

/**
 * Resolves the synchronized Thai title prefix when the operator manually changes gender.
 * Keeps `'ไม่ระบุ'` (`''`) untouched when toggling between `'ชาย'` and `'หญิง'` so custom names stay intact.
 */
export function resolvePrefixForGender(
  gender: PatientGenderTh,
  currentPrefix: ThaiNamePrefix,
): ThaiNamePrefix {
  if (gender === 'อื่นๆ') {
    return '';
  }
  if (gender === 'ชาย') {
    if (currentPrefix === 'ด.ญ.') return 'ด.ช.';
    if (currentPrefix === 'นาง' || currentPrefix === 'นางสาว') return 'นาย';
    return currentPrefix;
  }
  if (currentPrefix === 'ด.ช.') return 'ด.ญ.';
  if (currentPrefix === 'นาย') return 'นางสาว';
  return currentPrefix;
}

export interface EnrollmentReadinessInput {
  hn: string;
  firstName: string;
  lastName: string;
  birthDate: string;
  age: number;
  phone: string;
  clinicalDiagnosis: string;
  emergencyName: string;
  pdpaAccepted: boolean;
}

export interface EnrollmentReadinessSummary {
  percent: number;
  readyForFaceScan: boolean;
  completedRequired: number;
  totalRequired: number;
  bonusCompleted: number;
  bonusTotal: number;
  checks: {
    hasHn: boolean;
    hasFirstName: boolean;
    hasLastName: boolean;
    hasValidAge: boolean;
    hasPdpa: boolean;
    hasBirthDate: boolean;
    hasFullPhone: boolean;
    hasDiagnosis: boolean;
    hasEmergency: boolean;
  };
}

/**
 * Computes live Step 1 gamified readiness progress bar and checklist badges.
 */
export function computeEnrollmentReadiness(
  input: EnrollmentReadinessInput,
): EnrollmentReadinessSummary {
  const hasHn = input.hn.trim().length >= 3;
  const hasFirstName = input.firstName.trim().length > 0;
  const hasLastName = input.lastName.trim().length > 0;
  const hasValidAge =
    Number.isFinite(input.age) && input.age >= PATIENT_MIN_AGE && input.age <= PATIENT_MAX_AGE;
  const hasPdpa = Boolean(input.pdpaAccepted);

  const hasBirthDate = Boolean(input.birthDate.trim());
  const hasFullPhone = input.phone.replace(/\D/g, '').length === 10;
  const hasDiagnosis = input.clinicalDiagnosis.trim().length > 0;
  const hasEmergency = input.emergencyName.trim().length > 0;

  const requiredFlags = [hasHn, hasFirstName, hasLastName, hasValidAge, hasPdpa];
  const completedRequired = requiredFlags.filter(Boolean).length;
  const totalRequired = requiredFlags.length;

  const bonusFlags = [hasBirthDate, hasFullPhone, hasDiagnosis, hasEmergency];
  const bonusCompleted = bonusFlags.filter(Boolean).length;
  const bonusTotal = bonusFlags.length;

  // Required items account for 80% of the readiness bar, optional enrichment items up to +20%.
  // When all required items are complete, the CTA unlocks immediately even if optional items are blank.
  const requiredPct = (completedRequired / totalRequired) * 80;
  const bonusPct = (bonusCompleted / bonusTotal) * 20;
  const percent = Math.round(requiredPct + bonusPct);

  return {
    percent,
    readyForFaceScan: hasFirstName && hasLastName && hasPdpa,
    completedRequired,
    totalRequired,
    bonusCompleted,
    bonusTotal,
    checks: {
      hasHn,
      hasFirstName,
      hasLastName,
      hasValidAge,
      hasPdpa,
      hasBirthDate,
      hasFullPhone,
      hasDiagnosis,
      hasEmergency,
    },
  };
}

export interface RandomEnrollmentFormData {
  hn: string;
  namePrefix: ThaiNamePrefix;
  firstName: string;
  lastName: string;
  birthDate: string;
  age: number;
  gender: PatientGenderTh;
  phone: string;
  pinCode: string;
  hasSurgicalHistory: boolean;
  selectedSurgeries: string[];
  surgicalHistory: string;
  historyTaking: string;
  underlyingDiseases: string;
  allergies: string;
  contraindications: string;
  doctorNotes: string;
  emergencyName: string;
  emergencyRelation: string;
  emergencyPhone: string;
  pdpaAccepted: boolean;
}

const RANDOM_THAI_MALE_FIRST_NAMES = [
  'สมศักดิ์',
  'ประเสริฐ',
  'วิชัย',
  'สุชาติ',
  'สมบัติ',
  'ธนกร',
  'เกรียงไกร',
  'มนูญ',
  'ณรงค์',
  'บุญมี',
  'พิเชษฐ์',
  'สุรพล',
] as const;

const RANDOM_THAI_FEMALE_FIRST_NAMES = [
  'สมศรี',
  'สุภาพร',
  'วรรณา',
  'กานดา',
  'มาลี',
  'นิตยา',
  'พรทิพย์',
  'อรุณี',
  'รัตนา',
  'ปราณี',
  'ศิริพร',
  'จันทรา',
] as const;

const RANDOM_THAI_LAST_NAMES = [
  'สุขใจ',
  'รุ่งเรือง',
  'ใจดี',
  'แสงทอง',
  'มีสุข',
  'วัฒนากูล',
  'ศรีสมบูรณ์',
  'เจริญสุข',
  'พงศ์ไพบูลย์',
  'ทองดี',
  'แก้วมณี',
  'อินทร์แปลง',
] as const;

const RANDOM_EMERGENCY_FIRST_NAMES = [
  'นภา',
  'กิตติ',
  'ปิยะ',
  'ชุติมา',
  'เอกชัย',
  'สุนิสา',
  'ธนา',
  'พิมพ์ชนก',
] as const;

const RANDOM_HISTORY_TAKING_NOTES = [
  'มีอาการไหล่ตึงเวลาเอื้อมหยิบของสูงและสวมเสื้อ เดินและทำกิจวัตรประจำวันเองได้ ไม่มีประวัติหกล้มใน 6 เดือนที่ผ่านมา',
  'กล้ามเนื้อแขนและหัวไหล่อ่อนแรงเล็กน้อยตามวัย รับประทานยาความดันประจำสม่ำเสมอ ต้องการฟื้นฟูพิสัยข้อไหล่และข้อศอก',
  'ปวดตึงคอบ่าและสะบักช่วงเช้า นอนหลับได้ดี ไม่มีอาการเวียนศีรษะ พร้อมฝึกกายภาพร่วมกับมินิเกมฝึกสมอง',
  'ฟื้นฟูสมรรถภาพแขนและมือหลังพักฟื้น สามารถนั่งทรงตัวมั่นคงได้ดี ไม่มีอาการชาปลายมือปลายเท้า',
  'ฝึกเพิ่มความแข็งแรงข้อไหล่และข้อมือเพื่อช่วยหยิบจับสิ่งของและรับประทานอาหารได้คล่องขึ้น',
] as const;

const RANDOM_UNDERLYING_DISEASES = [
  'ความดันโลหิตสูง (ควบคุมด้วยยาได้ดี)',
  'เบาหวานชนิดที่ 2 และไขมันในเลือดสูง',
  'ข้อเสื่อมตามวัย ไม่มีโรคหัวใจ',
  'ไขมันในเลือดสูงเล็กน้อย',
  '-',
] as const;

const RANDOM_ALLERGIES = [
  'ไม่พบประวัติแพ้ยาและแพ้อาหาร',
  'ไม่แพ้ยา / แพ้อาหารทะเลเล็กน้อย',
  'แพ้ยากลุ่มเพนิซิลลิน (Penicillin)',
  'ไม่พบประวัติแพ้ยา',
] as const;

const RANDOM_CONTRAINDICATIONS = [
  'หลีกเลี่ยงการกระชากแขนเร็ว ให้ขยับช้าๆ ในช่วงที่ไม่เจ็บ',
  'หากมีอาการปวดไหล่ระดับ > 5/10 หรือเวียนศีรษะ ให้หยุดพักทันที',
  'ไม่กลั้นหายใจขณะยกแขน ผ่อนคลายหัวไหล่ไม่เกร็งคอบ่า',
  'ไม่มีข้อห้ามเฉพาะ สามารถฝึกตามโปรแกรมมาตรฐานได้',
] as const;

const RANDOM_DOCTOR_NOTES = [
  'แนะนำฝึกยกแขนและกางแขนร่วมกับมินิเกมฝึกสมองสัปดาห์ละ 3 วัน',
  'ติดตามมุมองศาข้อไหล่ (ROM) และคะแนน 0-6 ทุกครั้งที่มาคลินิก',
  'เน้นยืดเหยียดช้าๆ ค้างท่าตามจังหวะเพื่อลดอาการไหล่ติด',
  'ผู้ป่วยให้ความร่วมมือดี เหมาะกับการฝึกผ่านตู้ Kiosk อัจฉริยะ',
] as const;

const RANDOM_SURGERY_SIDE_DETAILS = [
  'ข้างขวา เมื่อปี พ.ศ. 2566 แผลหายสนิทแล้ว',
  'ข้างซ้าย เมื่อปี พ.ศ. 2567 แพทย์อนุญาตให้ทำกายภาพได้เต็มที่',
  'เมื่อ 2 ปีก่อน ไม่มีภาวะแทรกซ้อนหลังผ่าตัด',
] as const;

function pickRandomItem<T>(items: readonly T[], rng: () => number, avoid?: T): T {
  if (items.length <= 1) return items[0];
  const pool = avoid !== undefined ? items.filter((item) => item !== avoid) : items;
  const activePool = pool.length > 0 ? pool : items;
  return activePool[Math.floor(rng() * activePool.length) % activePool.length];
}

function generateRandomThaiPhone(rng: () => number, avoid?: string): string {
  const prefixes = ['081', '082', '084', '085', '086', '089', '091', '092', '095', '061', '063'];
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const prefix = prefixes[Math.floor(rng() * prefixes.length) % prefixes.length];
    let tail = '';
    for (let i = 0; i < 7; i += 1) {
      tail += String(Math.floor(rng() * 10) % 10);
    }
    const candidate = `${prefix}${tail}`;
    if (candidate !== avoid) return candidate;
  }
  return '0891234567';
}

/**
 * Generates a realistic, internally consistent Thai patient registration dataset
 * covering every field in Step 1 (identity, synced DOB/age/gender/prefix, medical history,
 * optional surgical history, emergency contact, and backup PIN) for instant re-randomization.
 */
export function generateRandomEnrollmentFormData(options?: {
  previousHn?: string;
  previousFirstName?: string;
  hasSurgicalHistory?: boolean;
  referenceDate?: Date;
  rng?: () => number;
}): RandomEnrollmentFormData {
  const rng = options?.rng ?? Math.random;
  const ref = options?.referenceDate ?? new Date();

  let hn = `HN-${Math.floor(100000 + rng() * 899999)}`;
  if (options?.previousHn && hn === options.previousHn) {
    hn = `HN-${Math.floor(100000 + ((rng() + 0.37) % 1) * 899999)}`;
  }

  const isFemale = rng() >= 0.5;
  const age = Math.min(PATIENT_MAX_AGE, Math.max(PATIENT_MIN_AGE, 38 + Math.floor(rng() * 44)));
  const gender: PatientGenderTh = isFemale ? 'หญิง' : 'ชาย';
  const namePrefix: ThaiNamePrefix = isFemale
    ? age >= 55 && rng() >= 0.35
      ? 'นาง'
      : 'นางสาว'
    : 'นาย';

  const firstNamePool = isFemale ? RANDOM_THAI_FEMALE_FIRST_NAMES : RANDOM_THAI_MALE_FIRST_NAMES;
  const firstName = pickRandomItem(firstNamePool, rng, options?.previousFirstName);
  const lastName = pickRandomItem(RANDOM_THAI_LAST_NAMES, rng);

  // Build exact DOB matching `age` relative to `referenceDate`
  const birthYear = ref.getFullYear() - age;
  const birthMonth = Math.max(1, Math.min(12, 1 + Math.floor(rng() * 12)));
  const safeMaxDay = Math.min(28, new Date(birthYear, birthMonth, 0).getDate());
  const birthDay = Math.max(1, Math.min(safeMaxDay, 1 + Math.floor(rng() * safeMaxDay)));
  let adjustedBirthYear = birthYear;
  const hadBirthdayThisYear =
    ref.getMonth() + 1 > birthMonth ||
    (ref.getMonth() + 1 === birthMonth && ref.getDate() >= birthDay);
  if (!hadBirthdayThisYear) {
    adjustedBirthYear -= 1;
  }
  const birthDate = `${adjustedBirthYear}-${String(birthMonth).padStart(2, '0')}-${String(birthDay).padStart(2, '0')}`;

  const phone = generateRandomThaiPhone(rng);
  const pinCode = String(1000 + (Math.floor(rng() * 9000) % 9000));

  // Preserve caller's surgical-history expansion state (default false) so clicking "สุ่มใหม่ทั้งหมด"
  // never unexpectedly opens/closes the 180px surgical box and shifts the modal layout.
  const hasSurgicalHistory = Boolean(options?.hasSurgicalHistory);
  const selectedSurgeries = hasSurgicalHistory
    ? [pickRandomItem(QUICK_SURGICAL_HISTORY_PRESETS, rng)]
    : [];
  const surgicalHistory = hasSurgicalHistory
    ? pickRandomItem(RANDOM_SURGERY_SIDE_DETAILS, rng)
    : '';

  const historyTaking = pickRandomItem(RANDOM_HISTORY_TAKING_NOTES, rng);
  const underlyingDiseases = pickRandomItem(RANDOM_UNDERLYING_DISEASES, rng);
  const allergies = pickRandomItem(RANDOM_ALLERGIES, rng);
  const contraindications = pickRandomItem(RANDOM_CONTRAINDICATIONS, rng);
  const doctorNotes = pickRandomItem(RANDOM_DOCTOR_NOTES, rng);

  const emergencyRelation = pickRandomItem(QUICK_EMERGENCY_RELATION_PRESETS, rng);
  const emergencyFirst = pickRandomItem(RANDOM_EMERGENCY_FIRST_NAMES, rng);
  const emergencyLast =
    emergencyRelation === 'ผู้ดูแล'
      ? pickRandomItem(RANDOM_THAI_LAST_NAMES, rng, lastName)
      : lastName;
  const emergencyName = `${emergencyFirst} ${emergencyLast}`;
  const emergencyPhone = generateRandomThaiPhone(rng, phone);

  return {
    hn,
    namePrefix,
    firstName,
    lastName,
    birthDate,
    age,
    gender,
    phone,
    pinCode,
    hasSurgicalHistory,
    selectedSurgeries,
    surgicalHistory,
    historyTaking,
    underlyingDiseases,
    allergies,
    contraindications,
    doctorNotes,
    emergencyName,
    emergencyRelation,
    emergencyPhone,
    pdpaAccepted: true,
  };
}


