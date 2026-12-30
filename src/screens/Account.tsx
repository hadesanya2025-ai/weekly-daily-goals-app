import { useEffect, useState } from 'react';
import { sync } from '../sync/engine';
import type { SyncStatus } from '../sync/engine';
import { disablePush, enablePush, pushState, testPush } from '../sync/push';
import type { PushState } from '../sync/push';
import { useSync } from '../sync/useSync';

function ago(ms: number | null): string {
  if (!ms) return '';
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
}

function statusLine(st: SyncStatus): string {
  const waiting = st.pending ? ` ${st.pending} change${st.pending === 1 ? '' : 's'} waiting to upload.` : '';
  switch (st.phase) {
    case 'syncing': return 'Syncing.';
    case 'synced': return `Synced ${ago(st.lastSyncedAt)}.${waiting}`;
    case 'offline': return `Offline. Changes are saved here and upload when you reconnect.${waiting}`;
    case 'error': return `Could not sync: ${st.error ?? 'unknown error'}. Changes are kept on this device.${waiting}`;
    default: return waiting.trim();
  }
}

export default function Account() {
  const st = useSync();
  if (st.phase === 'off') {
    return (
      <section className="card">
        <h2>Account and sync</h2>
        <p className="muted small">Sync is not set up in this build, so data stays on this device. See the README to connect a Supabase project.</p>
      </section>
    );
  }
  if (st.phase === 'signed-out') return <SignIn />;
  return (
    <section className="card">
      <h2>Account and sync</h2>
      <p className="small">Signed in as <strong>{st.email}</strong></p>
      {st.phase === 'choose' && st.choice ? <Choice local={st.choice.local} account={st.choice.account} /> : <p className={st.phase === 'error' ? 'error' : 'muted small'}>{statusLine(st)}</p>}
      <Push />
      <div className="row gap-s">
        <button className="btn small" onClick={() => sync.kick()}>Sync now</button>
        <button
          className="btn small ghost"
          onClick={() => {
            if (st.pending && !confirm('Some changes have not uploaded yet. Sign out anyway? They stay on this device.')) return;
            void sync.signOut();
          }}
        >
          Sign out
        </button>
      </div>
    </section>
  );
}

function SignIn() {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [link, setLink] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const send = async () => {
    if (!email.includes('@')) return setMsg('Type your email address.');
    setBusy(true);
    const err = await sync.sendLink(email.trim());
    setBusy(false);
    setMsg(err);
    if (!err) setSent(true);
  };
  const openLink = () => setMsg(sync.openEmailLink(link));
  const verify = async () => {
    setBusy(true);
    const err = await sync.verifyCode(email.trim(), code.trim());
    setBusy(false);
    setMsg(err);
  };

  return (
    <section className="card">
      <h2>Account and sync</h2>
      <p className="muted small">Sign in to keep your phone and laptop in step and get reminders when the app is closed. Everything on this device is kept and uploaded the first time.</p>
      {!sent ? (
        <div className="row gap-s">
          <input className="grow" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void send()} placeholder="you@example.com" aria-label="Email" />
          <button className="btn primary" disabled={busy} onClick={() => void send()}>Send link</button>
        </div>
      ) : (
        <>
          <p className="ok">Check your email. On this browser, tap the link. In the installed iPhone app, press and hold the "Log In" link, choose Copy Link, and paste it below.</p>
          <div className="row gap-s">
            <input className="grow" type="url" inputMode="url" value={link} onChange={(e) => setLink(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && openLink()} placeholder="Paste the link from the email…" aria-label="Link from the email" />
            <button className="btn primary" disabled={!link.trim()} onClick={openLink}>Sign in</button>
          </div>
          <p className="muted small">If your email shows a 6-digit code instead, type it here.</p>
          <div className="row gap-s">
            <input className="grow" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void verify()} placeholder="123456" aria-label="Code from the email" />
            <button className="btn" disabled={busy || code.trim().length < 6} onClick={() => void verify()}>Use code</button>
          </div>
          <button className="btn small ghost" onClick={() => { setSent(false); setCode(''); }}>Use a different email</button>
        </>
      )}
      {msg && <p className="error" role="alert">{msg}</p>}
    </section>
  );
}

function Choice({ local, account }: { local: number; account: number }) {
  return (
    <div className="stack">
      <p className="small">
        This device has {local} ideas, goals and tasks, and your account already has {account}. What should this device do?
      </p>
      <div className="row gap-s">
        <button className="btn small primary" onClick={() => sync.choose('merge')}>Keep both</button>
        <button className="btn small" onClick={() => confirm('Replace what is on this device with your account data? Export first if you want a copy.') && sync.choose('account')}>Use account data</button>
      </div>
    </div>
  );
}

const PUSH_TEXT: Record<PushState, string> = {
  unsupported: 'This browser cannot receive push notifications.',
  'needs-install': 'On iPhone, add the app to your Home Screen (Share, then Add to Home Screen) and open it from there to turn on reminders.',
  'no-worker': 'Push works in the built app, not the dev server.',
  denied: 'Notifications are blocked in your browser settings.',
  off: 'Reminders reach this device even when the app is closed.',
  on: 'Push reminders are on for this device.',
};

function Push() {
  const [ps, setPs] = useState<PushState | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const refresh = () => void pushState().then(setPs);
  useEffect(refresh, []);
  if (!ps) return null;

  const act = async (fn: () => Promise<string | null>, okText: string) => {
    const err = await fn();
    setMsg(err ? { ok: false, text: err } : { ok: true, text: okText });
    refresh();
  };

  return (
    <div className="stack">
      <p className="muted small">{PUSH_TEXT[ps]}</p>
      <div className="row gap-s">
        {ps === 'off' && <button className="btn small primary" onClick={() => void act(enablePush, 'Push is on.')}>Turn on push reminders</button>}
        {ps === 'on' && (
          <>
            <button className="btn small" onClick={() => void act(testPush, 'Test sent. It should arrive in a few seconds.')}>Send a test</button>
            <button className="btn small ghost" onClick={() => void act(disablePush, 'Push is off for this device.')}>Turn off</button>
          </>
        )}
      </div>
      {msg && <p className={msg.ok ? 'ok' : 'error'}>{msg.text}</p>}
    </div>
  );
}
