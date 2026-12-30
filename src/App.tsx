import { useEffect, useState } from 'react';
import type { Reminder } from './domain/types';
import { notify, schedule } from './reminders';
import { pushState } from './sync/push';
import Ideas from './screens/Ideas';
import PlanDay from './screens/PlanDay';
import Settings from './screens/Settings';
import ThisWeek from './screens/ThisWeek';
import Today from './screens/Today';
import { useStore } from './store';

export type Tab = 'today' | 'plan' | 'week' | 'ideas' | 'settings';

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'today', label: 'Today', icon: 'M4 12l5 5L20 6' },
  { id: 'plan', label: 'Plan day', icon: 'M4 6h16M4 12h10M4 18h7' },
  { id: 'week', label: 'Week', icon: 'M5 5h14v14H5zM5 10h14M10 5v14' },
  { id: 'ideas', label: 'Ideas', icon: 'M12 3a6 6 0 0 1 3.5 10.9V17h-7v-3.1A6 6 0 0 1 12 3zM9.5 21h5' },
  { id: 'settings', label: 'Settings', icon: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM4 12h2M18 12h2M12 4v2M12 18v2' },
];

const ROUTE: Record<Reminder['key'], Tab> = { routine: 'today', plan: 'plan', close: 'today', weekly: 'week' };

export default function App() {
  const { state } = useStore();
  const [tab, setTab] = useState<Tab>('today');
  const [banner, setBanner] = useState<Reminder | null>(null);

  // Server push handles reminders when it is on for this device; otherwise fall back to in-app timers.
  const [pushOn, setPushOn] = useState(false);
  useEffect(() => {
    const check = () => void pushState().then((p) => setPushOn(p === 'on'));
    check();
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  }, [tab]);

  useEffect(() => {
    if (pushOn) return;
    const fire = (r: Reminder) => {
      setBanner(r);
      void notify(r);
    };
    return schedule(state, fire);
    // Reschedule when reminder settings or today's tasks change.
  }, [state.reminders, state.tasks, pushOn]); // eslint-disable-line react-hooks/exhaustive-deps

  const snooze = (r: Reminder) => {
    setBanner(null);
    window.setTimeout(() => {
      setBanner(r);
      void notify(r);
    }, 60 * 60 * 1000);
  };

  return (
    <div className="app">
      {banner && (
        <div className="banner" role="status">
          <span>{banner.label}</span>
          <div className="row gap-s">
            <button className="btn small primary" onClick={() => { setTab(ROUTE[banner.key]); setBanner(null); }}>Open</button>
            <button className="btn small" onClick={() => snooze(banner)}>Snooze 1h</button>
            <button className="btn small ghost" aria-label="Dismiss" onClick={() => setBanner(null)}>✕</button>
          </div>
        </div>
      )}
      <main className="screen">
        {tab === 'today' && <Today go={setTab} />}
        {tab === 'plan' && <PlanDay go={setTab} />}
        {tab === 'week' && <ThisWeek go={setTab} />}
        {tab === 'ideas' && <Ideas />}
        {tab === 'settings' && <Settings />}
      </main>
      <nav className="tabbar" aria-label="Main">
        {TABS.map((t) => (
          <button key={t.id} className={`tab ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)} aria-current={tab === t.id ? 'page' : undefined}>
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d={t.icon} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
            <span>{t.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
