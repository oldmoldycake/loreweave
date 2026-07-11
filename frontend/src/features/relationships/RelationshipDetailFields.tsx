export interface RelationshipDates {
  sy: string
  sm: string
  sd: string
  ey: string
  em: string
  ed: string
}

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
}) {
  const dateField = (key: keyof RelationshipDates, label: string) => (
    <input
      aria-label={label}
      inputMode="numeric"
      className="w-16 rounded border border-stone-300 px-1.5 py-0.5 text-xs"
      value={dates[key]}
      onChange={(e) => onDatesChange({ ...dates, [key]: e.target.value })}
    />
  )

  return (
    <>
      <div className="flex flex-wrap items-center gap-1 text-xs text-stone-500">
        from {dateField('sy', 'start year')} {dateField('sm', 'start month')}{' '}
        {dateField('sd', 'start day')} to {dateField('ey', 'end year')}{' '}
        {dateField('em', 'end month')} {dateField('ed', 'end day')}
      </div>
      <textarea
        aria-label="note"
        className="w-full rounded border border-stone-300 px-2 py-1 text-sm"
        placeholder={notePlaceholder}
        rows={2}
        value={note}
        onChange={(e) => onNoteChange(e.target.value)}
      />
      <div className="flex gap-2">
        <input
          aria-label="weight"
          inputMode="numeric"
          className="w-20 rounded border border-stone-300 px-2 py-1 text-sm"
          placeholder="weight"
          value={weight}
          onChange={(e) => onWeightChange(e.target.value)}
        />
        <input
          aria-label="tags"
          className="flex-1 rounded border border-stone-300 px-2 py-1 text-sm"
          placeholder="tags, comma separated"
          value={tags}
          onChange={(e) => onTagsChange(e.target.value)}
        />
      </div>
    </>
  )
}
