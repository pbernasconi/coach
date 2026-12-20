// A Strava activity row as the calendar shows a done workout (push.mjs doneEventFor). Pure; actual.test.mjs.

import { sportOfStrava } from '../plan/week.mjs';

const EMOJI = { run: '🏃', ride: '🚴', swim: '🏊', hike: '🥾', walk: '🚶', strength: '🏋️', yoga: '🧘' };

/** Seconds as 'H:MM' (or 'M:SS' under an hour for a pace). */
const hm = (s) => `${Math.floor(s / 3600)}:${String(Math.round((s % 3600) / 60)).padStart(2, '0')}`;
const ms = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

/** The IANA zone in Strava's timezone field, '(GMT-08:00) America/Los_Angeles'. */
export function zoneOf(timezone) {
  const m = /\)\s*(\S+)$/.exec(String(timezone ?? ''));
  return m ? m[1] : null;
}

/**
 * @param {Record<string, any>} a  strava_activities row; start_date_local as 'YYYY-MM-DDTHH:MM' (local wall-clock)
 * @param {string} coachUrl
 * @returns {import('./push.mjs').Actual}
 */
export function actualFromActivity(a, coachUrl) {
  const sport = sportOfStrava(a.sport_type);
  const name = String(a.name ?? '').trim() || 'Workout';
  const moving = Number(a.moving_time ?? 0);
  const km = Number(a.distance ?? 0) / 1000;
  const stats = [];
  if (km >= 0.1) stats.push(`${km.toFixed(1)} km`);
  if (moving > 0) stats.push(hm(moving));
  if (sport === 'run' && km >= 0.5 && moving > 0) stats.push(`${ms(moving / km)}/km`);
  const effort = [];
  if (a.average_heartrate) effort.push(`${Math.round(a.average_heartrate)} bpm`);
  // Watts only for a ride: a run's power (the watch's estimate) says little next to its pace.
  if (sport === 'ride' && a.weighted_average_watts) effort.push(`NP ${Math.round(a.weighted_average_watts)} W`);
  else if (sport === 'ride' && a.average_watts) effort.push(`${Math.round(a.average_watts)} W`);
  if (a.tss) effort.push(`TSS ${Math.round(a.tss)}`);
  const up = Number(a.total_elevation_gain ?? 0);
  if (up >= 50) effort.push(`${Math.round(up)} m up`);

  const stamp = String(a.start_date_local ?? '');
  const hasTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(stamp);
  const seconds = Number(a.elapsed_time ?? 0) || moving;
  return {
    title: [`${EMOJI[sport] ?? '🏅'} ${name}`, ...stats.slice(0, 2)].join(' · '),
    date: hasTime ? stamp.slice(0, 10) : null,
    time: hasTime ? stamp.slice(11, 16) : null,
    timeZone: zoneOf(a.timezone),
    minutes: seconds > 0 ? Math.round(seconds / 60) : null,
    lines: [stats.join(' · '), effort.join(' · ')].filter(Boolean),
    url: `${coachUrl.replace(/\/$/, '')}/activities/${encodeURIComponent(String(a.strava_activity_id))}`,
  };
}
