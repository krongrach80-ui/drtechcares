import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('SmartRehabKioskUI per-exercise completion flow', () => {
  it('never opens the per-exercise SessionVictoryCelebrationCard popup or per-set LINE toast while preserving auto-advance and overall completion', () => {
    const filePath = resolve(process.cwd(), 'src/components/SmartRehabKioskUI.tsx');
    const source = readFileSync(filePath, 'utf8');

    expect(source).not.toContain('SessionVictoryCelebrationCard');
    expect(source).not.toContain('setVictoryModalOpen');
    expect(source).not.toContain('victoryModalOpen');
    expect(source).not.toContain("titleTh: 'ฝึกกายภาพสำเร็จครบเซต!'");

    // Preserve auto-advance to next exercise and final overall course completion callback
    expect(source).toContain('setSelectedExercise(nextUncompletedExercise)');
    expect(source).toContain('onAllExercisesCompletedRef.current?.()');
  });
});

