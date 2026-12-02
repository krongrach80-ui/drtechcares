import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CLINICAL_EXERCISES } from '@drtechcares/pose-engine';
import type { ManagedExerciseRecord, ModpackRecord } from '@drtechcares/api-client';
import {
  ExercisesAndModpacksWorkspace,
  parseExerciseDisplayMeta,
  resolveExerciseBodyPartGroup,
} from '../components/ExercisesAndModpacksWorkspace';
import {
  ExercisePoseDemoModal,
  buildExercisePoseDemoSpec,
} from '../components/ExercisePoseDemoModal';

const EMOJI_RE = /[\p{Extended_Pictographic}\u{FE0F}\u{2600}-\u{27BF}\u{23E9}-\u{23FA}]/u;

const SAMPLE_EXERCISES: ManagedExerciseRecord[] = CLINICAL_EXERCISES.map((ex) => ({
  ...ex,
  createdBy: 'system',
  active: true,
}));

const SAMPLE_MODPACKS: ModpackRecord[] = [
  {
    id: 'modpack-core-99',
    name: 'ชุดฝึกความจำมาตรฐาน 10 ข้อ',
    categories: ['ผลไม้', 'ผัก'],
    questionCount: 10,
    active: true,
    createdBy: 'system',
  },
  {
    id: 'modpack-home-safe',
    name: 'ชุดความปลอดภัยในบ้านผู้สูงอายุ',
    categories: ['ความปลอดภัยในบ้าน'],
    questionCount: 10,
    active: true,
    createdBy: 'user-admin',
  },
];

