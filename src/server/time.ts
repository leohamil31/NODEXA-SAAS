// Datas são gravadas em UTC; "dia" é sempre o dia no fuso da empresa.
export const DAY = 86_400_000;

export function localDay(d: Date, tz: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}
export function localMinutes(d: Date, tz: string) {
  const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d).split(":");
  return Number(h) * 60 + Number(m);
}
/** Instante UTC de um dia local + minutos desde a meia-noite. */
export function zoned(day: string, minutes: number, tz: string) {
  const guess = Date.parse(day + "T00:00:00Z") + minutes * 60_000;
  const offset = (t: number) => {
    const d = new Date(t);
    return Date.parse(localDay(d, tz) + "T00:00:00Z") + localMinutes(d, tz) * 60_000 - Math.floor(t / 60_000) * 60_000;
  };
  return new Date(guess - offset(guess - offset(guess)));
}
export const addDays = (day: string, n: number) => new Date(Date.parse(day + "T00:00:00Z") + n * DAY).toISOString().slice(0, 10);
export const dateOnly = (day: string) => new Date(day + "T00:00:00Z");
export const weekday = (day: string) => dateOnly(day).getUTCDay();
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
export function addMonths(d: Date, n: number) {
  const r = new Date(d);
  const day = r.getUTCDate();
  r.setUTCDate(1);
  r.setUTCMonth(r.getUTCMonth() + n);
  const last = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate();
  r.setUTCDate(Math.min(day, last));
  return r;
}
