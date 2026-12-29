/** The map as it was in one year. A feature is there from the year it starts
 * through the year it ends, and an empty side is open. Months and days don't
 * count: whatever was there at any point in the year is shown. */

import { useMemo, useState } from 'react'
import { useLocation } from 'react-router'
import type { CalendarDef } from '../calendars/engine'
import { axisYear, fmtAxisYear, type DateParts } from '../dates/dates'
import type { MapLocationState } from './mapTrail'

export type YearSpan = { from: number | null; to: number | null }

/** `changes`: the years in which the map looks different from the year before. */
export type MapYears = { min: number; max: number; changes: number[] }

export function yearSpan(parts: DateParts, cal: CalendarDef): YearSpan {
  return {
    from: axisYear(cal, parts.start_era_id, parts.start_year),
    to: axisYear(cal, parts.end_era_id, parts.end_year),
  }
}

export function isThere(span: YearSpan, year: number): boolean {
  return (span.from === null || year >= span.from) && (span.to === null || year <= span.to)
}

/** From just before the first change to the last one. Null when nothing ever
 * changes, so there's no year worth picking. */
export function mapYears(spans: YearSpan[], cal: CalendarDef): MapYears | null {
  const found = new Set<number>()
  for (const { from, to } of spans) {
    if (from !== null) found.add(from)
    if (to !== null) found.add(to + 1)
  }
  // The calendar may begin with the first of them, or end before the last.
  const changes = [...found]
    .filter((year) => fmtAxisYear(cal, year) !== null && fmtAxisYear(cal, year - 1) !== null)
    .sort((a, b) => a - b)
  if (changes.length === 0) return null
  return { min: changes[0] - 1, max: changes[changes.length - 1], changes }
}

/** Which year a map page shows. `year` null means all of them at once.
 *
 * Editors start with everything, or a feature would vanish while they work on
 * it. Everyone else (`latest`) starts at the end, with the map as it became. */
export function useMapYear<T extends DateParts & { id: string }>({
  features,
  calendar,
  latest,
  focusId,
}: {
  features: T[] | undefined
  calendar: CalendarDef | null
  latest: boolean
  /** A feature the page was opened for, so it has to be there. */
  focusId: string | null
}) {
  const arrivedWith = (useLocation().state as MapLocationState | null)?.year
  // Undefined until one is picked, here or on the map that led to this one.
  const [picked, setPicked] = useState<number | null | undefined>(arrivedWith)

  const spans = useMemo(
    () => new Map(calendar ? features?.map((f) => [f.id, yearSpan(f, calendar)]) : []),
    [features, calendar],
  )
  const years = useMemo(
    () => (calendar ? mapYears([...spans.values()], calendar) : null),
    [spans, calendar],
  )

  let year: number | null = null
  if (years !== null) {
    if (picked !== undefined) year = picked
    else if (latest) {
      const focus = focusId === null ? undefined : spans.get(focusId)
      year = focus && !isThere(focus, years.max) ? focus.to : years.max
    }
  }

  const shown = useMemo(
    () => (features ?? []).filter((f) => year === null || isThere(spans.get(f.id)!, year)),
    [features, spans, year],
  )
  return { years, year, picked, setYear: setPicked, shown }
}
