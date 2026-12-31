// Paolo's zone anchors, derived from steps.mjs (ANCHORS / ZONE_RANGES). Pure; node --test (zones.test.mjs).

import { ANCHORS, ZONE_RANGES } from '../workouts/steps.mjs';

const bpm = (pct, lthr) => Math.round((pct * lthr) / 100);
const watts = (pct, ftp) => Math.round((pct * ftp) / 100);

/** Zone display strings for a set of anchors (FTP + LTHR). */
export function zonesFromAnchors(anchors = ANCHORS) {
  const { ftp, lthr } = { ...ANCHORS, ...anchors };
  const hr = (z) => `${bpm(ZONE_RANGES[z].hr[0], lthr)}–${bpm(ZONE_RANGES[z].hr[1], lthr)} bpm`;
  const pwr = (z) => `${watts(ZONE_RANGES[z].power[0], ftp)}–${watts(ZONE_RANGES[z].power[1], ftp)} W`;
  return {
    Z1: { hr: `<${bpm(ZONE_RANGES.Z1.hr[1], lthr)} bpm`, power: `<${watts(ZONE_RANGES.Z1.power[1], ftp)} W` },
    Z2low: { hr: hr('Z2low'), power: pwr('Z2low') },
    Z2: { hr: hr('Z2'), power: pwr('Z2') },
    Z2top: { hr: hr('Z2top'), power: pwr('Z2top') },
    Z3: { hr: hr('Z3'), power: pwr('Z3') },
    Z4: { hr: hr('Z4'), power: pwr('Z4') },
    Z4top: { hr: hr('Z4top'), power: pwr('Z4top') },
    Z5: { hr: 'max effort, HR lags', power: pwr('Z5') },
  };
}

export const ZONES = zonesFromAnchors(ANCHORS);

/**
 * The zone targets that apply to a workout, from its type, intensity and title.
 * Power is shown for rides only; runs go by heart rate (plan-structure.md: HR for all but Z5).
 * @param {{ title?: string, workoutType?: string | null, intensity?: string | null, sport?: string }} w
 * @param {{ ftp?: number, lthr?: number }} [anchors]
 * @returns {{ zone: string, label: string, target: string }[]}
 */
export function zonesFor(w, anchors = ANCHORS) {
  const zones = anchors === ANCHORS ? ZONES : zonesFromAnchors(anchors);
  const t = `${w.workoutType ?? ''} ${w.intensity ?? ''} ${w.title ?? ''}`.toLowerCase();
  const ride = w.sport === 'ride' || /ride|bike|cycl|zwift/.test(t);
  const chip = (zone, label) => {
    const z = zones[zone];
    return { zone: zone.replace(/(?:top|low)$/, ''), label, target: ride ? `${z.power} · ${z.hr}` : z.hr };
  };
  if (w.sport === 'strength' || w.sport === 'rest' || /strength|lift|rest/.test(t)) return [];
  if (/test-10k|10k test/.test(t)) return [chip('Z4', '10k at goal pace')];
  if (/vo2/.test(t)) return [chip('Z5', 'Intervals'), chip('Z2top', 'Finish: 10–20 min')];
  if (/threshold/.test(t)) return [chip('Z4top', 'Intervals'), chip('Z2top', 'Finish: 10–20 min')];
  if (/tempo|sweet.?spot|z3/.test(t)) return [chip('Z3', 'Main set')];
  if (/long/.test(t)) return ride ? [chip('Z2', 'Mostly'), chip('Z1', 'Easy parts')] : [chip('Z2low', 'Mostly'), chip('Z2top', 'Finish')];
  if (/recovery|\bz1\b/.test(t)) return [chip('Z1', 'Recovery')];
  if (/easy|aerobic|z2|endurance/.test(t)) return ride ? [chip('Z2', 'Steady')] : [chip('Z2low', 'Easy cap')];
  return [];
}
