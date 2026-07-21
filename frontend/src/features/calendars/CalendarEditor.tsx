import { useId } from 'react'
import { IconArrowDown, IconArrowUp, IconPlus, IconX } from '@tabler/icons-react'
import type { CalendarDraft, EraDraft, MonthDraft, RuleDraft } from './calendarDraft'
import { moveItem } from './calendarDraft'
import CalendarPreview from './CalendarPreview'
import {
  Button,
  Checkbox,
  ErrorText,
  IconButton,
  Input,
  Label,
  SectionRule,
  Select,
} from '../../components/ui'

/** Fully-controlled builder form: ordered era/month/weekday editors, leap
 * rule rows, intercalary toggles. The caller owns the draft state and the
 * submit mutation; server 409/422 details surface verbatim via `error`.
 *
 * Presentation only (v1.10 T4.1): every control is a sprint primitive
 * (Input / Select) named by a visible <Label> associated via htmlFor, grouped
 * under four SectionRule sections each carrying a plain-language help line.
 * Each repeated row is a role="group" so the compact per-cell labels
 * ("Name", "Days", …) stay disambiguated across rows. The draft->payload seam
 * and every engine-facing value are untouched.
 *
 * Layout note (T4.2): the form is a single stacked column; a live-preview
 * panel drops in below the submit row (marked) or beside the whole form via a
 * grid wrapper in CalendarsSection — nothing here locks either out. */
