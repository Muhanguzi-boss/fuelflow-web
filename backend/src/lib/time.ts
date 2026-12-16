import { env } from '../config/env';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

/** Start (UTC instant) of the station-local day containing `d`. */
export function startOfLocalDay(d: Date = new Date()): Date {
  const offset = env.APP_UTC_OFFSET_MINUTES * MIN;
  return new Date(Math.floor((d.getTime() + offset) / DAY) * DAY - offset);
}

export const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY);

/** Parse a YYYY-MM-DD filter as the station-local day start (or the exclusive end of that day). */
export function localDateToInstant(date: string, endOfDay = false): Date {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) - env.APP_UTC_OFFSET_MINUTES * MIN + (endOfDay ? DAY : 0));
}

/** Station-local YYYY-MM-DD for an instant. */
export function localDateKey(d: Date): string {
  return new Date(d.getTime() + env.APP_UTC_OFFSET_MINUTES * MIN).toISOString().slice(0, 10);
}
