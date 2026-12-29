import { useMemo } from 'react'
import { SectionRule } from '../../components/ui'
import { type CalendarDraft, draftToPayload } from './calendarDraft'
import {
  axisYearOf,
  baseYearLength,
  type CalendarDef,
  fromWorldDay,
  weekdayOf,
} from './engine'
import { plural } from './plural'

/** Live preview panel for the calendar builder (v1.10 T4.2).
 *
 * Everything shown is computed from the DRAFT through engine.ts pure functions
 * — no date math is reimplemented here, and engine.ts / the golden fixtures are
 * untouched. The draft is run through the EXISTING `draftToPayload` seam first,
 * so an incomplete/invalid draft yields a quiet placeholder instead of a crash
 * or a NaN; a structurally-complete draft is mapped (index = position, the same
 * convention as `engineDefFrom`) into the engine's CalendarDef.
 *
 * Sample date: we pick a FIXED world-day — the calendar's own anchor plus half
 * a base year — and push it back through `fromWorldDay`/`weekdayOf`. It is
 * deterministic (no wall clock, so tests are stable) and TRUE by construction:
 * it is exactly the date the engine reports for that day, mid-year 1.
 *
 * Leap example: leap rules fire on continuous AXIS years, not each era's own
 * displayed numbering. We take the first firing axis year (>= 1), then convert
 * it back to a displayed era+year via `axisYearOf` (see `displayedForAxisYear`)
 * — so in a count-down or interior era the shown year is the engine's true
 * displayed year, not a naive multiple of the cycle. */

interface StripMonth {
  name: string
  days: number
  isIntercalary: boolean
  pct: number
}

interface LeapInfo {
  displayedYear: number
  eraAbbreviation: string
  monthName: string
  dayDelta: number
}

interface Preview {
  sample: string
  strip: StripMonth[]
  baseYearLength: number
  leap: LeapInfo | null
}

/** Draft -> engine CalendarDef via the existing validated payload seam.
 * Returns null when the draft can't yet describe a usable calendar (invalid
 * per draftToPayload, or no eras/months). Out-of-range leap-rule months (a
 * half-made rule) are dropped so engine calls never index a missing month. */
function defFromDraft(draft: CalendarDraft): CalendarDef | null {
  const result = draftToPayload(draft)
  if ('error' in result) return null
  const p = result.payload
  if (p.eras.length === 0 || p.months.length === 0) return null
  const months = p.months.map((m, i) => ({
    position: i,
    name: m.name,
    day_count: m.day_count,
    is_intercalary: m.is_intercalary ?? false,
  }))
  return {
    anchor_day_offset: p.anchor_day_offset ?? 0,
    epoch_weekday: p.epoch_weekday ?? 0,
    eras: p.eras.map((e, i) => ({
      id: e.id ?? null,
      position: i,
      name: e.name,
      abbreviation: e.abbreviation,
      year_count: e.year_count ?? null,
      counts_backward: e.counts_backward ?? false,
    })),
    months,
    weekdays: p.weekdays ?? [],
    leap_rules: (p.leap_rules ?? [])
      .filter((r) => r.month_index >= 0 && r.month_index < months.length)
      .map((r) => ({
        every_n_years: r.every_n_years,
        month_position: r.month_index,
        day_delta: r.day_delta,
      })),
  }
}

/** Inverse of axisYearOf using only the exported engine function: for each era
 * we read its year-1 axis and its per-year step from axisYearOf itself, project
 * the target back to a candidate displayed year, then VERIFY it round-trips —
 * so the result is the engine's truth even for count-down / interior eras. */
function displayedForAxisYear(
  def: CalendarDef,
  axisYear: number,
): { eraPos: number; year: number } | null {
  for (let e = 0; e < def.eras.length; e++) {
    const yearOneAxis = axisYearOf(def, e, 1)
    const step = axisYearOf(def, e, 2) - yearOneAxis // +1 forward, -1 backward
    if (step === 0) continue
    const year = 1 + Math.round((axisYear - yearOneAxis) / step)
    const era = def.eras[e]
    if (
      year >= 1 &&
      (era.year_count == null || year <= era.year_count) &&
      axisYearOf(def, e, year) === axisYear
    ) {
      return { eraPos: e, year }
    }
  }
  return null
}

