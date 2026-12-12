export const DEFAULT_TIME = "09:00";

const MONTHS_LONG = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export function toISODate(d: Date) {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

export function parseDate(s: string) {
  const [y, m, d] = s.slice(0, 10).split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function isValidDate(s: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  return toISODate(parseDate(s)) === s;
}

export function isValidTime(s: string) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
}

// Due date + optional "HH:MM" (defaults to 09:00) -> local Date
export function toDateTime(dueDate: string, dueTime: string | null) {
  const base = parseDate(dueDate);
  const t = dueTime && isValidTime(dueTime) ? dueTime : DEFAULT_TIME;
  const [h, m] = t.split(":").map(Number);
  base.setHours(h, m, 0, 0);
  return base;
}

// "21:30" -> "9:30 PM"
export function formatTime(t: string) {
  const [h, m] = t.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
}

// "2026-12-23" -> "December 23, 2026"
export function formatDateLong(s: string) {
  const d = parseDate(s);
  return `${MONTHS_LONG[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

/* ───────────── Flexible input parsing ───────────── */

function monthIndex(word: string) {
  const w = word.toLowerCase().replace(/\./g, "");
  if (w.length < 3) return -1;
  return MONTHS_LONG.findIndex((m) => m.toLowerCase().startsWith(w));
}

// Accepts: "December 23 2026", "Dec 23, 2026", "23 December 2026", "2026-12-23"
// Returns "YYYY-MM-DD" or null
export function parseDateInput(input: string): string | null {
  const s = input.trim().replace(/,/g, " ").replace(/\s+/g, " ");
  if (!s) return null;
  if (isValidDate(s)) return s;

  let month = -1;
  let day = 0;
  let year = 0;

  let m = s.match(/^([A-Za-z.]+) (\d{1,2})(?:st|nd|rd|th)? (\d{4})$/);
  if (m) {
    month = monthIndex(m[1]);
    day = Number(m[2]);
    year = Number(m[3]);
  } else {
    m = s.match(/^(\d{1,2})(?:st|nd|rd|th)? ([A-Za-z.]+) (\d{4})$/);
    if (!m) return null;
    day = Number(m[1]);
    month = monthIndex(m[2]);
    year = Number(m[3]);
  }
  if (month < 0) return null;

  const d = new Date(year, month, day);
  if (d.getFullYear() !== year || d.getMonth() !== month || d.getDate() !== day) return null;
  return toISODate(d);
}

// Accepts: "9pm", "9 PM", "8:30am", "12am", "21:30", "9:30"
// Returns "HH:MM" (24-hour) or null
export function parseTimeInput(input: string): string | null {
  const s = input.trim().toLowerCase().replace(/\./g, "").replace(/\s+/g, "");
  const m = s.match(/^(\d{1,2})(?::(\d{2}))?(am|pm)?$/);
  if (!m) return null;

  let h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  const meridiem = m[3];
  if (min > 59) return null;

  if (meridiem) {
    if (h < 1 || h > 12) return null;
    if (meridiem === "am") h = h === 12 ? 0 : h;
    else h = h === 12 ? 12 : h + 12;
  } else if (h > 23) {
    return null;
  }
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}