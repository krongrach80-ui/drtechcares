import React, { useMemo, useState } from 'react';
import type { ClinicalLang } from '@drtechcares/clinical-i18n';
import type {
  ManagedExerciseRecord,
  ModpackRecord,
  SystemSettingsRecord,
} from '@drtechcares/api-client';
import type { BodySide, ExerciseConfig } from '@drtechcares/pose-engine';
import {
  Activity,
  ClipboardList,
  Gamepad2,
  Info,
  Lock,
  Play,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';

export type ExerciseBodyPartFilter = 'all' | 'shoulder' | 'elbow' | 'wrist' | 'neck_trunk';

export interface ParsedExerciseDisplayMeta {
  prefix: string | null;
  title: string;
  goal: string;
  bodyPart: Exclude<ExerciseBodyPartFilter, 'all'>;
  bodyPartLabel: Record<ClinicalLang, string>;
  sideLabel: 'L/R' | 'L+R';
}

const BODY_PART_LABELS: Record<ExerciseBodyPartFilter, Record<ClinicalLang, string>> = {
  all: { th: 'ทั้งหมด', en: 'All', cn: '全部' },
  shoulder: { th: 'ข้อไหล่', en: 'Shoulder', cn: '肩关节' },
  elbow: { th: 'ข้อศอก & แขน', en: 'Elbow & Arm', cn: '肘部与手臂' },
  wrist: { th: 'ข้อมือ & นิ้วมือ', en: 'Wrist & Fingers', cn: '手腕与手指' },
  neck_trunk: { th: 'คอ บ่า & ลำตัว', en: 'Neck & Trunk', cn: '颈肩与躯干' },
};

const BODY_PART_FILTER_ORDER: readonly ExerciseBodyPartFilter[] = [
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
 * into clean display parts matching the clinical library card layout:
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

export interface ExercisesAndModpacksWorkspaceProps {
  lang: ClinicalLang;
  isAdmin: boolean;
  currentUserId: string;
  submitting: boolean;
  systemSettings: SystemSettingsRecord;
  exercises: ManagedExerciseRecord[];
  modpacks: ModpackRecord[];
  onToggleAiPose: () => Promise<void>;
  onLaunchPoseTest: (exerciseCode?: string) => void;
  onOpenCardGame: () => void;
  onSyncCanonicalExercises: () => Promise<void>;
  onCreateExercise: (payload: {
    code: string;
    nameTh: string;
    instructionTh: string;
    category: ExerciseConfig['category'];
    defaultSide: BodySide | 'both';
    jointGroup: 'shoulder' | 'elbow' | 'wrist' | 'neck';
  }) => Promise<boolean>;
  onDeleteExercise: (ex: ManagedExerciseRecord) => Promise<void>;
  onCreateModpack: (payload: {
    name: string;
    category: string;
    questionCount: number;
  }) => Promise<boolean>;
  onDeleteModpack: (modpack: ModpackRecord) => Promise<void>;
}

export const ExercisesAndModpacksWorkspace: React.FC<ExercisesAndModpacksWorkspaceProps> = ({
  lang,
  isAdmin,
  currentUserId,
  submitting,
  systemSettings,
  exercises,
  modpacks,
  onToggleAiPose,
  onLaunchPoseTest,
  onOpenCardGame,
  onSyncCanonicalExercises,
  onCreateExercise,
  onDeleteExercise,
  onCreateModpack,
  onDeleteModpack,
}) => {
  const [subTab, setSubTab] = useState<'exercises' | 'modpacks'>('exercises');
  const [exerciseSearch, setExerciseSearch] = useState('');
  const [bodyPartFilter, setBodyPartFilter] = useState<ExerciseBodyPartFilter>('all');

  const [modpackSearch, setModpackSearch] = useState('');
  const [modpackCategoryFilter, setModpackCategoryFilter] = useState<string>('all');

  // Clean creation modals
  const [addExerciseModalOpen, setAddExerciseModalOpen] = useState(false);
  const [exCode, setExCode] = useState('');
  const [exNameTh, setExNameTh] = useState('');
  const [exInstructionTh, setExInstructionTh] = useState('');
  const [exBodyPart, setExBodyPart] = useState<Exclude<ExerciseBodyPartFilter, 'all'>>('shoulder');
  const [exDefaultSide, setExDefaultSide] = useState<BodySide | 'both'>('right');

  const [addModpackModalOpen, setAddModpackModalOpen] = useState(false);
  const [mpName, setMpName] = useState('');
  const [mpCategory, setMpCategory] = useState('ผลไม้');
  const [mpQuestionCount, setMpQuestionCount] = useState(10);

  const enrichedExercises = useMemo(
    () =>
      exercises.map((ex, idx) => ({
        ex,
        index: idx + 1,
        meta: parseExerciseDisplayMeta(ex, lang),
      })),
    [exercises, lang],
  );

  const filteredExercises = useMemo(() => {
    const q = exerciseSearch.trim().toLowerCase();
    return enrichedExercises.filter(({ ex, meta }) => {
      if (bodyPartFilter !== 'all' && meta.bodyPart !== bodyPartFilter) {
        return false;
      }
      if (!q) return true;
      const haystack = [
        ex.code,
        ex.name?.th,
        ex.name?.en,
        ex.name?.cn,
        meta.title,
        meta.goal,
        meta.bodyPartLabel.th,
        meta.bodyPartLabel.en,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [enrichedExercises, bodyPartFilter, exerciseSearch]);

  const modpackCategories = useMemo(() => {
    const set = new Set<string>(['ผลไม้', 'ผัก', 'สัตว์', 'ความปลอดภัยในบ้าน']);
    for (const mp of modpacks) {
      for (const cat of mp.categories ?? []) {
        if (cat.trim()) set.add(cat.trim());
      }
    }
    return Array.from(set);
  }, [modpacks]);

  const filteredModpacks = useMemo(() => {
    const q = modpackSearch.trim().toLowerCase();
    return modpacks.filter((mp) => {
      if (
        modpackCategoryFilter !== 'all' &&
        !(mp.categories ?? []).some((c) => c.trim() === modpackCategoryFilter)
      ) {
        return false;
      }
      if (!q) return true;
      const haystack = [mp.name, mp.id, ...(mp.categories ?? [])].join(' ').toLowerCase();
      return haystack.includes(q);
    });
  }, [modpacks, modpackCategoryFilter, modpackSearch]);

  const aiActive = systemSettings.aiPoseDetectionEnabled;
  const poseCountLabel = exercises.length || 15;

  const copy = useMemo(() => {
    if (lang === 'en') {
      return {
        engineLabel: 'AI POSE ENGINE',
        activePill: 'Active (Unlocked)',
        lockedPill: 'Minigame Only (Locked)',
        activeDesc: 'AI Pose skeleton tracking is active on all Kiosk screens. Ready to test exercises.',
        lockedDesc: 'Kiosk is locked to cognitive card minigames. Unlock to enable AI Pose tracking.',
        lockBtn: 'Lock Minigame Only',
        unlockBtn: 'Unlock AI Pose',
        testAllBtn: `Test Rehab Poses (${poseCountLabel})`,
        cardGameBtn: '10-Card Photo Game',
        tabExercises: 'Exercise Library',
        unitPose: 'poses',
        tabModpacks: 'Minigame Modpacks',
        unitPack: 'packs',
        hintPrefix: 'Select',
        hintAction: 'Test with Camera',
        hintSuffix: 'to verify real-time joint angle tracking for each exercise',
        hintModpack: 'Manage cognitive question decks or launch the 10-card photo game to preview',
        searchExPlaceholder: 'Search exercise name, goal, or code (e.g. SH_FLEX)...',
        syncBtn: 'Sync 15 Core Poses',
        addExBtn: 'Add New Exercise',
        bodyPartLabel: 'Body Part:',
        showingPrefix: 'Showing',
        showingUnitEx: 'items',
        showingUnitMp: 'packs',
        goalLabel: 'Goal:',
        testCamBtn: 'Test with Camera',
        testCamTitle: 'ทดลองทำท่านี้ด้วยกล้องทันที',
        emptyEx: 'No matching exercises found for your search or filter.',
        resetFilter: 'Reset filters',
        searchMpPlaceholder: 'Search modpack name or category...',
        addMpBtn: 'New Modpack',
        categoryLabel: 'Category:',
        playMpBtn: 'Play Card Game',
        questionUnit: 'questions',
        emptyMp: 'No modpacks match your current filter.',
        modalAddExTitle: 'Add Rehab Exercise',
        modalAddExSub: 'Save a new exercise to the clinical library and sync to Kiosks',
        modalAddMpTitle: 'Create Minigame Modpack',
        modalAddMpSub: 'Add a cognitive flashcard deck for Kiosk brain-training rounds',
        cancelBtn: 'Cancel',
        saveExBtn: 'Save Exercise',
        saveMpBtn: 'Save Modpack',
      };
    }
    if (lang === 'cn') {
      return {
        engineLabel: 'AI POSE ENGINE',
        activePill: '自由启用 (Active)',
        lockedPill: '仅限小游戏 (Locked)',
        activeDesc: 'AI 骨骼姿态识别已在所有终端开启，可立即测试康复动作。',
        lockedDesc: '当前已锁定为仅限益智卡片小游戏，解锁后可恢复 AI 姿态检测。',
        lockBtn: '锁定仅小游戏',
        unlockBtn: '解锁 AI 姿态',
        testAllBtn: `测试康复动作 (${poseCountLabel} 项)`,
        cardGameBtn: '图卡记忆 10 题',
        tabExercises: '康复动作库',
        unitPose: '项动作',
        tabModpacks: 'Modpack 小游戏',
        unitPack: '套题库',
        hintPrefix: '点击',
        hintAction: '摄像头试测',
        hintSuffix: '可实时验证每个动作的关节角度识别',
        hintModpack: '管理益智卡片题库包，或点击图卡记忆 10 题进行试玩',
        searchExPlaceholder: '搜索动作名称、训练目标或代码（如 SH_FLEX）...',
        syncBtn: '同步 15 项标准动作',
        addExBtn: '新增训练动作',
        bodyPartLabel: '身体部位:',
        showingPrefix: '显示',
        showingUnitEx: '项',
        showingUnitMp: '套',
        goalLabel: '目标:',
        testCamBtn: '摄像头试测',
        testCamTitle: 'ทดลองทำท่านี้ด้วยกล้องทันที',
        emptyEx: '未找到符合筛选条件的康复动作。',
        resetFilter: '重置筛选',
        searchMpPlaceholder: '搜索题库包名称或分类...',
        addMpBtn: '新增 Modpack',
        categoryLabel: '分类:',
        playMpBtn: '试玩图卡游戏',
        questionUnit: '题',
        emptyMp: '未找到符合条件的题库包。',
        modalAddExTitle: '新增康复训练动作',
        modalAddExSub: '将新动作保存至云端临床动作库并同步到自助终端',
        modalAddMpTitle: '新增小游戏 Modpack',
        modalAddMpSub: '为认知训练阶段创建新的益智图卡题库',
        cancelBtn: '取消',
        saveExBtn: '保存动作',
        saveMpBtn: '保存题库包',
      };
    }
    return {
      engineLabel: 'AI POSE ENGINE',
      activePill: 'เปิดใช้งานอิสระ (Active)',
      lockedPill: 'ล็อกเฉพาะมินิเกม (Locked)',
      activeDesc: 'AI Pose เปิดตรวจจับโครงกระดูกทุกหน้าจอ สามารถทดลองท่ากายภาพได้ทันที',
      lockedDesc: 'ล็อกเฉพาะมินิเกมการ์ดฝึกสมอง กดปลดล็อกเพื่อเปิดระบบตรวจจับ AI Pose อีกครั้ง',
      lockBtn: 'ล็อกเฉพาะมินิเกม',
      unlockBtn: 'ปลดล็อก AI Pose',
      testAllBtn: `ทดสอบท่ากายภาพ (${poseCountLabel} ท่า)`,
      cardGameBtn: 'การ์ดฉลากภาพ 10 ข้อ',
      tabExercises: 'คลังท่ากายภาพ',
      unitPose: 'ท่า',
      tabModpacks: 'Modpack มินิเกม',
      unitPack: 'ชุด',
      hintPrefix: 'เลือกกด',
      hintAction: 'ทดลองกับกล้อง',
      hintSuffix: 'เพื่อทดสอบการตรวจจับมุมองศาข้อต่อแต่ละท่า',
      hintModpack: 'จัดการชุดคำถามการ์ดฝึกสมอง หรือกด การ์ดฉลากภาพ 10 ข้อ เพื่อทดลองเล่นทันที',
      searchExPlaceholder: 'ค้นหาชื่อท่า, ประโยชน์ฝึก หรือรหัสท่า (เช่น SH_FLEX)...',
      syncBtn: 'ซิงก์ 15 ท่าหลัก',
      addExBtn: 'เพิ่มท่าฝึกใหม่',
      bodyPartLabel: 'ส่วนร่างกาย:',
      showingPrefix: 'แสดงผล',
      showingUnitEx: 'รายการ',
      showingUnitMp: 'ชุด',
      goalLabel: 'เป้าหมาย:',
      testCamBtn: 'ทดลองกับกล้อง',
      testCamTitle: 'ทดลองทำท่านี้ด้วยกล้องทันที',
      emptyEx: 'ไม่พบท่ากายภาพที่ตรงกับคำค้นหาหรือหมวดหมู่ที่เลือก',
      resetFilter: 'ล้างตัวกรอง',
      searchMpPlaceholder: 'ค้นหาชื่อชุด Modpack หรือหมวดหมู่...',
      addMpBtn: 'เพิ่ม Modpack ใหม่',
      categoryLabel: 'หมวดหมู่:',
      playMpBtn: 'ทดลองเล่นการ์ด',
      questionUnit: 'ข้อ',
      emptyMp: 'ไม่พบชุด Modpack ที่ตรงกับเงื่อนไข',
      modalAddExTitle: 'เพิ่มท่ากายภาพบำบัดใหม่',
      modalAddExSub: 'บันทึกท่าฝึกใหม่เข้าคลังท่ากายภาพและซิงก์ไปยังตู้ Kiosk อัตโนมัติ',
      modalAddMpTitle: 'เพิ่มชุด Modpack มินิเกมใหม่',
      modalAddMpSub: 'สร้างชุดการ์ดคำถามฝึกสมองสำหรับรอบมินิเกมบนตู้ Kiosk',
      cancelBtn: 'ยกเลิก',
      saveExBtn: 'บันทึกท่าฝึก',
      saveMpBtn: 'บันทึก Modpack',
    };
  }, [lang, poseCountLabel]);

  const handleSubmitNewExercise = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!exNameTh.trim()) return;
    const mappedCategory: ExerciseConfig['category'] =
      exBodyPart === 'neck_trunk' ? 'neck_trunk' : 'upper_limb';
    const mappedJoint: 'shoulder' | 'elbow' | 'wrist' | 'neck' =
      exBodyPart === 'neck_trunk'
        ? 'neck'
        : exBodyPart === 'elbow'
          ? 'elbow'
          : exBodyPart === 'wrist'
            ? 'wrist'
            : 'shoulder';
    const ok = await onCreateExercise({
      code: exCode,
      nameTh: exNameTh,
      instructionTh: exInstructionTh,
      category: mappedCategory,
      defaultSide: exDefaultSide,
      jointGroup: mappedJoint,
    });
    if (ok) {
      setExCode('');
      setExNameTh('');
      setExInstructionTh('');
      setExBodyPart('shoulder');
      setExDefaultSide('right');
      setAddExerciseModalOpen(false);
    }
  };

  const handleSubmitNewModpack = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mpName.trim()) return;
    const ok = await onCreateModpack({
      name: mpName,
      category: mpCategory,
      questionCount: mpQuestionCount,
    });
    if (ok) {
      setMpName('');
      setMpCategory('ผลไม้');
      setMpQuestionCount(10);
      setAddModpackModalOpen(false);
    }
  };

  return (
    <div
      data-testid="exercises-modpacks-workspace"
      className="w-full max-w-6xl mx-auto space-y-5 pb-6 flex-1 min-h-0 flex flex-col"
    >
      {/* 1. AI Pose Engine Status & Primary Test Launch Bar */}
      <section className="rounded-2xl border border-slate-200/90 bg-white px-5 py-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)] flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0 flex-1">
          <div
            className={`w-11 h-11 rounded-xl border flex items-center justify-center shrink-0 transition-colors ${
              aiActive
                ? 'bg-emerald-50/90 border-emerald-200 text-[#00A86B]'
                : 'bg-amber-50 border-amber-200 text-amber-600'
            }`}
          >
            {aiActive ? <Unlock className="w-5 h-5" /> : <Lock className="w-5 h-5" />}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
                {copy.engineLabel}
              </span>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-extrabold ${
                  aiActive
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                    : 'border-amber-200 bg-amber-50 text-amber-800'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                    aiActive ? 'bg-emerald-500 animate-status-halo' : 'bg-amber-500'
                  }`}
                />
                <span>{aiActive ? copy.activePill : copy.lockedPill}</span>
              </span>
            </div>
            <p className="text-xs sm:text-[13px] text-slate-500 mt-1 leading-snug">
              {aiActive ? copy.activeDesc : copy.lockedDesc}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 shrink-0">
          <button
            type="button"
            disabled={!isAdmin || submitting}
            title={!isAdmin ? 'ADMIN ONLY' : undefined}
            onClick={() => void onToggleAiPose()}
            className={`h-10 px-4 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-2 shadow-xs transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed active:scale-[0.99] ${
              aiActive
                ? 'bg-slate-900 hover:bg-slate-800 text-white'
                : 'bg-[#00A86B] hover:bg-[#059669] text-white'
            }`}
          >
            {aiActive ? <Lock className="w-3.5 h-3.5 shrink-0" /> : <Unlock className="w-3.5 h-3.5 shrink-0" />}
            <span>{aiActive ? copy.lockBtn : copy.unlockBtn}</span>
          </button>

          <div className="hidden xl:block h-7 w-px bg-slate-200 mx-0.5" aria-hidden="true" />

          <button
            type="button"
            onClick={() => onLaunchPoseTest()}
            data-testid="tab4-pose-test-btn"
            className="btn-primary-sheen h-10 px-4 rounded-xl bg-[#00A86B] hover:bg-[#059669] text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-sm transition cursor-pointer active:scale-[0.99]"
          >
            <PlayCircle className="w-4 h-4 shrink-0" />
            <span>{copy.testAllBtn}</span>
          </button>

          <button
            type="button"
            onClick={onOpenCardGame}
            data-testid="tab4-card-game-btn"
            className="btn-primary-sheen h-10 px-4 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-sm transition cursor-pointer active:scale-[0.99]"
          >
            <ClipboardList className="w-4 h-4 shrink-0" />
            <span>{copy.cardGameBtn}</span>
          </button>
        </div>
      </section>

      {/* 2. Clean Underline Sub-Tabs + Helper Hint */}
      <div className="border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-6" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'exercises'}
            data-testid="subtab-exercises-library"
            onClick={() => setSubTab('exercises')}
            className={`pb-3 -mb-px border-b-2 inline-flex items-center gap-2 text-sm font-extrabold transition cursor-pointer ${
              subTab === 'exercises'
                ? 'border-[#00A86B] text-[#00A86B]'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Activity className="w-4 h-4 shrink-0" />
            <span>{copy.tabExercises}</span>
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-extrabold ${
                subTab === 'exercises'
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/80'
                  : 'bg-slate-100 text-slate-500'
              }`}
            >
              {exercises.length} {copy.unitPose}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'modpacks'}
            data-testid="subtab-modpacks-library"
            onClick={() => setSubTab('modpacks')}
            className={`pb-3 -mb-px border-b-2 inline-flex items-center gap-2 text-sm font-extrabold transition cursor-pointer ${
              subTab === 'modpacks'
                ? 'border-[#00A86B] text-[#00A86B]'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Gamepad2 className="w-4 h-4 shrink-0" />
            <span>{copy.tabModpacks}</span>
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-extrabold ${
                subTab === 'modpacks'
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/80'
                  : 'bg-slate-100 text-slate-500'
              }`}
            >
              {modpacks.length} {copy.unitPack}
            </span>
          </button>
        </div>

        <div className="hidden md:inline-flex items-center gap-1.5 pb-3 text-xs text-slate-400">
          <Info className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          {subTab === 'exercises' ? (
            <span>
              {copy.hintPrefix}{' '}
              <span className="inline-flex items-center gap-1 font-bold text-slate-600">
                <Play className="w-2.5 h-2.5 fill-current inline" />
                {copy.hintAction}
              </span>{' '}
              {copy.hintSuffix}
            </span>
          ) : (
            <span>{copy.hintModpack}</span>
          )}
        </div>
      </div>

      {/* 3A. SUB-TAB 1: EXERCISE LIBRARY */}
      {subTab === 'exercises' && (
        <div className="space-y-4">
          {/* Search + Actions + Body-Part Filter Chips Card */}
          <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="relative flex-1 min-w-[240px] max-w-md">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={exerciseSearch}
                  onChange={(e) => setExerciseSearch(e.target.value)}
                  data-testid="exercise-library-search-input"
                  placeholder={copy.searchExPlaceholder}
                  className="w-full h-10 rounded-xl border border-slate-200 bg-slate-50/70 pl-10 pr-9 text-sm text-slate-800 placeholder:text-slate-400 focus:bg-white focus:border-[#00A86B] focus:ring-2 focus:ring-emerald-500/15 focus:outline-none transition"
                />
                {exerciseSearch && (
                  <button
                    type="button"
                    onClick={() => setExerciseSearch('')}
                    aria-label="Clear search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void onSyncCanonicalExercises()}
                  data-testid="sync-canonical-exercises-btn"
                  className="h-10 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs sm:text-sm font-bold inline-flex items-center gap-2 shadow-xs transition cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-4 h-4 text-sky-600 ${submitting ? 'animate-spin' : ''}`} />
                  <span>{copy.syncBtn}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setAddExerciseModalOpen(true)}
                  data-testid="open-add-exercise-modal-btn"
                  className="h-10 px-4 rounded-xl bg-[#00A86B] hover:bg-[#059669] text-white text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 shadow-sm transition cursor-pointer active:scale-[0.99]"
                >
                  <Plus className="w-4 h-4 shrink-0" />
                  <span>{copy.addExBtn}</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2.5 pt-3 border-t border-slate-100">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-slate-400 mr-0.5">
                  {copy.bodyPartLabel}
                </span>
                {BODY_PART_FILTER_ORDER.map((filterKey) => {
                  const active = bodyPartFilter === filterKey;
                  const label =
                    filterKey === 'all'
                      ? `${BODY_PART_LABELS.all[lang]} (${exercises.length})`
                      : BODY_PART_LABELS[filterKey][lang];
                  return (
                    <button
                      key={filterKey}
                      type="button"
                      data-testid={`bodypart-filter-${filterKey}`}
                      onClick={() => setBodyPartFilter(filterKey)}
                      className={`rounded-full px-3.5 py-1 text-xs transition cursor-pointer ${
                        active
                          ? 'bg-[#00A86B] text-white font-extrabold shadow-xs'
                          : 'bg-slate-100 hover:bg-slate-200/80 text-slate-600 font-bold'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              <div className="text-xs text-slate-400 shrink-0">
                {copy.showingPrefix}{' '}
                <span className="font-extrabold text-slate-700">{filteredExercises.length}</span>{' '}
                {copy.showingUnitEx}
              </div>
            </div>
          </div>

          {/* Crisp White Horizontal Exercise Rows */}
          {filteredExercises.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-10 text-center">
              <p className="text-sm font-bold text-slate-500">{copy.emptyEx}</p>
              <button
                type="button"
                onClick={() => {
                  setExerciseSearch('');
                  setBodyPartFilter('all');
                }}
                className="mt-3 inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 px-4 py-2 text-xs font-bold text-slate-700 cursor-pointer"
              >
                {copy.resetFilter}
              </button>
            </div>
          ) : (
            <div className="space-y-3 animate-stagger-children">
              {filteredExercises.map(({ ex, index, meta }) => (
                <div
                  key={ex.id}
                  data-testid={`exercise-row-${ex.code || ex.id}`}
                  className="rounded-2xl border border-slate-200/90 hover:border-emerald-300 bg-white px-5 py-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:shadow-md transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="flex items-start gap-4 min-w-0 flex-1">
                    <div className="w-8 h-8 rounded-lg bg-slate-100 border border-slate-200/70 text-slate-500 text-xs font-extrabold flex items-center justify-center shrink-0 mt-0.5 tabular-nums">
                      {index}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {meta.prefix && (
                          <span className="text-xs sm:text-sm font-extrabold text-slate-500">
                            {meta.prefix}
                          </span>
                        )}
                        <h3 className="text-sm sm:text-[15px] font-black text-slate-900 leading-snug">
                          {meta.title}
                        </h3>
                        <span className="rounded-md bg-emerald-50 border border-emerald-200/80 px-2 py-0.5 text-[11px] font-extrabold text-emerald-700">
                          {meta.sideLabel}
                        </span>
                        <span className="rounded-md bg-sky-50 border border-sky-200/80 px-2 py-0.5 text-[11px] font-bold text-sky-700">
                          {meta.bodyPartLabel[lang]}
                        </span>
                      </div>

                      <p className="text-xs sm:text-[13px] text-slate-500 mt-1 leading-relaxed">
                        <span className="font-semibold text-slate-400">{copy.goalLabel}</span>{' '}
                        <span>{meta.goal}</span>
                      </p>

                      <div className="mt-2">
                        <span className="inline-block rounded-md bg-slate-100 border border-slate-200/70 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-slate-500 tracking-wide">
                          {ex.code}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                    <button
                      type="button"
                      onClick={() => onLaunchPoseTest(ex.code || ex.id)}
                      data-testid={`exercise-card-pose-test-${ex.code || ex.id}`}
                      title={copy.testCamTitle}
                      aria-label={`${copy.testCamTitle}: ${meta.title}`}
                      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 px-4 py-2 text-xs sm:text-[13px] font-extrabold text-emerald-700 transition cursor-pointer active:scale-[0.98]"
                    >
                      <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                      <span>{copy.testCamBtn}</span>
                    </button>

                    {(isAdmin || ex.createdBy === currentUserId) && (
                      <button
                        type="button"
                        onClick={() => void onDeleteExercise(ex)}
                        className="rounded-xl p-2 text-slate-400 hover:bg-rose-50 hover:text-rose-600 transition cursor-pointer shrink-0"
                        title={lang === 'en' ? 'Delete' : lang === 'cn' ? '删除' : 'ลบท่ากายภาพ'}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 3B. SUB-TAB 2: COGNITIVE MINIGAME MODPACKS */}
      {subTab === 'modpacks' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="relative flex-1 min-w-[240px] max-w-md">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={modpackSearch}
                  onChange={(e) => setModpackSearch(e.target.value)}
                  data-testid="modpack-library-search-input"
                  placeholder={copy.searchMpPlaceholder}
                  className="w-full h-10 rounded-xl border border-slate-200 bg-slate-50/70 pl-10 pr-9 text-sm text-slate-800 placeholder:text-slate-400 focus:bg-white focus:border-[#00A86B] focus:ring-2 focus:ring-emerald-500/15 focus:outline-none transition"
                />
                {modpackSearch && (
                  <button
                    type="button"
                    onClick={() => setModpackSearch('')}
                    aria-label="Clear modpack search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => setAddModpackModalOpen(true)}
                data-testid="open-add-modpack-modal-btn"
                className="h-10 px-4 rounded-xl bg-[#00A86B] hover:bg-[#059669] text-white text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 shadow-sm transition cursor-pointer active:scale-[0.99]"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>{copy.addMpBtn}</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2.5 pt-3 border-t border-slate-100">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-slate-400 mr-0.5">
                  {copy.categoryLabel}
                </span>
                <button
                  type="button"
                  onClick={() => setModpackCategoryFilter('all')}
                  className={`rounded-full px-3.5 py-1 text-xs transition cursor-pointer ${
                    modpackCategoryFilter === 'all'
                      ? 'bg-[#00A86B] text-white font-extrabold shadow-xs'
                      : 'bg-slate-100 hover:bg-slate-200/80 text-slate-600 font-bold'
                  }`}
                >
                  {BODY_PART_LABELS.all[lang]} ({modpacks.length})
                </button>
                {modpackCategories.map((cat) => {
                  const active = modpackCategoryFilter === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setModpackCategoryFilter(cat)}
                      className={`rounded-full px-3.5 py-1 text-xs transition cursor-pointer ${
                        active
                          ? 'bg-[#00A86B] text-white font-extrabold shadow-xs'
                          : 'bg-slate-100 hover:bg-slate-200/80 text-slate-600 font-bold'
                      }`}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>

              <div className="text-xs text-slate-400 shrink-0">
                {copy.showingPrefix}{' '}
                <span className="font-extrabold text-slate-700">{filteredModpacks.length}</span>{' '}
                {copy.showingUnitMp}
              </div>
            </div>
          </div>

          {filteredModpacks.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-10 text-center">
              <p className="text-sm font-bold text-slate-500">{copy.emptyMp}</p>
            </div>
          ) : (
            <div className="space-y-3 animate-stagger-children">
              {filteredModpacks.map((mp, idx) => (
                <div
                  key={mp.id}
                  data-testid={`modpack-row-${mp.id}`}
                  className="rounded-2xl border border-slate-200/90 hover:border-sky-300 bg-white px-5 py-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:shadow-md transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="flex items-start gap-4 min-w-0 flex-1">
                    <div className="w-8 h-8 rounded-lg bg-slate-100 border border-slate-200/70 text-slate-500 text-xs font-extrabold flex items-center justify-center shrink-0 mt-0.5 tabular-nums">
                      {idx + 1}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm sm:text-[15px] font-black text-slate-900 leading-snug">
                          {mp.name}
                        </h3>
                        <span className="rounded-md bg-emerald-50 border border-emerald-200/80 px-2 py-0.5 text-[11px] font-extrabold text-emerald-700">
                          {mp.questionCount} {copy.questionUnit}
                        </span>
                        {(mp.categories ?? []).map((cat) => (
                          <span
                            key={cat}
                            className="rounded-md bg-sky-50 border border-sky-200/80 px-2 py-0.5 text-[11px] font-bold text-sky-700"
                          >
                            {cat}
                          </span>
                        ))}
                      </div>
                      <p className="text-xs sm:text-[13px] text-slate-500 mt-1">
                        <span className="font-semibold text-slate-400">{copy.categoryLabel}</span>{' '}
                        <span>{(mp.categories ?? []).join(', ') || '-'}</span>
                      </p>
                      <div className="mt-2">
                        <span className="inline-block rounded-md bg-slate-100 border border-slate-200/70 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-slate-500 tracking-wide">
                          {mp.id}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                    <button
                      type="button"
                      onClick={onOpenCardGame}
                      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-sky-200 bg-sky-50 hover:bg-sky-100 px-4 py-2 text-xs sm:text-[13px] font-extrabold text-sky-700 transition cursor-pointer active:scale-[0.98]"
                    >
                      <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                      <span>{copy.playMpBtn}</span>
                    </button>

                    {(isAdmin || mp.createdBy === currentUserId) && (
                      <button
                        type="button"
                        onClick={() => void onDeleteModpack(mp)}
                        className="rounded-xl p-2 text-slate-400 hover:bg-rose-50 hover:text-rose-600 transition cursor-pointer shrink-0"
                        title={lang === 'en' ? 'Delete' : lang === 'cn' ? '删除' : 'ลบ Modpack'}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Clean Modal: Add New Rehab Exercise */}
      {addExerciseModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4 animate-backdrop-fade"
          onClick={(e) => {
            if (e.target === e.currentTarget) setAddExerciseModalOpen(false);
          }}
        >
          <div className="w-full max-w-lg rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl animate-popup-spring">
            <div className="flex items-start justify-between gap-3 mb-5">
              <div>
                <h3 className="text-lg font-black text-slate-900">{copy.modalAddExTitle}</h3>
                <p className="text-xs text-slate-500 mt-0.5">{copy.modalAddExSub}</p>
              </div>
              <button
                type="button"
                onClick={() => setAddExerciseModalOpen(false)}
                className="rounded-xl p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSubmitNewExercise(e)} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    {lang === 'en' ? 'Exercise Code' : lang === 'cn' ? '动作代码' : 'รหัสท่า (ไม่บังคับ)'}
                  </label>
                  <input
                    value={exCode}
                    onChange={(e) => setExCode(e.target.value)}
                    placeholder="เช่น ELDERLY_CUSTOM_01"
                    className="w-full h-10 rounded-xl border border-slate-200 px-3 text-sm font-mono focus:border-[#00A86B] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    {lang === 'en' ? 'Body Part' : lang === 'cn' ? '身体部位' : 'ส่วนร่างกาย'}
                  </label>
                  <select
                    value={exBodyPart}
                    onChange={(e) =>
                      setExBodyPart(e.target.value as Exclude<ExerciseBodyPartFilter, 'all'>)
                    }
                    className="w-full h-10 rounded-xl border border-slate-200 px-3 text-sm focus:border-[#00A86B] focus:outline-none bg-white"
                  >
                    <option value="shoulder">{BODY_PART_LABELS.shoulder[lang]}</option>
                    <option value="elbow">{BODY_PART_LABELS.elbow[lang]}</option>
                    <option value="wrist">{BODY_PART_LABELS.wrist[lang]}</option>
                    <option value="neck_trunk">{BODY_PART_LABELS.neck_trunk[lang]}</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  {lang === 'en' ? 'Exercise Name *' : lang === 'cn' ? '动作名称 *' : 'ชื่อท่ากายภาพ *'}
                </label>
                <input
                  required
                  value={exNameTh}
                  onChange={(e) => setExNameTh(e.target.value)}
                  placeholder="เช่น [ผู้สูงอายุ] ยกแขนไปด้านหน้า (ฝึกเอื้อมหยิบของ)"
                  className="w-full h-10 rounded-xl border border-slate-200 px-3 text-sm focus:border-[#00A86B] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    {lang === 'en' ? 'Goal / Instruction' : lang === 'cn' ? '训练目标与说明' : 'เป้าหมาย / คำแนะนำท่า'}
                  </label>
                  <input
                    value={exInstructionTh}
                    onChange={(e) => setExInstructionTh(e.target.value)}
                    placeholder="เช่น ฝึกเอื้อมหยิบของและลดอาการไหล่ติด"
                    className="w-full h-10 rounded-xl border border-slate-200 px-3 text-sm focus:border-[#00A86B] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    {lang === 'en' ? 'Side' : lang === 'cn' ? '训练侧' : 'ข้างที่ฝึก'}
                  </label>
                  <select
                    value={exDefaultSide}
                    onChange={(e) => setExDefaultSide(e.target.value as BodySide | 'both')}
                    className="w-full h-10 rounded-xl border border-slate-200 px-3 text-sm focus:border-[#00A86B] focus:outline-none bg-white"
                  >
                    <option value="right">ขวา (L/R)</option>
                    <option value="left">ซ้าย (L/R)</option>
                    <option value="both">สองข้าง (L+R)</option>
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setAddExerciseModalOpen(false)}
                  className="h-10 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs sm:text-sm font-bold text-slate-600 cursor-pointer"
                >
                  {copy.cancelBtn}
                </button>
                <button
                  type="submit"
                  disabled={submitting || !exNameTh.trim()}
                  className="h-10 px-5 rounded-xl bg-[#00A86B] hover:bg-[#059669] text-white text-xs sm:text-sm font-extrabold shadow-sm disabled:opacity-50 cursor-pointer"
                >
                  {copy.saveExBtn}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Clean Modal: Create New Modpack */}
      {addModpackModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4 animate-backdrop-fade"
          onClick={(e) => {
            if (e.target === e.currentTarget) setAddModpackModalOpen(false);
          }}
        >
          <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl animate-popup-spring">
            <div className="flex items-start justify-between gap-3 mb-5">
              <div>
                <h3 className="text-lg font-black text-slate-900">{copy.modalAddMpTitle}</h3>
                <p className="text-xs text-slate-500 mt-0.5">{copy.modalAddMpSub}</p>
              </div>
              <button
                type="button"
                onClick={() => setAddModpackModalOpen(false)}
                className="rounded-xl p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSubmitNewModpack(e)} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  {lang === 'en' ? 'Modpack Name *' : lang === 'cn' ? '题库包名称 *' : 'ชื่อชุด Modpack *'}
                </label>
                <input
                  required
                  value={mpName}
                  onChange={(e) => setMpName(e.target.value)}
                  placeholder="เช่น ชุดฝึกความจำผลไม้ไทย 10 ข้อ"
                  className="w-full h-10 rounded-xl border border-slate-200 px-3 text-sm focus:border-[#00A86B] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    {lang === 'en' ? 'Category' : lang === 'cn' ? '题目分类' : 'หมวดหมู่คำถาม'}
                  </label>
                  <select
                    value={mpCategory}
                    onChange={(e) => setMpCategory(e.target.value)}
                    className="w-full h-10 rounded-xl border border-slate-200 px-3 text-sm focus:border-[#00A86B] focus:outline-none bg-white"
                  >
                    <option value="ผลไม้">ผลไม้</option>
                    <option value="ผัก">ผัก</option>
                    <option value="สัตว์">สัตว์</option>
                    <option value="ความปลอดภัยในบ้าน">ความปลอดภัยในบ้าน</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    {lang === 'en' ? 'Question Count' : lang === 'cn' ? '题目数量' : 'จำนวนข้อ (5-99)'}
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={5}
                    max={99}
                    value={mpQuestionCount}
                    onKeyDown={(e) => {
                      if (['e', 'E', '+', '-', '.'].includes(e.key)) e.preventDefault();
                    }}
                    onChange={(e) => {
                      const digits = e.target.value.replace(/\D/g, '').slice(0, 2);
                      setMpQuestionCount(digits ? Math.min(99, Math.max(5, Number(digits))) : 5);
                    }}
                    className="w-full h-10 rounded-xl border border-slate-200 px-3 text-sm focus:border-[#00A86B] focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setAddModpackModalOpen(false)}
                  className="h-10 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs sm:text-sm font-bold text-slate-600 cursor-pointer"
                >
                  {copy.cancelBtn}
                </button>
                <button
                  type="submit"
                  disabled={submitting || !mpName.trim()}
                  className="h-10 px-5 rounded-xl bg-[#00A86B] hover:bg-[#059669] text-white text-xs sm:text-sm font-extrabold shadow-sm disabled:opacity-50 cursor-pointer"
                >
                  {copy.saveMpBtn}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

