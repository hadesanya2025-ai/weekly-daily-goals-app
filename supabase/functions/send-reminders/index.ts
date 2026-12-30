// Sends the four reminders as Web Push, on Europe/London time. Runs every 5 minutes from pg_cron
// (see supabase/cron.sql). A reminder goes out once per day, at the first run at or after its time
// (up to 30 minutes late, so a missed run still delivers). Rules match the app:
//   routine  daily
//   plan     daily, only if no tasks are planned for today
//   close    daily
//   weekly   Sundays only
// POST {"test": true} with a signed-in user's token sends a test push to that user's devices.
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';
import { isDue, londonNow } from './due.ts';

const BODY: Record<string, { body: string; url: string }> = {
  routine: { body: 'Open your routine checklist.', url: '/' },
  plan: { body: 'Nothing planned yet. Five minutes to plan the day.', url: '/' },
  close: { body: "Tick what's done and carry or drop the rest.", url: '/' },
  weekly: { body: 'Review the week, then capture and pick next week’s goals.', url: '/' },
};

interface Sub { endpoint: string; p256dh: string; auth: string; user_id: string }

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return json({});

  const url = Deno.env.get('SUPABASE_URL')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const cronSecret = Deno.env.get('CRON_SECRET');
  webpush.setVapidDetails(Deno.env.get('VAPID_SUBJECT') ?? 'mailto:reminders@example.invalid', Deno.env.get('VAPID_PUBLIC_KEY')!, Deno.env.get('VAPID_PRIVATE_KEY')!);
  const db = createClient(url, serviceKey, { auth: { persistSession: false } });

  const body = await req.json().catch(() => ({}));
  const isCron = Boolean(cronSecret) && req.headers.get('x-cron-secret') === cronSecret;

  const send = async (subs: Sub[], payload: { title: string; body: string; tag: string; url: string }) => {
    let sent = 0;
    await Promise.all(
      subs.map(async (s) => {
        try {
          await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { TTL: 3600, urgency: 'high' });
          sent++;
        } catch (e) {
          const code = (e as { statusCode?: number }).statusCode;
          if (code === 404 || code === 410) await db.from('push_subscriptions').delete().eq('endpoint', s.endpoint);
          else console.error('push failed', code, (e as Error).message);
        }
      }),
    );
    return sent;
  };

  // Test push for the signed-in caller.
  if (!isCron) {
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer /, '');
    const { data: userData } = await db.auth.getUser(token);
    if (!userData.user || !body.test) return json({ error: 'unauthorised' }, 401);
    const { data: subs } = await db.from('push_subscriptions').select('*').eq('user_id', userData.user.id);
    const sent = await send((subs ?? []) as Sub[], { title: 'Test reminder', body: 'Push works on this device.', tag: 'test', url: '/' });
    return json({ sent });
  }

  const now = londonNow();
  const { data: subs, error: subErr } = await db.from('push_subscriptions').select('*');
  if (subErr) return json({ error: subErr.message }, 500);
  const byUser = new Map<string, Sub[]>();
  for (const s of (subs ?? []) as Sub[]) byUser.set(s.user_id, [...(byUser.get(s.user_id) ?? []), s]);
  if (!byUser.size) return json({ sent: 0, users: 0 });
  const users = [...byUser.keys()];

  const [{ data: reminders }, { data: already }, { data: tasks }] = await Promise.all([
    db.from('reminders').select('user_id, key, label, time, enabled').in('user_id', users).eq('deleted', false).eq('enabled', true),
    db.from('reminder_sends').select('user_id, key').in('user_id', users).eq('date', now.date),
    db.from('tasks').select('user_id').in('user_id', users).eq('date', now.date).eq('deleted', false).eq('dropped', false),
  ]);
  const sentToday = new Set((already ?? []).map((r) => `${r.user_id}:${r.key}`));
  const hasTasks = new Set((tasks ?? []).map((t) => t.user_id));

  let sent = 0;
  const log: string[] = [];
  for (const r of reminders ?? []) {
    if (!BODY[r.key]) continue;
    if (!isDue({ key: r.key, time: r.time, sentToday: sentToday.has(`${r.user_id}:${r.key}`), hasTasksToday: hasTasks.has(r.user_id) }, now)) continue;

    // Claim the send first, so overlapping runs cannot both send it.
    const { error } = await db.from('reminder_sends').insert({ user_id: r.user_id, key: r.key, date: now.date });
    if (error) continue;
    sent += await send(byUser.get(r.user_id) ?? [], { title: r.label, body: BODY[r.key].body, tag: r.key, url: BODY[r.key].url });
    log.push(r.key);
  }
  return json({ sent, reminders: log, london: now });
});
