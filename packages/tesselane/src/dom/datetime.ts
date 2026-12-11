// HTML Living Standard, "Dates and times" and the time element.
const calendar = /^(\d{4,})-(0[1-9]|1[0-2])-(\d{2})(?:[T ](.+))?$/;
const yearless = /^(?:--)?(0[1-9]|1[0-2])-(\d{2})$/;
const monthOnly = /^(\d{4,})-(?:0[1-9]|1[0-2])$/;
const clockAndZone = /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(.*)$/;
const zoneOnly = /^(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)$/;
const isoDuration = /^P(?=\d|T\d)(?:\d+D)?(?:T(?=\d)(?:\d+H)?(?:\d+M)?(?:\d+(?:\.\d{1,3})?S)?)?$/;
const asciiSpace = "[\\t\\n\\f\\r ]";

function leapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function validDay(year: number, month: string, day: string): boolean {
  const days = [31, leapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return Number(day) >= 1 && Number(day) <= days[Number(month) - 1];
}

function weekOfYear(year: string, week: string): boolean {
  if (!/[1-9]/.test(year)) return false;
  if (week >= "01" && week <= "52") return true;
  if (week !== "53") return false;
  // The Gregorian calendar repeats every 400 years. W53 requires a Thursday
  // on January 1, or a Wednesday on January 1 of a leap year.
  const equivalentYear = 2000 + Number(year.slice(-4)) % 400;
  const weekday = new Date(Date.UTC(equivalentYear, 0, 1)).getUTCDay();
  return weekday === 4 || (weekday === 3 && leapYear(equivalentYear));
}

function duration(value: string): boolean {
  if (isoDuration.test(value)) return true;
  const part = new RegExp(`${asciiSpace}*\\d+(\\.\\d{1,3})?${asciiSpace}*([WDHMS])${asciiSpace}*`, "iy");
  const seen = new Set<string>();
  while (part.lastIndex < value.length) {
    const match = part.exec(value);
    if (!match) return false;
    const unit = match[2].toLowerCase();
    if (seen.has(unit) || (match[1] !== undefined && unit !== "s")) return false;
    seen.add(unit);
  }
  return seen.size > 0;
}

function validZone(value: string): boolean {
  return zoneOnly.test(value) && value !== "-00:00" && value !== "-0000";
}

export function validDatetime(value: string, forTime: boolean): boolean {
  const date = calendar.exec(value);
  if (date) {
    const [, year, month, day, clock] = date;
    if (!/[1-9]/.test(year) || !validDay(Number(year.slice(-4)), month, day)) return false;
    if (clock === undefined) return true;
    const offset = clockAndZone.exec(clock)?.[1];
    return offset !== undefined && (offset ? validZone(offset) : forTime);
  }
  if (!forTime) return false;
  const noYear = yearless.exec(value);
  if (noYear) return validDay(2000, noYear[1], noYear[2]);
  const week = /^(\d{4,})-W(\d{2})$/.exec(value);
  if (week) return weekOfYear(week[1], week[2]);
  const year = monthOnly.exec(value)?.[1] ?? (/^\d{4,}$/.test(value) ? value : undefined);
  if (year !== undefined) return /[1-9]/.test(year);
  return clockAndZone.exec(value)?.[1] === "" || validZone(value) || duration(value);
}
