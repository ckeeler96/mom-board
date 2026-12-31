/** Dates travel as "YYYY-MM-DD" and times as "YYYY-MM-DDTHH:MM:SS", both without a zone. */
export const toDate = (day: string) => new Date(`${day.slice(0, 10)}T12:00:00`);

const pad = (n: number) => String(n).padStart(2, "0");
export const toDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function addDays(day: string, count: number) {
  const d = toDate(day);
  d.setDate(d.getDate() + count);
  return toDay(d);
}

export const format = (day: string, options: Intl.DateTimeFormatOptions) =>
  toDate(day).toLocaleDateString("en-US", options);

export const shortDay = (day: string) => format(day, { weekday: "short", month: "short", day: "numeric" });
export const longDay = (day: string) => format(day, { weekday: "long", month: "long", day: "numeric" });

export const clock = (time: string) =>
  new Date(time).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

export function dayRange(start: string, end: string) {
  const [a, b] = [start.slice(0, 10), end.slice(0, 10)];
  const options = { month: "short", day: "numeric" } as const;
  if (a === b) return shortDay(a);
  const year = a.slice(0, 4) === b.slice(0, 4) ? {} : ({ year: "numeric" } as const);
  return `${format(a, { ...options, ...year })} – ${format(b, { ...options, ...year })}`;
}

export const covers = (item: { start: string; end: string }, day: string) => {
  const [a, b] = [item.start.slice(0, 10), item.end.slice(0, 10)].sort();
  return a <= day && day <= b;
};
