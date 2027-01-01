import { type CalendarDef, engineDefFrom } from '../calendars/engine'
import type { PublicCalendarOut } from '../../api/generated/types.gen'

/** PublicCalendarOut -> engine form, reusing the exact private conversion
 * (engineDefFrom) rather than re-deriving the field mapping here. The two
 * shapes are identical except PublicCalendarOut omits `id`/`is_active`,
 * which mean nothing on the public surface: at most one calendar is ever
 * exposed, so there's no other to convert dates to (fmtConvertedStart, which
 * needs the id). Fabricated placeholders fill the gap so the same shared
 * display path (fmtRange, ...) runs for public pages too. */
export function publicEngineDefFrom(cal: PublicCalendarOut): CalendarDef {
  return engineDefFrom({ ...cal, id: '', is_active: true })
}
