import { useId } from 'react'
import type { CalendarDef } from '../calendars/engine'
import { ErrorText, Input, Label, Select } from '../../components/ui'
import { dateSideError, isDatePart, type DateRangeDraft } from './dates'

/** Era + year + month + day inputs for an in-world date range, driven by the
 * world's ACTIVE calendar. Fully controlled. While the calendar is loading
 * (null) it renders the numeric fallback (no era column, month is a plain
 * number) so forms never block on the calendars query.
 *
 * The four columns become two rows of two where there's no room for them (the
 * map sidebar).
 *
 * Layout: two grouped <fieldset>s ("From" / "To"), each a consistent grid
 * (Era · Year · Month · Day when a calendar is active; Year · Month · Day in
 * the fallback), with the two groups sharing one help line. A visible Label is
 * the SOLE accessible name for every control — there are no duplicated
 * aria-labels — so the labels ("Era"/"Year"/"Month"/"Day") repeat across the
 * two groups; disambiguate by scoping to the From/To group, each of which is a
 * <fieldset> carrying a data-testid and a <legend> that names the group.
 *
 * Ids are per-instance (via useId) because two DateRangeFields can mount at
 * once — e.g. an open "add relationship" form alongside an "edit relationship"
 * row — so ids must never collide.
 *
 * Presentation only: the draft-state seam (`dateDraftFrom` etc. in ./dates),
 * the emitted values, and the calendar-aware era/month options are untouched. */
export default function DateRangeFields({
  dates,
  onChange,
  calendar,
  hint = 'Leave blank for unknown.',
  notNumbers,
}: {
  dates: DateRangeDraft
  onChange: (dates: DateRangeDraft) => void
  calendar: CalendarDef | null
  /** What a blank side means here. */
  hint?: string
  /** What to say at the parts that are no numbers. Without it the form says it
   * in a place of its own. */
  notNumbers?: string
}) {
  const uid = useId()
  const patch = (key: keyof DateRangeDraft) => (value: string) =>
    onChange({ ...dates, [key]: value })

  const isWrong = (key: keyof DateRangeDraft) =>
    notNumbers !== undefined && !isDatePart(dates[key])

  const numCell = (key: keyof DateRangeDraft, label: string, errorId: string) => {
    const id = `${uid}-${key}`
    return (
      <div className="flex flex-col">
        <Label htmlFor={id}>{label}</Label>
        <Input
          id={id}
          size="sm"
          className="w-full"
          inputMode="numeric"
          error={isWrong(key)}
          aria-describedby={isWrong(key) ? errorId : undefined}
          value={dates[key]}
          onChange={(e) => patch(key)(e.target.value)}
        />
      </div>
    )
  }

  const selectCell = (
    key: keyof DateRangeDraft,
    label: string,
    items: { value: string; label: string }[],
  ) => {
    const id = `${uid}-${key}`
    return (
      <div className="flex flex-col">
        <Label htmlFor={id}>{label}</Label>
        <Select
          id={id}
          size="sm"
          className="w-full"
          items={items}
          value={dates[key]}
          onValueChange={patch(key)}
        />
      </div>
    )
  }

  const side = (
    legend: 'From' | 'To',
    testid: 'date-start' | 'date-end',
    errSide: 'start' | 'end',
    e: keyof DateRangeDraft,
    y: keyof DateRangeDraft,
    m: keyof DateRangeDraft,
    d: keyof DateRangeDraft,
  ) => {
    const error = [y, m, d].some(isWrong)
      ? notNumbers
      : calendar && dateSideError(calendar, dates, errSide)
    const errorId = `${uid}-${errSide}-error`
    return (
      <fieldset data-testid={testid} className="@container min-w-0">
        <legend className="mb-1 font-display text-sm font-medium text-ink">{legend}</legend>
        <div className={`grid gap-2 ${calendar ? 'grid-cols-2 @3xs:grid-cols-4' : 'grid-cols-3'}`}>
          {calendar && (
            selectCell(e, 'Era', [
              { value: '', label: '—' },
              ...calendar.eras.map((era) => ({ value: era.id ?? '', label: era.abbreviation })),
            ])
          )}
          {numCell(y, 'Year', errorId)}
          {calendar
            ? selectCell(m, 'Month', [
                { value: '', label: '—' },
                ...calendar.months.map((month) => ({
                  value: String(month.position + 1),
                  label: `${month.name}${month.is_intercalary ? ' *' : ''}`,
                })),
              ])
            : numCell(m, 'Month', errorId)}
          {numCell(d, 'Day', errorId)}
        </div>
        {error && <ErrorText id={errorId}>{error}</ErrorText>}
      </fieldset>
    )
  }

  return (
    <div className="space-y-3">
      {side('From', 'date-start', 'start', 'se', 'sy', 'sm', 'sd')}
      {side('To', 'date-end', 'end', 'ee', 'ey', 'em', 'ed')}
      <p className="text-xs text-ink-faint">{hint}</p>
    </div>
  )
}
