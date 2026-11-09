// FederalHolidayCalendar (reference data for Rule S1).
//
// CROA (15 U.S.C. § 1679a) defines a business day as any calendar day except Sunday or a legal public
// holiday referred to in 5 U.S.C. § 6103(a). Saturdays therefore count as business days.
//
// When a holiday falls on a weekend, federal offices observe it on the nearest weekday (Saturday →
// Friday, Sunday → Monday). We treat BOTH the holiday itself and its observed weekday as non-business
// days. That can only lengthen the consumer's cancellation window, never shorten it — the safe reading
// until counsel confirms otherwise.

import { addDays, dayOfWeek, type ISODate } from './dates.ts';

export interface Holiday {
  date: ISODate;
  name: string;
  observed: ISODate;
}

function iso(year: number, month: number, day: number): ISODate {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** nth (1-based) given weekday of a month; n = -1 means the last one. */
function nthWeekday(year: number, month: number, weekday: number, n: number): ISODate {
  if (n > 0) {
    const first = iso(year, month, 1);
    const offset = (weekday - dayOfWeek(first) + 7) % 7;
    return addDays(first, offset + (n - 1) * 7);
  }
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const last = iso(year, month, lastDay);
  const back = (dayOfWeek(last) - weekday + 7) % 7;
  return addDays(last, -back);
}

function observedDate(date: ISODate): ISODate {
  const dow = dayOfWeek(date);
  if (dow === 6) return addDays(date, -1);
  if (dow === 0) return addDays(date, 1);
  return date;
}

export function federalHolidays(year: number): Holiday[] {
  const list: Array<[ISODate, string]> = [
    [iso(year, 1, 1), "New Year's Day"],
    [nthWeekday(year, 1, 1, 3), 'Birthday of Martin Luther King, Jr.'],
    [nthWeekday(year, 2, 1, 3), "Washington's Birthday"],
    [nthWeekday(year, 5, 1, -1), 'Memorial Day'],
    [iso(year, 7, 4), 'Independence Day'],
    [nthWeekday(year, 9, 1, 1), 'Labor Day'],
    [nthWeekday(year, 10, 1, 2), 'Columbus Day'],
    [iso(year, 11, 11), 'Veterans Day'],
    [nthWeekday(year, 11, 4, 4), 'Thanksgiving Day'],
    [iso(year, 12, 25), 'Christmas Day'],
  ];
  if (year >= 2021) list.splice(4, 0, [iso(year, 6, 19), 'Juneteenth National Independence Day']);
  return list.map(([date, name]) => ({ date, name, observed: observedDate(date) }));
}

const cache = new Map<number, Set<ISODate>>();

function nonBusinessHolidayDates(year: number): Set<ISODate> {
  let set = cache.get(year);
  if (!set) {
    set = new Set();
    // Next year's New Year's Day can be observed on Dec 31 of this year.
    for (const h of [...federalHolidays(year), ...federalHolidays(year + 1)]) {
      for (const d of [h.date, h.observed]) {
        if (d.startsWith(`${year}-`)) set.add(d);
      }
    }
    cache.set(year, set);
  }
  return set;
}

export function isFederalHoliday(date: ISODate): boolean {
  return nonBusinessHolidayDates(Number(date.slice(0, 4))).has(date);
}

/** CROA business day: not a Sunday and not a federal holiday (or its observed day). */
export function isBusinessDay(date: ISODate): boolean {
  return dayOfWeek(date) !== 0 && !isFederalHoliday(date);
}

/** The date of the `n`th business day after `start` (start itself is never counted). */
export function addBusinessDays(start: ISODate, n: number): ISODate {
  let date = start;
  let counted = 0;
  while (counted < n) {
    date = addDays(date, 1);
    if (isBusinessDay(date)) counted += 1;
  }
  return date;
}
