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
});
