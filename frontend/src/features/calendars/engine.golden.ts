/** Byte-faithful mirror of backend/tests/fixtures/calendar_golden.json.
 * Golden rows are [era_abbr, year, month_1based, day, world_day, weekday|null],
 * period rows [era_abbr, year, month_1based|null, day|null, first_day, last_day].
 * The "hollow" calendar has months that leap rules leave without days.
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
export type PeriodRow = [string, number, number | null, number | null, number, number]

export const CALENDAR_FIXTURES: {
  calendars: Record<string, FixtureCalendar>
  golden: Record<string, GoldenRow[]>
  periods: Record<string, PeriodRow[]>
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
    hollow: {
      anchor_day_offset: 40,
      epoch_weekday: 0,
      eras: [
        { name: 'Long Dusk', abbreviation: 'LD', year_count: 9, counts_backward: true },
        { name: 'First Light', abbreviation: 'FL', year_count: 4, counts_backward: false },
        { name: 'Noon', abbreviation: 'NO', year_count: 1, counts_backward: false },
        { name: 'Late Light', abbreviation: 'LL', year_count: 7, counts_backward: false },
      ],
      months: [
        ['Thaw', 3, false], ['Feast Day', 1, true], ['Harvest', 2, false], ['Last Day', 1, true],
      ],
      weekdays: [],
      leap_rules: [[4, 1, -1], [3, 3, -1], [2, 0, 2]],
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
  periods: {
    gregorian: [
      ['CE', 1, null, null, 0, 364],
      ['CE', 4, null, null, 1095, 1460],
      ['CE', 4, 2, null, 1126, 1154],
      ['CE', 4, 2, 29, 1154, 1154],
      ['CE', 1900, 2, null, 693626, 693653],
      ['CE', 2000, 2, null, 730150, 730178],
      ['BCE', 1, null, null, -366, -1],
      ['BCE', 1, 12, null, -31, -1],
      ['BCE', 1, 12, 31, -1, -1],
      ['BCE', 2, null, null, -731, -367],
      ['BCE', 101, 2, null, -36859, -36832],
    ],
    tally: [
      ['DY', 40, null, null, -7446, -7261],
      ['DY', 6, 6, null, -993, -991],
      ['DY', 1, null, null, -186, -1],
      ['FW', 1, null, null, 0, 185],
      ['FW', 1, 2, null, 30, 30],
      ['FW', 5, 6, null, 868, 870],
      ['FW', 25, 6, null, 4592, 4593],
      ['FW', 300, null, null, 55662, 55847],
      ['FW', 300, 8, null, 55818, 55847],
      ['SW', 1, null, null, 55848, 56033],
    ],
    hollow: [
      ['LD', 9, null, null, -27, -20],
      ['LD', 9, 1, null, -27, -23],
      ['LD', 9, 2, null, -22, -22],
      ['LD', 1, null, null, 33, 39],
      ['LD', 1, 4, null, 40, 40],
      ['FL', 1, null, null, 40, 46],
      ['FL', 4, null, null, 62, 69],
      ['FL', 4, 2, null, 67, 67],
      ['NO', 1, null, null, 70, 76],
      ['LL', 1, 1, null, 77, 81],
      ['LL', 7, null, null, 122, 128],
      ['LL', 7, 3, null, 127, 128],
      ['LL', 7, 4, null, 129, 129],
    ],
  },
}