describe('ExercisesAndModpacksWorkspace (Clean Clinical Minimal Redesign)', () => {
  it('parses canonical 15 exercises into clean prefix, title, goal, side, and body-part buckets', () => {
    const first = parseExerciseDisplayMeta(SAMPLE_EXERCISES[0], 'th');
    expect(first.prefix).toBe('[ผู้สูงอายุ]');
    expect(first.title).toBe('ยกแขนไปด้านหน้า');
    expect(first.goal).toBe('ฝึกเอื้อมหยิบของ/สวมเสื้อ');
    expect(first.sideLabel).toBe('L/R');
    expect(first.bodyPart).toBe('shoulder');
    expect(first.bodyPartLabel.th).toBe('ข้อไหล่');

    const counts: Record<string, number> = {
      shoulder: 0,
      elbow: 0,
      wrist: 0,
      neck_trunk: 0,
    };
    for (const ex of SAMPLE_EXERCISES) {
      counts[resolveExerciseBodyPartGroup(ex)] += 1;
    }
    expect(counts.shoulder).toBeGreaterThan(0);
    expect(counts.elbow).toBeGreaterThan(0);
    expect(counts.wrist).toBeGreaterThan(0);
    expect(counts.neck_trunk).toBeGreaterThan(0);
    expect(counts.shoulder + counts.elbow + counts.wrist + counts.neck_trunk).toBe(
      SAMPLE_EXERCISES.length,
    );
  });

  it('renders the clean clinical layout for both active and locked AI Pose states with zero emojis', () => {
    const activeHtml = renderToStaticMarkup(
      React.createElement(ExercisesAndModpacksWorkspace, {
        lang: 'th',
        isAdmin: true,
        currentUserId: 'user-admin',
        submitting: false,
        systemSettings: {
          aiPoseDetectionEnabled: true,
          aiFaceScanEnabled: true,
          aiFaceThreshold: 0.72,
          kioskAutoResetSec: 60,
        },
        exercises: SAMPLE_EXERCISES,
        modpacks: SAMPLE_MODPACKS,
        onToggleAiPose: async () => {},
        onLaunchPoseTest: () => {},
        onOpenCardGame: () => {},
        onSyncCanonicalExercises: async () => {},
        onCreateExercise: async () => true,
        onDeleteExercise: async () => {},
        onCreateModpack: async () => true,
        onDeleteModpack: async () => {},
      }),
    );

    expect(activeHtml).toContain('AI POSE ENGINE');
    expect(activeHtml).toContain('เปิดใช้งานอิสระ (Active)');
    expect(activeHtml).toContain('ล็อกเฉพาะมินิเกม');
    expect(activeHtml).toContain('tab4-pose-test-btn');
    expect(activeHtml).toContain('ทดสอบท่ากายภาพ (15 ท่า)');
    expect(activeHtml).toContain('การ์ดฉลากภาพ 10 ข้อ');
    expect(activeHtml).toContain('คลังท่ากายภาพ');
    expect(activeHtml).toContain('Modpack มินิเกม');
    expect(activeHtml).toContain('2 ชุด');
    expect(activeHtml).toContain('ซิงก์ 15 ท่าหลัก');
    expect(activeHtml).toContain('เพิ่มท่าฝึกใหม่');
    expect(activeHtml).toContain('ข้อไหล่');
    expect(activeHtml).toContain('ข้อศอก &amp; แขน');
    expect(activeHtml).toContain('ข้อมือ &amp; นิ้วมือ');
    expect(activeHtml).toContain('คอ บ่า &amp; ลำตัว');
    expect(activeHtml).toContain('ELDERLY_SH_FLEX');
    expect(activeHtml).toContain('ฝึกเอื้อมหยิบของ/สวมเสื้อ');
    expect(activeHtml).toContain('exercise-card-pose-test-ELDERLY_SH_FLEX');
    expect(activeHtml).toContain('ทดลองกับกล้อง');
    expect(EMOJI_RE.test(activeHtml)).toBe(false);

    const lockedHtml = renderToStaticMarkup(
      React.createElement(ExercisesAndModpacksWorkspace, {
        lang: 'th',
        isAdmin: true,
        currentUserId: 'user-admin',
        submitting: false,
        systemSettings: {
          aiPoseDetectionEnabled: false,
          aiFaceScanEnabled: true,
          aiFaceThreshold: 0.72,
          kioskAutoResetSec: 60,
        },
        exercises: SAMPLE_EXERCISES,
        modpacks: SAMPLE_MODPACKS,
        onToggleAiPose: async () => {},
        onLaunchPoseTest: () => {},
        onOpenCardGame: () => {},
        onSyncCanonicalExercises: async () => {},
        onCreateExercise: async () => true,
        onDeleteExercise: async () => {},
        onCreateModpack: async () => true,
        onDeleteModpack: async () => {},
      }),
    );

    expect(lockedHtml).toContain('ล็อกเฉพาะมินิเกม (Locked)');
    expect(lockedHtml).toContain('ปลดล็อก AI Pose');
    expect(EMOJI_RE.test(lockedHtml)).toBe(false);
  });

  it('renders ExercisePoseDemoModal dynamically for every exercise type with tailored ROM, side, view, and instructions', () => {
    const shFlex = SAMPLE_EXERCISES.find((e) => e.code === 'ELDERLY_SH_FLEX')!;
    const wristEx = SAMPLE_EXERCISES.find((e) => e.code === 'ELDERLY_WRIST_FINGER')!;
    const neckEx = SAMPLE_EXERCISES.find((e) => e.code === 'MOPH_NECK_TILT')!;
    const claspedEx = SAMPLE_EXERCISES.find((e) => e.code === 'ELDERLY_CLASPED_ARM_RAISE')!;

    const flexSpec = buildExercisePoseDemoSpec(shFlex, 'th');
    expect(flexSpec.defaultViewMode).toBe('side');
    expect(flexSpec.maxRomDeg).toBe(180);
    expect(flexSpec.targetPresetDeg).toBe(120);
    expect(flexSpec.canToggleSide).toBe(true);

    const neckSpec = buildExercisePoseDemoSpec(neckEx, 'th');
    expect(neckSpec.defaultViewMode).toBe('front');
    expect(neckSpec.maxRomDeg).toBe(45);
    expect(neckSpec.defaultSide).toBe('BOTH');
    expect(neckSpec.canToggleSide).toBe(false);

    const wristSpec = buildExercisePoseDemoSpec(wristEx, 'th');
    expect(wristSpec.maxRomDeg).toBe(85);
    expect(wristSpec.sliderLabel.th).toContain('ข้อมือ');

    const claspedSpec = buildExercisePoseDemoSpec(claspedEx, 'th');
    expect(claspedSpec.defaultSide).toBe('BOTH');

    const flexModalHtml = renderToStaticMarkup(
      React.createElement(ExercisePoseDemoModal, {
        open: true,
        exercise: shFlex,
        lang: 'th',
        onClose: () => {},
        onLaunchRealCamera: () => {},
      }),
    );

    expect(flexModalHtml).toContain('exercise-pose-demo-modal');
    expect(flexModalHtml).toContain('ยกแขนไปด้านหน้า');
    expect(flexModalHtml).toContain('ELDERLY_SH_FLEX');
    expect(flexModalHtml).toContain('มุมด้านข้าง');
    expect(flexModalHtml).toContain('มุมด้านหน้า');
    expect(flexModalHtml).toContain('น้องหมอเทคสาธิต • 1 เตรียมท่า');
    expect(flexModalHtml).toContain('ขวา (R)');
    expect(flexModalHtml).toContain('0° → 180°');
    expect(flexModalHtml).toContain('0° เตรียมท่า');
    expect(flexModalHtml).toContain('120° เป้าหมาย');
    expect(flexModalHtml).toContain('180° สุดช่วง');
    expect(flexModalHtml).toContain('คำแนะนำท่าฝึก');
    expect(flexModalHtml).toContain('มุมข้อต่อ (ROM)');
    expect(flexModalHtml).toContain('จำนวนครั้งสำเร็จ');
    expect(flexModalHtml).toContain('ปรับองศาแขนมาสคอต');
    expect(flexModalHtml).toContain('จำลองทำท่าสำเร็จ +1 ครั้ง');
    expect(flexModalHtml).toContain('ปิดหน้าต่างทดสอบ');
    expect(EMOJI_RE.test(flexModalHtml)).toBe(false);

    const neckModalHtml = renderToStaticMarkup(
      React.createElement(ExercisePoseDemoModal, {
        open: true,
        exercise: neckEx,
        lang: 'th',
        onClose: () => {},
      }),
    );
    expect(neckModalHtml).toContain('MOPH_NECK_TILT');
    expect(neckModalHtml).toContain('0° → 45°');
    expect(neckModalHtml).toContain('สองข้าง (L+R)');
    expect(neckModalHtml).toContain('ปรับองศาคอและไหล่มาสคอต');
    expect(EMOJI_RE.test(neckModalHtml)).toBe(false);
  });
});
