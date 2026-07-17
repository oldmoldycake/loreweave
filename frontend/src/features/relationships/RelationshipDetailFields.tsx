import type { CalendarDef } from '../calendars/engine'
import DateRangeFields from '../dates/DateRangeFields'
import type { DateRangeDraft } from '../dates/dates'

export type RelationshipDates = DateRangeDraft

/**
 * Shared date-range/note/weight/tags inputs used by both the add and edit
 * relationship forms. Fully controlled: callers own the state and pass
 * values + onChange callbacks.
 */
export default function RelationshipDetailFields({
  dates,
  onDatesChange,
  note,
  onNoteChange,
  notePlaceholder,
  weight,
  onWeightChange,
  tags,
  onTagsChange,
  calendar,
}: {
  dates: RelationshipDates
  onDatesChange: (dates: RelationshipDates) => void
  note: string
  onNoteChange: (note: string) => void
  notePlaceholder?: string
  weight: string
  onWeightChange: (weight: string) => void
  tags: string
  onTagsChange: (tags: string) => void
  calendar: CalendarDef | null
}) {
  return (
    <>
      <DateRangeFields dates={dates} onChange={onDatesChange} calendar={calendar} />
      <textarea
        aria-label="note"
        className="w-full rounded border border-hairline px-2 py-1 text-sm"
        placeholder={notePlaceholder}
        rows={2}
        value={note}
        onChange={(e) => onNoteChange(e.target.value)}
      />
      <div className="flex gap-2">
        <input
          aria-label="weight"
          inputMode="numeric"
          className="w-20 rounded border border-hairline px-2 py-1 text-sm"
          placeholder="weight"
          value={weight}
          onChange={(e) => onWeightChange(e.target.value)}
        />
        <input
          aria-label="tags"
          className="flex-1 rounded border border-hairline px-2 py-1 text-sm"
          placeholder="tags, comma separated"
          value={tags}
          onChange={(e) => onTagsChange(e.target.value)}
        />
      </div>
    </>
  )
}
