import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { eventHeight, eventLanes, eventLaneStyle, eventTextLayout, TimeGridEvent } from '../src'

describe('eventTextLayout', () => {
  it('keeps a short event on one line, no taller than the card', () => {
    expect(eventTextLayout(12)).toEqual({ kind: 'line', titleLines: 1, lineHeight: 12 })
    expect(eventTextLayout(24)).toEqual({ kind: 'line', titleLines: 1, lineHeight: 14 })
  })
  it('wraps the name over the lines that the time leaves', () => {
    expect(eventTextLayout(32).titleLines).toBe(1)
    expect(eventTextLayout(45).titleLines).toBe(2)
    expect(eventTextLayout(45, false).titleLines).toBe(3)
  })
})

describe('eventLanes', () => {
  it('puts overlapping events side by side and leaves the others at full width', () => {
    const lanes = eventLanes([
      { from: 600, to: 660 },
      { from: 990, to: 1050 },
      { from: 1020, to: 1080 },
    ])
    expect(lanes).toEqual([{ lane: 0, lanes: 1 }, { lane: 0, lanes: 2 }, { lane: 1, lanes: 2 }])
  })
  it('does not split events that only touch', () => {
    expect(eventLanes([{ from: 585, to: 600 }, { from: 600, to: 645 }])).toEqual([{ lane: 0, lanes: 1 }, { lane: 0, lanes: 1 }])
  })
  it('uses a column again once it is free', () => {
    const lanes = eventLanes([{ from: 0, to: 100 }, { from: 10, to: 40 }, { from: 50, to: 90 }])
    expect(lanes.map((l) => l.lane)).toEqual([0, 1, 1])
    expect(lanes.every((l) => l.lanes === 2)).toBe(true)
  })
  it('gives each column its share of the day, with a free strip at the right', () => {
    expect(eventLaneStyle({ lane: 0, lanes: 2 })).toEqual({ left: 'calc((100% - 12px) * 0)', width: 'calc((100% - 12px) * 0.5 - 2px)' })
    expect(eventLaneStyle({ lane: 1, lanes: 2 })).toEqual({ left: 'calc((100% - 12px) * 0.5)', width: 'calc((100% - 12px) * 0.5 - 0px)' })
  })
})

describe('eventHeight', () => {
  it('ends a little before the next event, and never under one line', () => {
    expect(eventHeight(48)).toBe(45)
    expect(eventHeight(8)).toBe(10)
  })
})

describe('TimeGridEvent', () => {
  it('shows the full time under the name, and the short time on one line', () => {
    const { rerender } = render(<TimeGridEvent name="Team lunch" time="12:00–13:00" shortTime="12:00" height={48} />)
    expect(screen.getByText('12:00–13:00')).toBeInTheDocument()
    rerender(<TimeGridEvent name="Team lunch" time="12:00–13:00" shortTime="12:00" height={20} />)
    expect(screen.queryByText('12:00–13:00')).not.toBeInTheDocument()
    expect(screen.getByText('12:00')).toBeInTheDocument()
  })
  it('is a button when it opens', async () => {
    const open = vi.fn()
    render(<TimeGridEvent as="button" name="Trip" height={48} onClick={open} />)
    await userEvent.click(screen.getByRole('button', { name: 'Trip' }))
    expect(open).toHaveBeenCalledOnce()
  })
})
