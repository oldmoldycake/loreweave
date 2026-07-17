import type { CalendarDraft, EraDraft, MonthDraft, RuleDraft } from './calendarDraft'
import { moveItem } from './calendarDraft'
import { Button, ErrorText } from '../../components/ui'

const inputCls = 'rounded border border-hairline bg-ground px-2 py-1 text-sm text-ink'

/** Fully-controlled builder form: ordered era/month/weekday editors, leap
 * rule rows, intercalary toggles. The caller owns the draft state and the
 * submit mutation; server 409/422 details surface verbatim via `error`. */
export default function CalendarEditor({
  draft,
  onChange,
  onSubmit,
  submitLabel,
  error,
  pending,
}: {
  draft: CalendarDraft
  onChange: (draft: CalendarDraft) => void
  onSubmit: () => void
  submitLabel: string
  error: string | null
  pending: boolean
}) {
  const set = (patch: Partial<CalendarDraft>) => onChange({ ...draft, ...patch })
  const setEra = (i: number, patch: Partial<EraDraft>) =>
    set({ eras: draft.eras.map((e, j) => (j === i ? { ...e, ...patch } : e)) })
  const setMonth = (i: number, patch: Partial<MonthDraft>) =>
    set({ months: draft.months.map((m, j) => (j === i ? { ...m, ...patch } : m)) })
  const setRule = (i: number, patch: Partial<RuleDraft>) =>
    set({ rules: draft.rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) })

  return (
    <form
      className="space-y-4 border-t border-dashed border-hairline pt-3"
      onSubmit={(e) => {
        e.preventDefault()
        onSubmit()
      }}
    >
      <div className="flex flex-wrap gap-2">
        <input aria-label="calendar name" className={inputCls} placeholder="name"
          maxLength={100} value={draft.name}
          onChange={(e) => set({ name: e.target.value })} />
        <input aria-label="calendar description" className={`${inputCls} flex-1`}
          placeholder="description" value={draft.description}
          onChange={(e) => set({ description: e.target.value })} />
        <label className="flex items-center gap-1 text-xs text-ink-muted">
          anchor offset (days)
          <input aria-label="anchor day offset" inputMode="numeric"
            className={`${inputCls} w-24`} value={draft.anchorDayOffset}
            onChange={(e) => set({ anchorDayOffset: e.target.value })} />
        </label>
      </div>

      <fieldset className="space-y-1">
        <legend className="font-display text-sm text-ink">Eras (earliest first)</legend>
        {draft.eras.map((era, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <input aria-label={`era ${i + 1} name`} className={inputCls}
              value={era.name} onChange={(e) => setEra(i, { name: e.target.value })} />
            <input aria-label={`era ${i + 1} abbreviation`} className={`${inputCls} w-20`}
              maxLength={20} value={era.abbreviation}
              onChange={(e) => setEra(i, { abbreviation: e.target.value })} />
            <input aria-label={`era ${i + 1} year count`} inputMode="numeric"
              placeholder="open" className={`${inputCls} w-20`} value={era.yearCount}
              onChange={(e) => setEra(i, { yearCount: e.target.value })} />
            <label className="flex items-center gap-1 text-xs text-ink-muted">
              <input type="checkbox" className="h-4 w-4 accent-primary"
                aria-label={`era ${i + 1} counts backward`}
                checked={era.countsBackward} disabled={i !== 0}
                onChange={(e) => setEra(i, { countsBackward: e.target.checked })} />
              counts backward
            </label>
            <button type="button" aria-label={`remove era ${i + 1}`}
              className="ml-auto text-ink-muted hover:text-danger"
              onClick={() => set({ eras: draft.eras.filter((_, j) => j !== i) })}>
              Remove
            </button>
          </div>
        ))}
        <Button type="button" onClick={() => set({
          eras: [...draft.eras,
            { id: null, name: '', abbreviation: '', yearCount: '', countsBackward: false }],
        })}>
          Add era
        </Button>
      </fieldset>

      <fieldset className="space-y-1">
        <legend className="font-display text-sm text-ink">Months (in year order)</legend>
        {draft.months.map((month, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <input aria-label={`month ${i + 1} name`} className={inputCls}
              value={month.name} onChange={(e) => setMonth(i, { name: e.target.value })} />
            <input aria-label={`month ${i + 1} days`} inputMode="numeric"
              className={`${inputCls} w-16`} value={month.dayCount}
              onChange={(e) => setMonth(i, { dayCount: e.target.value })} />
            <label className="flex items-center gap-1 text-xs text-ink-muted">
              <input type="checkbox" className="h-4 w-4 accent-primary"
                aria-label={`month ${i + 1} intercalary`} checked={month.isIntercalary}
                onChange={(e) => setMonth(i, { isIntercalary: e.target.checked })} />
              intercalary
            </label>
            <button type="button" aria-label={`move month ${i + 1} up`}
              className="text-ink-muted hover:text-ink" disabled={i === 0}
              onClick={() => set({ months: moveItem(draft.months, i, -1) })}>
              Up
            </button>
            <button type="button" aria-label={`move month ${i + 1} down`}
              className="text-ink-muted hover:text-ink" disabled={i === draft.months.length - 1}
              onClick={() => set({ months: moveItem(draft.months, i, 1) })}>
              Down
            </button>
            <button type="button" aria-label={`remove month ${i + 1}`}
              className="ml-auto text-ink-muted hover:text-danger"
              onClick={() => set({ months: draft.months.filter((_, j) => j !== i) })}>
              Remove
            </button>
          </div>
        ))}
        <Button type="button" onClick={() => set({
          months: [...draft.months, { name: '', dayCount: '30', isIntercalary: false }],
        })}>
          Add month
        </Button>
      </fieldset>

      <fieldset className="space-y-1">
        <legend className="font-display text-sm text-ink">
          Weekdays (optional — the cycle pauses over intercalary days)
        </legend>
        {draft.weekdays.map((day, i) => (
          <div key={i} className="flex items-center gap-2">
            <input aria-label={`weekday ${i + 1} name`} className={inputCls} value={day}
              maxLength={50}
              onChange={(e) => set({
                weekdays: draft.weekdays.map((w, j) => (j === i ? e.target.value : w)),
              })} />
            <button type="button" aria-label={`remove weekday ${i + 1}`}
              className="text-ink-muted hover:text-danger"
              onClick={() => set({ weekdays: draft.weekdays.filter((_, j) => j !== i) })}>
              Remove
            </button>
          </div>
        ))}
        <div className="flex items-center gap-3">
          <Button type="button" onClick={() => set({ weekdays: [...draft.weekdays, ''] })}>
            Add weekday
          </Button>
          {draft.weekdays.length > 0 && (
            <label className="flex items-center gap-1 text-xs text-ink-muted">
              epoch falls on
              <select aria-label="epoch weekday" className={inputCls}
                value={draft.epochWeekday}
                onChange={(e) => set({ epochWeekday: e.target.value })}>
                {draft.weekdays.map((w, i) => (
                  <option key={i} value={String(i)}>{w || `weekday ${i + 1}`}</option>
                ))}
              </select>
            </label>
          )}
        </div>
      </fieldset>

      <fieldset className="space-y-1">
        <legend className="font-display text-sm text-ink">
          Leap rules (stack additively; fire when the axis year divides by N)
        </legend>
        {draft.rules.map((rule, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
            every
            <input aria-label={`rule ${i + 1} every n years`} inputMode="numeric"
              className={`${inputCls} w-16`} value={rule.everyN}
              onChange={(e) => setRule(i, { everyN: e.target.value })} />
            years,
            <select aria-label={`rule ${i + 1} month`} className={inputCls}
              value={rule.monthIndex}
              onChange={(e) => setRule(i, { monthIndex: e.target.value })}>
              {draft.months.map((m, j) => (
                <option key={j} value={String(j)}>{m.name || `month ${j + 1}`}</option>
              ))}
            </select>
            gains
            <input aria-label={`rule ${i + 1} day delta`} inputMode="numeric"
              className={`${inputCls} w-16`} value={rule.dayDelta}
              onChange={(e) => setRule(i, { dayDelta: e.target.value })} />
            day(s)
            <button type="button" aria-label={`remove rule ${i + 1}`}
              className="ml-auto text-ink-muted hover:text-danger"
              onClick={() => set({ rules: draft.rules.filter((_, j) => j !== i) })}>
              Remove
            </button>
          </div>
        ))}
        <Button type="button" onClick={() => set({
          rules: [...draft.rules, { everyN: '4', monthIndex: '0', dayDelta: '1' }],
        })}>
          Add leap rule
        </Button>
      </fieldset>

      <div className="flex items-center gap-3">
        <Button type="submit" disabled={pending}>{submitLabel}</Button>
        <ErrorText>{error}</ErrorText>
      </div>
    </form>
  )
}
