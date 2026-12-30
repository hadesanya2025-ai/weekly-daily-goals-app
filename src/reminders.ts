// In-app reminder fallback: scheduled in the open (or backgrounded) app. Used only when this
// device has no Web Push subscription; otherwise supabase/functions/send-reminders sends them.
import { nowLondonMinutes, todayLondon, weekday } from './domain/rules';
import type { Reminder, State } from './domain/types';

export type FireHandler = (r: Reminder) => void;

const toMins = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

/** Reminders due later today, with ms until each fires. */
export function upcoming(state: State, now: Date = new Date()): { reminder: Reminder; inMs: number }[] {
  const today = todayLondon(now);
  const nowMins = nowLondonMinutes(now);
  const hasTasks = state.tasks.some((t) => t.date === today && !t.dropped);
  return state.reminders
    .filter((r) => r.enabled)
    .filter((r) => (r.key === 'weekly' ? weekday(today) === 6 : true))
    .filter((r) => (r.key === 'plan' ? !hasTasks : true))
    .map((r) => ({ reminder: r, inMs: (toMins(r.time) - nowMins) * 60_000 - now.getSeconds() * 1000 }))
    .filter((x) => x.inMs > 0);
}

export function schedule(state: State, onFire: FireHandler): () => void {
  const timers = upcoming(state).map(({ reminder, inMs }) => window.setTimeout(() => onFire(reminder), inMs));
  return () => timers.forEach((t) => window.clearTimeout(t));
}

export async function notify(r: Reminder): Promise<void> {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const reg = await navigator.serviceWorker?.getRegistration();
  const body = r.key === 'routine' ? 'Open your routine checklist.' : r.key === 'weekly' ? 'Close the week and plan the next: about 8 minutes.' : 'Open Today.';
  if (reg) await reg.showNotification(r.label, { body, tag: r.key, data: { url: '/' } });
  else new Notification(r.label, { body, tag: r.key });
}

export async function askPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (!('Notification' in window)) return 'unsupported';
  return Notification.requestPermission();
}
