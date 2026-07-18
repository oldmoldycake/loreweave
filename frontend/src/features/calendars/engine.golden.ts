/** Byte-faithful mirror of backend/tests/fixtures/calendar_golden.json.
 * Golden rows are [era_abbr, year, month_1based, day, world_day, weekday|null].
 * If this drifts from the backend copy, the twin engines can drift — change
 * both files in the same commit. */

export interface FixtureCalendar {
  anchor_day_offset: number
  epoch_weekday: number
  eras: { name: string; abbreviation: string; year_count: number | null; counts_backward: boolean }[]
  months: [string, number, boolean][]
  weekdays: string[]
  leap_rules: [number, number, number][]
}

export type GoldenRow = [string, number, number, number, number, number | null]

export const CALENDAR_FIXTURES: {
  calendars: Record<string, FixtureCalendar>
  golden: Record<string, GoldenRow[]>
} = {
  calendars: {
    gregorian: {
      anchor_day_offset: 0,
      epoch_weekday: 0,
      eras: [
        { name: 'Before Common Era', abbreviation: 'BCE', year_count: null, counts_backward: true },
        { name: 'Common Era', abbreviation: 'CE', year_count: null, counts_backward: false },
      ],
      months: [
        ['January', 31, false], ['February', 28, false], ['March', 31, false],
        ['April', 30, false], ['May', 31, false], ['June', 30, false],
        ['July', 31, false], ['August', 31, false], ['September', 30, false],
        ['October', 31, false], ['November', 30, false], ['December', 31, false],
      ],
      weekdays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
      leap_rules: [[4, 1, 1], [100, 1, -1], [400, 1, 1]],
    },
    tally: {
      anchor_day_offset: 0,
      epoch_weekday: 2,
      eras: [
        { name: 'Dawn Years', abbreviation: 'DY', year_count: null, counts_backward: true },
        { name: 'First Weave', abbreviation: 'FW', year_count: 300, counts_backward: false },
        { name: 'Second Weave', abbreviation: 'SW', year_count: null, counts_backward: false },
      ],
      months: [
        ['Deepwinter', 30, false], ['Midwinter Rest', 1, true], ['Thaw', 31, false],
        ['Seedfall', 30, false], ['Highsun', 32, false], ['Feast of the Loom', 2, true],
        ['Harvest', 30, false], ['Duskfall', 30, false],
      ],
      weekdays: ['Spindle', 'Warp', 'Weft', 'Dye', 'Loom', 'Rest'],
      leap_rules: [[5, 5, 1], [25, 5, -1]],
    },
  },
  golden: {
    gregorian: [
      ['CE', 1, 1, 1, 0, 0],
      ['CE', 4, 2, 29, 1154, 6],
      ['CE', 400, 2, 29, 145790, 1],
      ['CE', 1582, 10, 15, 577735, 4],
      ['CE', 2000, 2, 29, 730178, 1],
      ['CE', 2026, 7, 17, 739813, 4],
      ['BCE', 1, 12, 31, -1, 6],
      ['BCE', 1, 1, 1, -366, 5],
      ['BCE', 44, 3, 15, -15998, 4],
      ['BCE', 753, 4, 21, -274917, 1],
    ],
    tally: [
      ['FW', 1, 1, 1, 0, 2],
      ['FW', 1, 2, 1, 30, null],
      ['FW', 5, 6, 3, 870, null],
      ['FW', 25, 6, 1, 4592, null],
      ['FW', 300, 8, 30, 55847, 1],
      ['SW', 1, 1, 1, 55848, 2],
      ['SW', 212, 7, 12, 95265, 1],
      ['DY', 1, 1, 1, -186, 5],
      ['DY', 1, 8, 30, -1, 1],
      ['DY', 40, 3, 10, -7406, 5],
    ],
  },
}
