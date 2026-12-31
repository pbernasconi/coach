import { test } from 'node:test';
import assert from 'node:assert/strict';
import { swapRunToZwiftFields } from './swap-zwift.mjs';
import { validate } from '../workouts/steps.mjs';
import { toZwo } from '../workouts/zwo.mjs';

test('swapping an easy or long run produces a valid Z2 Zwift workout of the same duration', () => {
  const out = swapRunToZwiftFields({
    activity_type: 'run',
    title: '🏃 Easy run',
    description: 'Stay below 147 bpm.',
    duration: 45,
    intensity: 'Z2',
    workout_type: 'run-easy',
    steps: null,
  });
  assert.ok(out);
  assert.equal(out.activityType, 'ride');
  assert.equal(out.workoutType, 'ride-z2');
  assert.equal(out.title, '🚴 Easy Zwift');
  assert.equal(out.duration, 45);
  assert.deepEqual(validate(out.steps), []);
  assert.match(toZwo(out.steps), /<sportType>bike<\/sportType>/);
  assert.match(out.description, /^Swapped from run to Zwift\./);
  assert.equal(out.adaptedFrom.reason, 'swap-zwift');
});

test('swapping a quality run keeps its bank and level on the bike', () => {
  const out = swapRunToZwiftFields({
    activity_type: 'run',
    title: '🏃 VO2 A run',
    duration: 60,
    workout_type: 'run-vo2-a',
    steps: { version: 1, sport: 'run', bank: 'vo2-a', level: 2, steps: [] },
  });
  assert.ok(out);
  assert.equal(out.workoutType, 'ride-vo2-a');
  assert.equal(out.title, '🚴 VO2 A Zwift');
  assert.equal(out.steps.sport, 'ride');
  assert.equal(out.steps.bank, 'vo2-a');
  assert.equal(out.steps.level, 2);
  assert.deepEqual(validate(out.steps), []);
});

test('non-run workouts cannot be swapped with swapRunToZwiftFields', () => {
  assert.equal(swapRunToZwiftFields({ activity_type: 'ride', title: 'Long ride', duration: 120 }), null);
  assert.equal(swapRunToZwiftFields({ activity_type: 'strength', title: 'Heavy barbell', duration: 60 }), null);
});
