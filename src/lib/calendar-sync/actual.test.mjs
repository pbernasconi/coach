import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actualFromActivity, zoneOf } from './actual.mjs';

const ride = {
  strava_activity_id: '123',
  name: 'Zwift - z2 - 1.5 hours',
  sport_type: 'VirtualRide',
  distance: 33600,
  moving_time: 3600,
  elapsed_time: 3720,
  start_date_local: '2026-12-17T15:02',
  timezone: '(GMT-08:00) America/Los_Angeles',
  average_heartrate: 131.4,
  weighted_average_watts: 172.2,
  tss: 54.6,
};

test('a ride: name and numbers, its real start and length, a link to its page', () => {
  const a = actualFromActivity(ride, 'https://coach.example/');
  assert.equal(a.title, '🚴 Zwift - z2 - 1.5 hours · 33.6 km · 1:00');
  assert.deepEqual([a.date, a.time, a.timeZone, a.minutes], ['2026-12-17', '15:02', 'America/Los_Angeles', 62]);
  assert.deepEqual(a.lines, ['33.6 km · 1:00', '131 bpm · NP 172 W · TSS 55']);
  assert.equal(a.url, 'https://coach.example/activities/123');
});

test('a run shows its pace; a lift with no distance shows only its time', () => {
  const run = actualFromActivity({ ...ride, sport_type: 'Run', name: 'Easy run', distance: 10000, moving_time: 3000 }, 'https://c');
  assert.deepEqual(run.lines, ['10.0 km · 0:50 · 5:00/km', '131 bpm · TSS 55']);
  const lift = actualFromActivity({ ...ride, sport_type: 'WeightTraining', name: 'Upper', distance: 0, moving_time: 2700 }, 'https://c');
  assert.equal(lift.title, '🏋️ Upper · 0:45');
});

test('no start time or zone: the event keeps the planned time', () => {
  const a = actualFromActivity({ ...ride, start_date_local: null, timezone: null }, 'https://c');
  assert.equal(a.time, null);
  assert.equal(zoneOf('nonsense'), null);
});