function formatSample(def: CalendarDef): string {
  const worldDay = def.anchor_day_offset + Math.floor(baseYearLength(def) / 2)
  const [eraPos, year, monthPos, day] = fromWorldDay(def, worldDay)
  const weekdayIndex = weekdayOf(def, worldDay)
  const weekday = weekdayIndex == null ? null : def.weekdays[weekdayIndex]
  const lead = weekday ? `${weekday}, ` : ''
  return `${lead}${def.months[monthPos].name} ${day}, Year ${year} ${def.eras[eraPos].abbreviation}`
}

function leapExample(def: CalendarDef): LeapInfo | null {
  const rules = def.leap_rules.filter((r) => r.day_delta !== 0)
  if (rules.length === 0) return null
  // Each rule first fires at axis year === its cycle length; the earliest
  // across rules is the smallest cycle. (axisYear % every_n_years === 0.)
  const axisYear = Math.min(...rules.map((r) => r.every_n_years))
  const rule = rules.find((r) => axisYear % r.every_n_years === 0)
  if (!rule) return null
  const displayed = displayedForAxisYear(def, axisYear)
  if (!displayed) return null
  return {
    displayedYear: displayed.year,
    eraAbbreviation: def.eras[displayed.eraPos].abbreviation,
    monthName: def.months[rule.month_position].name,
    dayDelta: rule.day_delta,
  }
}

function computePreview(draft: CalendarDraft): Preview | null {
  const def = defFromDraft(draft)
  if (!def) return null
  try {
    const total = baseYearLength(def)
    if (!Number.isFinite(total) || total <= 0) return null
    const strip = def.months.map((m) => ({
      name: m.name,
      days: m.day_count,
      isIntercalary: m.is_intercalary,
      pct: (m.day_count / total) * 100,
    }))
    return {
      sample: formatSample(def),
      strip,
      baseYearLength: total,
      leap: leapExample(def),
    }
  } catch {
    // Any engine throw on a still-being-edited draft -> quiet placeholder.
    return null
  }
}

function deltaPhrase(dayDelta: number): string {
  const magnitude = Math.abs(dayDelta)
  const unit = magnitude === 1 ? 'day' : 'days'
  const sign = dayDelta > 0 ? '+' : '−' // U+2212 minus, not a hyphen
  return `${sign}${magnitude} ${unit}`
}

export default function CalendarPreview({ draft }: { draft: CalendarDraft }) {
  const preview = useMemo(() => computePreview(draft), [draft])

  return (
    <section
      aria-label="Calendar preview"
      className="space-y-3 rounded border border-dashed border-hairline bg-surface/40 p-3"
    >
      <SectionRule>Preview</SectionRule>
      {preview == null ? (
        <p className="text-xs text-ink-faint">
          Add at least one era and one month to preview this calendar.
        </p>
      ) : (
        <div className="space-y-3">
          <div className="space-y-1">
            <p className="text-xs text-ink-faint">Sample date</p>
            <p className="font-display text-sm text-ink">{preview.sample}</p>
          </div>

          <div className="space-y-1">
            <p className="text-xs text-ink-faint">Months across a year</p>
            <div
              role="list"
              aria-label="Month lengths"
              className="flex h-6 overflow-hidden rounded bg-surface"
            >
              {preview.strip.map((month, i) => (
                <div
                  key={i}
                  role="listitem"
                  aria-label={`${month.name}: ${month.days} ${
                    month.days === 1 ? 'day' : 'days'
                  }${month.isIntercalary ? ', intercalary' : ''}`}
                  title={`${month.name}: ${month.days} ${
                    month.days === 1 ? 'day' : 'days'
                  }${month.isIntercalary ? ' (intercalary)' : ''}`}
                  style={{ width: `${month.pct}%` }}
                  className={
                    month.isIntercalary
                      ? 'border border-dashed border-primary bg-primary/10'
                      : i % 2 === 0
                        ? 'bg-primary/40'
                        : 'bg-primary/25'
                  }
                />
              ))}
            </div>
          </div>

          <div className="space-y-1">
            <p className="text-xs text-ink-faint">Year length</p>
            <p className="text-sm text-ink">
              {plural(preview.baseYearLength, 'day')} per year
            </p>
            {preview.leap && (
              <p className="text-sm text-ink-muted">
                Year {preview.leap.displayedYear} {preview.leap.eraAbbreviation} is
                a leap year: {deltaPhrase(preview.leap.dayDelta)} in{' '}
                {preview.leap.monthName}.
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
