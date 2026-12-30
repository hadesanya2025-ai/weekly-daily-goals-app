// Pure scheduling rules for send-reminders: no Deno or network, so the app's Vitest suite tests them.

export const TZ = 'Europe/London';
/** A reminder goes out at the first run at or after its time, up to this many minutes late. */
export const GRACE_MINS = 30;

export interface LondonNow {
  date: string; // YYYY-MM-DD
  mins: number; // minutes since midnight
  sunday: boolean;
}

export function londonNow(now: Date = new Date()): LondonNow {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, mins: Number(parts.hour) * 60 + Number(parts.minute), sunday: parts.weekday === 'Sun' };
}

export const toMins = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

export interface DueInput {
  key: string;
  time: string | null;
  /** Already sent to this user today. */
  sentToday: boolean;
  /** The user has at least one live task dated today. */
  hasTasksToday: boolean;
}

/** Whether a reminder should be sent on this run. Matches the app's in-app rules. */
export function isDue(r: DueInput, now: LondonNow): boolean {
  if (!r.time || !/^\d{1,2}:\d{2}$/.test(r.time)) return false;
  const due = toMins(r.time);
  if (now.mins < due || now.mins >= due + GRACE_MINS) return false;
  if (r.sentToday) return false;
  if (r.key === 'weekly' && !now.sunday) return false;
  if (r.key === 'plan' && r.hasTasksToday) return false;
  return true;
}
