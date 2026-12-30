// Web Push subscription for this browser. The Edge Function `send-reminders` sends the pushes.
import { VAPID_PUBLIC_KEY, supabase } from './client';

export type PushState = 'unsupported' | 'needs-install' | 'no-worker' | 'off' | 'on' | 'denied';

const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function registration(): Promise<ServiceWorkerRegistration | undefined> {
  if (!('serviceWorker' in navigator)) return undefined;
  return navigator.serviceWorker.getRegistration();
}

export async function pushState(): Promise<PushState> {
  if (!supabase || !VAPID_PUBLIC_KEY) return 'unsupported';
  if (!('PushManager' in window) || !('Notification' in window)) return isIOS() && !standalone() ? 'needs-install' : 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const reg = await registration();
  if (!reg) return 'no-worker';
  const sub = await reg.pushManager.getSubscription();
  return sub ? 'on' : 'off';
}

export async function enablePush(): Promise<string | null> {
  if (!supabase) return 'Sync is not set up.';
  const reg = await registration();
  if (!reg) return 'Push needs the built app (npm run build, then preview or deploy).';
  if ((await Notification.requestPermission()) !== 'granted') return 'Notifications are blocked in your browser settings.';
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC_KEY) }));
  const j = sub.toJSON();
  const { error } = await supabase
    .from('push_subscriptions')
    .upsert({ endpoint: sub.endpoint, p256dh: j.keys?.p256dh, auth: j.keys?.auth, user_agent: navigator.userAgent.slice(0, 200) }, { onConflict: 'endpoint' });
  return error ? error.message : null;
}

export async function disablePush(): Promise<string | null> {
  const reg = await registration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return null;
  if (supabase) await supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
  await sub.unsubscribe();
  return null;
}

/** Ask the Edge Function to send a test push to this account right now. */
export async function testPush(): Promise<string | null> {
  if (!supabase) return 'Sync is not set up.';
  const { data, error } = await supabase.functions.invoke('send-reminders', { body: { test: true } });
  if (error) return error.message;
  const sent = (data as { sent?: number } | null)?.sent ?? 0;
  return sent ? null : 'No device received it. Turn push on first.';
}
