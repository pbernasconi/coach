import type { ComponentProps, ReactNode } from 'react'
import { cn } from '../../lib/cn'
import { eventTextLayout } from './timeGridMath'

/** The colours of an event, as CSS colours. */
export interface EventColors {
  bar: string
  fill: string
  ink: string
}

interface EventText {
  /** The event's name. It starts at the top left of the card and wraps while there is room. */
  name: string
  /** The time under the name, for example "10:00–11:00". */
  time?: string
  /** The time after the name when the card has one line. Default: `time`. */
  shortTime?: string
  /** A small mark after the name. */
  badge?: ReactNode
  /** The colours of a category. Default: the `event` tokens. */
  colors?: EventColors
  /** The card's height in px (`eventHeight()`). It decides how the text fits. */
  height: number
}

export type TimeGridEventProps = EventText &
  (({ as?: 'div' } & Omit<ComponentProps<'div'>, 'children'>) | ({ as: 'button' } & Omit<ComponentProps<'button'>, 'children' | 'name'>))

/**
 * An event on a day or week time grid. Set its place with `style` (`top`, and `eventLaneStyle()` for the column);
 * use `as="button"` when it opens or moves.
 *
 * @example <TimeGridEvent name="Team lunch" time="12:00–13:00" shortTime="12:00" height={45} style={{ top: 96 }} />
 */
export function TimeGridEvent({ name, time, shortTime = time, badge, colors, height, ...rest }: TimeGridEventProps) {
  const { kind, titleLines, lineHeight } = eventTextLayout(height, Boolean(time))
  const className = cn(
    // A button centres its content by default; an event's name belongs at the top.
    'absolute flex flex-col items-stretch justify-start overflow-hidden rounded-badge bg-event-fill pr-1 pl-2 text-left text-caption font-medium text-event-ink',
    kind === 'line' ? 'justify-center' : 'pt-[2.5px]',
    rest.className,
  )
  const style = { ...(colors && { background: colors.fill, color: colors.ink }), ...rest.style, height, lineHeight: `${lineHeight}px` }
  const timeClass = cn('text-micro font-normal tabular-nums', colors ? 'opacity-75' : 'text-event-ink-muted')
  const timeStyle = { lineHeight: `${lineHeight}px` }
  const content = (
    <>
      {/* A straight bar that the card's corners cut, not a border: a border would curve on its inner edge. */}
      <span aria-hidden className="absolute inset-y-0 left-0 w-1 bg-event-bar" style={colors && { background: colors.bar }} />
      {kind === 'line' ? (
        <span className="flex min-w-0 items-center gap-1">
          <span className="min-w-0 truncate">
            {name}
            {shortTime && (
              <span className={timeClass} style={timeStyle}>
                {' '}
                {shortTime}
              </span>
            )}
          </span>
          {badge}
        </span>
      ) : (
        <>
          <span className="flex min-w-0 items-start gap-1">
            <span
              className="min-w-0 overflow-hidden [overflow-wrap:anywhere] [display:-webkit-box] [-webkit-box-orient:vertical]"
              style={{ WebkitLineClamp: titleLines }}
            >
              {name}
            </span>
            {badge}
          </span>
          {time && (
            <span className={cn('truncate', timeClass)} style={timeStyle}>
              {time}
            </span>
          )}
        </>
      )}
    </>
  )
  if (rest.as === 'button') {
    const { as: _as, ...button } = rest
    return (
      <button type="button" {...button} className={className} style={style}>
        {content}
      </button>
    )
  }
  const { as: _as, ...div } = rest
  return (
    <div {...div} className={className} style={style}>
      {content}
    </div>
  )
}
