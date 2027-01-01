// 1-tap swap of a planned run to an equivalent-duration Zwift ride (e.g., when ankle/back pain is >2/10).
// Pure; node --test (swap-zwift.test.mjs).

import { BANK, bankWorkout, impliedWorkout } from '../workouts/bank.mjs';
import { totals } from '../workouts/steps.mjs';

const QUALITY_BANKS = new Set(['threshold-a', 'threshold-b', 'vo2-a', 'vo2-b', 'tempo']);

/**
 * Computes the updated database fields for converting a planned run into a Zwift ride of the same duration.
 * Quality runs (Threshold/VO2/Tempo) keep their bank and level on the bike; easy/long/recovery runs become a
 * steady Z2 (or Z1 recovery) Zwift workout. Returns null when the row is not a run.
 * @param {{ activity_type?: string | null, title?: string | null, description?: string | null, duration?: number | null,
 *           intensity?: string | null, workout_type?: string | null, steps?: Record<string, any> | null }} row
 */
export function swapRunToZwiftFields(row) {
  if (String(row?.activity_type ?? '').toLowerCase() !== 'run') return null;
  const duration = typeof row.duration === 'number' && row.duration > 0 ? Math.round(row.duration) : 45;
  const implied = impliedWorkout({
    sport: 'run',
    workoutType: row.workout_type,
    title: row.title,
    description: row.description,
    intensity: row.intensity,
  });
  const bank = row.steps?.bank ?? implied?.bank ?? 'easy';
  const level = typeof row.steps?.level === 'number' ? row.steps.level : (implied?.level ?? 0);

  let steps;
  let workoutType;
  let title;
  let intensity;
  if (QUALITY_BANKS.has(bank)) {
    steps = bankWorkout(bank, 'ride', level, duration);
    workoutType = `ride-${bank}`;
    title = `🚴 ${BANK[bank].name} Zwift`;
    intensity = row.intensity || BANK[bank].describe(level);
  } else {
    const recovery = implied?.zone === 'Z1' || String(row.workout_type ?? '').toLowerCase() === 'recovery';
    steps = bankWorkout('easy', 'ride', 0, duration, { reps: 0, ...(recovery ? { zone: 'Z1' } : {}) });
    workoutType = recovery ? 'recovery' : 'ride-z2';
    title = recovery ? '🚴 Recovery Zwift' : '🚴 Easy Zwift';
    intensity = recovery ? 'Z1' : 'Z2';
  }

  const t = totals(steps);
  const swapNote = 'Swapped from run to Zwift.';
  const prevDesc = String(row.description ?? '').trim();
  const description = prevDesc ? (prevDesc.includes(swapNote) ? prevDesc : `${swapNote}\n${prevDesc}`) : swapNote;
  const adaptedFrom = {
    title: row.title ?? null,
    sport: 'run',
    workoutType: row.workout_type ?? null,
    duration: row.duration ?? null,
    reason: 'swap-zwift',
  };

  return {
    activityType: 'ride',
    title,
    description,
    duration,
    intensity,
    workoutType,
    tss: t.tss,
    steps,
    adaptedFrom,
  };
}
