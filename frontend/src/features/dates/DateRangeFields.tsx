import { useId } from 'react'
import type { CalendarDef } from '../calendars/engine'
import { Select } from '../../components/ui'
import { dateSideError, type DateRangeDraft } from './dates'

const inputCls =
  'w-16 rounded border border-hairline bg-ground px-1.5 py-0.5 text-xs text-ink focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none'

const fieldLabelCls = 'text-xs text-ink-muted'

/** Era + year + month + day inputs for an in-world date range, driven by
 * the world's ACTIVE calendar. Fully controlled. While the calendar is
 * loading (null) it renders the plain numeric fallback so forms never
 * block on the calendars query.
 *
 * Every control gets a small visible label (Era/Year/Month/Day) above it,
 * htmlFor-linked to a per-instance id (via useId — two DateRangeFields can
 * mount at once, e.g. an open "add relationship" form alongside an "edit
 * relationship" row, so ids must never collide). The pre-existing
 * aria-labels ("start year", "end era", ...) are left untouched: they're
 * what existing tests query by, and a separate <label for> doesn't change
 * an element's accessible name when aria-label is already present. */
export default function DateRangeFields({
  dates,
  onChange,
  calendar,
}: {
  dates: DateRangeDraft
  onChange: (dates: DateRangeDraft) => void
  calendar: CalendarDef | null
}) {
  const uid = useId()
  const patch = (key: keyof DateRangeDraft) => (value: string) =>
    onChange({ ...dates, [key]: value })

  const numField = (key: keyof DateRangeDraft, ariaLabel: string, display: string) => {
    const id = `${uid}-${key}`
    return (
      <span className="inline-flex flex-col items-start gap-0.5">
        <label htmlFor={id} className={fieldLabelCls}>
          {display}
        </label>
        <input
          id={id}
          aria-label={ariaLabel}
          inputMode="numeric"
          className={inputCls}
          value={dates[key]}
          onChange={(e) => patch(key)(e.target.value)}
        />
      </span>
    )
  }

  if (!calendar) {
    return (
      <div className="flex flex-wrap items-end gap-1 text-xs text-ink-muted">
        <span>from</span>
        <span data-testid="date-start" className="flex flex-wrap items-end gap-1">
          {numField('sy', 'start year', 'Year')}
          {numField('sm', 'start month', 'Month')}
          {numField('sd', 'start day', 'Day')}
        </span>
        <span>to</span>
        <span data-testid="date-end" className="flex flex-wrap items-end gap-1">
          {numField('ey', 'end year', 'Year')}
          {numField('em', 'end month', 'Month')}
          {numField('ed', 'end day', 'Day')}
        </span>
      </div>
    )
  }

  const side = (label: 'start' | 'end', e: keyof DateRangeDraft,
    y: keyof DateRangeDraft, m: keyof DateRangeDraft, d: keyof DateRangeDraft) => {
    const error = dateSideError(calendar, dates, label)
    const eraId = `${uid}-${e}`
    const monthId = `${uid}-${m}`
    return (
      <span data-testid={`date-${label}`} className="flex flex-wrap items-end gap-1">
        <span className="inline-flex flex-col items-start gap-0.5">
          <label htmlFor={eraId} className={fieldLabelCls}>
            Era
          </label>
          <Select
            id={eraId}
            size="sm"
            aria-label={`${label} era`}
            items={[
              { value: '', label: '—' },
              ...calendar.eras.map((era) => ({ value: era.id ?? '', label: era.abbreviation })),
            ]}
            value={dates[e]}
            onValueChange={patch(e)}
          />
        </span>
        {numField(y, `${label} year`, 'Year')}
        <span className="inline-flex flex-col items-start gap-0.5">
          <label htmlFor={monthId} className={fieldLabelCls}>
            Month
          </label>
          <Select
            id={monthId}
            size="sm"
            aria-label={`${label} month`}
            items={[
              { value: '', label: '—' },
              ...calendar.months.map((month) => ({
                value: String(month.position + 1),
                label: `${month.name}${month.is_intercalary ? ' *' : ''}`,
              })),
            ]}
            value={dates[m]}
            onValueChange={patch(m)}
          />
        </span>
        {numField(d, `${label} day`, 'Day')}
        {error && <span className="text-danger">{error}</span>}
      </span>
    )
  }

  return (
    <div className="flex flex-wrap items-end gap-1 text-xs text-ink-muted">
      <span>from</span>
      {side('start', 'se', 'sy', 'sm', 'sd')}
      <span>to</span>
      {side('end', 'ee', 'ey', 'em', 'ed')}
    </div>
  )
}
