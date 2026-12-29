import { IconPlayerSkipBack, IconPlayerSkipForward } from '@tabler/icons-react'
import { Button, IconButton, Slider } from '../../components/ui'
import type { CalendarDef } from '../calendars/engine'
import { fmtAxisYear } from '../dates/dates'
import type { MapYears } from './mapYears'

/** Picks the year a map shows. Only for maps with something dated on them. */
export function MapYearBar({
  calendar,
  years,
  year,
  onChange,
}: {
  calendar: CalendarDef
  years: MapYears
  year: number | null
  onChange(year: number | null): void
}) {
  const label = year === null ? '' : (fmtAxisYear(calendar, year) ?? '')
  // The year may come from the map before this one, and lie outside.
  const min = year === null ? years.min : Math.min(years.min, year)
  const max = year === null ? years.max : Math.max(years.max, year)
  const previous = [min, ...years.changes].filter((y) => year !== null && y < year).pop()
  const next = years.changes.find((y) => year !== null && y > year)

  return (
    <div
      role="group"
      aria-label="Map year"
      className={`pointer-events-auto flex items-center gap-1 rounded-lg border border-hairline bg-surface/90 p-1 shadow-md backdrop-blur ${
        year === null ? '' : 'w-full max-w-xl'
      }`}
    >
      {year !== null && (
        <>
          <IconButton
            size="sm"
            label="Previous change"
            icon={IconPlayerSkipBack}
            disabled={previous === undefined}
            onClick={() => onChange(previous!)}
          />
          <span className="min-w-16 text-center font-display text-sm font-semibold whitespace-nowrap text-ink">
            {label}
          </span>
          <Slider
            aria-label="Year"
            className="min-w-0 flex-1 px-2"
            value={year}
            onValueChange={onChange}
            min={min}
            max={max}
            marks={years.changes}
            valueText={label}
          />
          <IconButton
            size="sm"
            label="Next change"
            icon={IconPlayerSkipForward}
            disabled={next === undefined}
            onClick={() => onChange(next!)}
          />
        </>
      )}
      {/* One button for both ways, so it keeps the keyboard focus. */}
      <Button
        size="sm"
        variant="ghost"
        onClick={() => onChange(year === null ? years.max : null)}
      >
        {year === null ? 'Show one year' : 'Show all'}
      </Button>
    </div>
  )
}