export default function CalendarEditor({
  draft,
  onChange,
  onSubmit,
  onCancel,
  submitLabel,
  error,
  pending,
}: {
  draft: CalendarDraft
  onChange: (draft: CalendarDraft) => void
  onSubmit: () => void
  onCancel: () => void
  submitLabel: string
  error: string | null
  pending: boolean
}) {
  const uid = useId()
  const set = (patch: Partial<CalendarDraft>) => onChange({ ...draft, ...patch })
  const setEra = (i: number, patch: Partial<EraDraft>) =>
    set({ eras: draft.eras.map((e, j) => (j === i ? { ...e, ...patch } : e)) })
  const setMonth = (i: number, patch: Partial<MonthDraft>) =>
    set({ months: draft.months.map((m, j) => (j === i ? { ...m, ...patch } : m)) })
  const setRule = (i: number, patch: Partial<RuleDraft>) =>
    set({ rules: draft.rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) })

  return (
    <form
      className="space-y-6 border-t border-dashed border-hairline pt-3"
      onSubmit={(e) => {
        e.preventDefault()
        onSubmit()
      }}
    >
      <div className="space-y-2">
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex flex-col">
            <Label htmlFor={`${uid}-name`}>Calendar name</Label>
            <Input
              id={`${uid}-name`}
              size="sm"
              maxLength={100}
              value={draft.name}
              onChange={(e) => set({ name: e.target.value })}
            />
          </div>
          <div className="flex flex-1 flex-col">
            <Label htmlFor={`${uid}-desc`}>Description</Label>
            <Input
              id={`${uid}-desc`}
              size="sm"
              className="w-full"
              value={draft.description}
              onChange={(e) => set({ description: e.target.value })}
            />
          </div>
          <div className="flex flex-col">
            <Label htmlFor={`${uid}-anchor`}>Shared-timeline day</Label>
            <Input
              id={`${uid}-anchor`}
              size="sm"
              inputMode="numeric"
              className="w-28"
              value={draft.anchorDayOffset}
              onChange={(e) => set({ anchorDayOffset: e.target.value })}
            />
          </div>
        </div>
        <p className="text-xs text-ink-faint">
          Sets where this calendar sits on the shared timeline that links every
          calendar. Two calendars that land on the same day number share that
          moment in history; the number can be negative.
        </p>
      </div>

      <div className="space-y-2">
        <SectionRule>Eras</SectionRule>
        <p className="text-xs text-ink-faint">
          List eras from earliest to latest. The earliest era can count its years
          down toward the epoch, the way BCE counts down to year 1. Only the
          calendar's last era, or a count-down first era, can be left
          open-ended — every era in between needs a length.
        </p>
        {draft.eras.map((era, i) => (
          <div
            key={i}
            role="group"
            aria-label={`Era ${i + 1}`}
            className="flex flex-wrap items-end gap-2"
          >
            <div className="flex flex-1 flex-col">
              <Label htmlFor={`${uid}-era-${i}-name`}>Name</Label>
              <Input
                id={`${uid}-era-${i}-name`}
                size="sm"
                className="w-full"
                value={era.name}
                onChange={(e) => setEra(i, { name: e.target.value })}
              />
            </div>
            <div className="flex flex-col">
              <Label htmlFor={`${uid}-era-${i}-abbr`}>Short form</Label>
              <Input
                id={`${uid}-era-${i}-abbr`}
                size="sm"
                className="w-24"
                maxLength={20}
                value={era.abbreviation}
                onChange={(e) => setEra(i, { abbreviation: e.target.value })}
              />
            </div>
            <div className="flex flex-col">
              <Label htmlFor={`${uid}-era-${i}-length`}>Length (years)</Label>
              <Input
                id={`${uid}-era-${i}-length`}
                size="sm"
                inputMode="numeric"
                className="w-24"
                value={era.yearCount}
                onChange={(e) => setEra(i, { yearCount: e.target.value })}
              />
            </div>
            <Checkbox
              label="Years count down"
              title="Only the earliest era can count its years down toward the epoch."
              checked={era.countsBackward}
              disabled={i !== 0}
              onCheckedChange={(c) => setEra(i, { countsBackward: c })}
            />
            <IconButton
              size="sm"
              label={`Remove era ${i + 1}`}
              icon={IconX}
              variant="ghost-danger"
              className="ml-auto"
              onClick={() => set({ eras: draft.eras.filter((_, j) => j !== i) })}
            />
          </div>
        ))}
        <Button
          type="button"
          size="sm"
          icon={IconPlus}
          onClick={() => set({
            eras: [...draft.eras,
              { id: null, name: '', abbreviation: '', yearCount: '', countsBackward: false }],
          })}
        >
          Add era
        </Button>
      </div>

      <div className="space-y-2">
        <SectionRule>Months</SectionRule>
        <p className="text-xs text-ink-faint">
          List months in the order they fall each year. Mark a month intercalary
          if it sits outside the weekly cycle — leap-days or festival days that
          don't take a weekday.
        </p>
        {draft.months.map((month, i) => (
          <div
            key={i}
            role="group"
            aria-label={`Month ${i + 1}`}
            className="flex flex-wrap items-end gap-2"
          >
            <div className="flex flex-1 flex-col">
              <Label htmlFor={`${uid}-month-${i}-name`}>Name</Label>
              <Input
                id={`${uid}-month-${i}-name`}
                size="sm"
                className="w-full"
                value={month.name}
                onChange={(e) => setMonth(i, { name: e.target.value })}
              />
            </div>
            <div className="flex flex-col">
              <Label htmlFor={`${uid}-month-${i}-days`}>Days</Label>
              <Input
                id={`${uid}-month-${i}-days`}
                size="sm"
                inputMode="numeric"
                className="w-20"
                value={month.dayCount}
                onChange={(e) => setMonth(i, { dayCount: e.target.value })}
              />
            </div>
            <Checkbox
              label="Intercalary"
              checked={month.isIntercalary}
              onCheckedChange={(c) => setMonth(i, { isIntercalary: c })}
            />
            <div className="ml-auto flex items-center gap-1">
              <IconButton
                size="sm"
                label={`Move month ${i + 1} earlier`}
                icon={IconArrowUp}
                disabled={i === 0}
                onClick={() => set({ months: moveItem(draft.months, i, -1) })}
              />
              <IconButton
                size="sm"
                label={`Move month ${i + 1} later`}
                icon={IconArrowDown}
                disabled={i === draft.months.length - 1}
                onClick={() => set({ months: moveItem(draft.months, i, 1) })}
              />
              <IconButton
                size="sm"
                label={`Remove month ${i + 1}`}
                icon={IconX}
                variant="ghost-danger"
                onClick={() => set({ months: draft.months.filter((_, j) => j !== i) })}
              />
            </div>
          </div>
        ))}
        <Button
          type="button"
          size="sm"
          icon={IconPlus}
          onClick={() => set({
            months: [...draft.months, { name: '', dayCount: '30', isIntercalary: false }],
          })}
        >
          Add month
        </Button>
      </div>

      <div className="space-y-2">
        <SectionRule>Weekdays</SectionRule>
        <p className="text-xs text-ink-faint">
          Optional. Name the days of the week in order. Intercalary days are
          skipped, so the weekly cycle picks up right where it paused.
        </p>
        {draft.weekdays.map((day, i) => (
          <div
            key={i}
            role="group"
            aria-label={`Weekday ${i + 1}`}
            className="flex items-end gap-2"
          >
            <div className="flex flex-1 flex-col">
              <Label htmlFor={`${uid}-weekday-${i}`}>Name</Label>
              <Input
                id={`${uid}-weekday-${i}`}
                size="sm"
                className="w-full"
                maxLength={50}
                value={day}
                onChange={(e) => set({
                  weekdays: draft.weekdays.map((w, j) => (j === i ? e.target.value : w)),
                })}
              />
            </div>
            <IconButton
              size="sm"
              label={`Remove weekday ${i + 1}`}
              icon={IconX}
              variant="ghost-danger"
              onClick={() => set({ weekdays: draft.weekdays.filter((_, j) => j !== i) })}
            />
          </div>
        ))}
        <div className="flex flex-wrap items-end gap-3">
          <Button
            type="button"
            size="sm"
            icon={IconPlus}
            onClick={() => set({ weekdays: [...draft.weekdays, ''] })}
          >
            Add weekday
          </Button>
          {draft.weekdays.length > 0 && (
            <div className="flex flex-col">
              <Label htmlFor={`${uid}-epoch`}>Year 1, day 1 falls on a</Label>
              <Select
                id={`${uid}-epoch`}
                size="sm"
                items={draft.weekdays.map((w, i) => ({
                  value: String(i), label: w || `weekday ${i + 1}`,
                }))}
                value={draft.epochWeekday}
                onValueChange={(v) => set({ epochWeekday: v })}
              />
            </div>
          )}
        </div>
      </div>

      <div className="space-y-2">
        <SectionRule>Leap rules</SectionRule>
        <p className="text-xs text-ink-faint">
          A rule adds or removes days on a repeating cycle — every 4th year, for
          example. A positive number lengthens the month, a negative one shortens
          it, and rules stack. Cycles are counted along the calendar's whole
          timeline, not each era's own numbering — in an era that counts down, the
          affected years won't be simple multiples.
        </p>
        {draft.rules.map((rule, i) => (
          <div
            key={i}
            role="group"
            aria-label={`Leap rule ${i + 1}`}
            className="flex flex-wrap items-end gap-2"
          >
            <div className="flex flex-col">
              <Label htmlFor={`${uid}-rule-${i}-every`}>Every (years)</Label>
              <Input
                id={`${uid}-rule-${i}-every`}
                size="sm"
                inputMode="numeric"
                className="w-24"
                value={rule.everyN}
                onChange={(e) => setRule(i, { everyN: e.target.value })}
              />
            </div>
            <div className="flex flex-col">
              <Label htmlFor={`${uid}-rule-${i}-month`}>Month</Label>
              <Select
                id={`${uid}-rule-${i}-month`}
                size="sm"
                items={draft.months.map((m, j) => ({
                  value: String(j), label: m.name || `month ${j + 1}`,
                }))}
                value={rule.monthIndex}
                onValueChange={(v) => setRule(i, { monthIndex: v })}
              />
            </div>
            <div className="flex flex-col">
              <Label htmlFor={`${uid}-rule-${i}-days`}>Days added</Label>
              <Input
                id={`${uid}-rule-${i}-days`}
                size="sm"
                inputMode="numeric"
                className="w-24"
                value={rule.dayDelta}
                onChange={(e) => setRule(i, { dayDelta: e.target.value })}
              />
            </div>
            <IconButton
              size="sm"
              label={`Remove leap rule ${i + 1}`}
              icon={IconX}
              variant="ghost-danger"
              className="ml-auto"
              onClick={() => set({ rules: draft.rules.filter((_, j) => j !== i) })}
            />
          </div>
        ))}
        <Button
          type="button"
          size="sm"
          icon={IconPlus}
          onClick={() => set({
            rules: [...draft.rules, { everyN: '4', monthIndex: '0', dayDelta: '1' }],
          })}
        >
          Add leap rule
        </Button>
      </div>

      <div className="flex items-center gap-3">
        <Button type="submit" disabled={pending}>{submitLabel}</Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <ErrorText>{error}</ErrorText>
      </div>
      {/* T4.2 live-preview panel: engine-computed from the live draft, below the
          submit row. CalendarsSection can still wrap the form + this panel in a
          grid to place it beside the form — nothing here locks the layout. */}
      <CalendarPreview draft={draft} />
    </form>
  )
}
