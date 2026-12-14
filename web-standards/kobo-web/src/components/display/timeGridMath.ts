/** The line height of an event's text in px (the caption role), and the space above and below it. */
export const EVENT_LINE = 14
const PAD = 1

/**
 * How the text of an event fits its height: `line` is one line with the start time after the name, `stack` is the
 * name on as many lines as fit with the time under it. Both start at the top of the card.
 */
export function eventTextLayout(height: number, hasTime = true): { kind: 'line' | 'stack'; titleLines: number; lineHeight: number } {
  const lines = Math.floor((height - 2 * PAD) / EVENT_LINE)
  if (lines < 2) return { kind: 'line', titleLines: 1, lineHeight: Math.max(1, Math.min(EVENT_LINE, height)) }
  return { kind: 'stack', titleLines: hasTime ? lines - 1 : lines, lineHeight: EVENT_LINE }
}

export interface EventLane {
  /** The event's column, from 0. */
  lane: number
  /** How many columns its group of overlapping events has. */
  lanes: number
}

/**
 * Side-by-side columns for the events of one day, in the order given: events that overlap never cover each other's
 * name. Events that only touch (one ends when the next starts) keep the full width.
 */
export function eventLanes(spans: { from: number; to: number }[]): EventLane[] {
  const out: EventLane[] = spans.map(() => ({ lane: 0, lanes: 1 }))
  const order = spans.map((span, index) => ({ ...span, index })).sort((a, b) => a.from - b.from || b.to - a.to)
  let group: number[] = []
  let ends: number[] = []
  const close = () => {
    for (const index of group) out[index] = { lane: out[index]?.lane ?? 0, lanes: ends.length }
    group = []
    ends = []
  }
  for (const { from, to, index } of order) {
    if (group.length > 0 && ends.every((end) => end <= from)) close()
    const free = ends.findIndex((end) => end <= from)
    const lane = free < 0 ? ends.length : free
    ends[lane] = to
    out[index] = { lane, lanes: 1 }
    group.push(index)
  }
  close()
  return out
}

/** The left edge and width of a column in the day, with a small gap on both sides. */
export function eventLaneStyle({ lane, lanes }: EventLane): { left: string; width: string } {
  return { left: `calc(${(lane / lanes) * 100}% + 3px)`, width: `calc(${100 / lanes}% - 6px)` }
}
