import type { ComponentProps, ReactNode } from 'react'
import { cn } from '../../lib/cn'
import { eventTextLayout } from './timeGridMath'

interface EventText {
  /** The event's name. It starts at the top left of the card and wraps while there is room. */
  name: string
  /** The time under the name, for example "10:00–11:00". */
  time?: string
  /** The time after the name when the card has one line. Default: `time`. */
  shortTime?: string
  /** A small mark after the name. */
  badge?: ReactNode
  /** The card's height in px: its length on the grid. It decides how the text fits. */
  height: number
}

export type TimeGridEventProps = EventText &
  (({ as?: 'div' } & Omit<ComponentProps<'div'>, 'children'>) | ({ as: 'button' } & Omit<ComponentProps<'button'>, 'children' | 'name'>))

/**
 * An event on a day or week time grid. Set its place with `style` (`top`, and `eventLaneStyle()` for the column);
 * use `as="button"` when it opens or moves.
 *
 * @example <TimeGridEvent name="Team lunch" time="12:00–13:00" shortTime="12:00" height={48} style={{ top: 96 }} />
 */
export function TimeGridEvent({ name, time, shortTime = time, badge, height, ...rest }: TimeGridEventProps) {
  const { kind, titleLines, lineHeight } = eventTextLayout(height, Boolean(time))
  const className = cn(
    // A button centres its content by default; an event's name belongs at the top.
    'absolute flex flex-col items-stretch justify-start overflow-hidden rounded-badge border-l-[3px] border-line-strong bg-surface-raised px-1.5 text-left text-caption text-ink',
    kind === 'line' ? 'justify-center' : 'py-px',
    rest.className,
  )
  const style = { ...rest.style, height, lineHeight: `${lineHeight}px` }
  const text =
    kind === 'line' ? (
      <span className="flex min-w-0 items-center gap-1">
        <span className="min-w-0 truncate">
          <span className="font-semibold">{name}</span>
          {shortTime && <span className="opacity-75"> {shortTime}</span>}
        </span>
        {badge}
      </span>
    ) : (
      <>
        <span className="flex min-w-0 items-start gap-1">
          <span
            className="min-w-0 overflow-hidden font-semibold [overflow-wrap:anywhere] [display:-webkit-box] [-webkit-box-orient:vertical]"
            style={{ WebkitLineClamp: titleLines }}
          >
            {name}
          </span>
          {badge}
        </span>
        {time && <span className="truncate opacity-75">{time}</span>}
      </>
    )
  if (rest.as === 'button') {
    const { as: _as, ...button } = rest
    return (
      <button type="button" {...button} className={className} style={style}>
        {text}
      </button>
    )
  }
  const { as: _as, ...div } = rest
  return (
    <div {...div} className={className} style={style}>
      {text}
    </div>
  )
}
