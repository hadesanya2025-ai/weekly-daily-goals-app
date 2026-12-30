import { describe, expect, it } from 'vitest';
import { isDue, londonNow } from './functions/send-reminders/due';

const at = (iso: string) => londonNow(new Date(iso));
const base = { key: 'routine', time: '06:30', sentToday: false, hasTasksToday: false };

describe('londonNow', () => {
  it('uses GMT in winter and BST in summer', () => {
    expect(at('2026-11-25T06:30:00Z')).toEqual({ date: '2026-11-25', mins: 390, sunday: false });
    expect(at('2026-06-30T05:30:00Z')).toEqual({ date: '2026-06-30', mins: 390, sunday: false });
  });
  it('rolls the date at London midnight, not UTC', () => {
    expect(at('2026-06-30T23:30:00Z').date).toBe('2026-07-01');
    expect(at('2026-11-29T12:00:00Z').sunday).toBe(true);
  });
});

describe('isDue', () => {
  it('fires from its time until 30 minutes late, not before', () => {
    expect(isDue(base, at('2026-11-25T06:29:00Z'))).toBe(false);
    expect(isDue(base, at('2026-11-25T06:30:00Z'))).toBe(true);
    expect(isDue(base, at('2026-11-25T06:59:00Z'))).toBe(true);
    expect(isDue(base, at('2026-11-25T07:00:00Z'))).toBe(false);
  });
  it('follows London time across the clock change', () => {
    expect(isDue(base, at('2026-06-30T05:35:00Z'))).toBe(true); // 06:35 BST
    expect(isDue(base, at('2026-06-30T06:35:00Z'))).toBe(false); // 07:35 BST
  });
  it('sends once a day', () => {
    expect(isDue({ ...base, sentToday: true }, at('2026-11-25T06:35:00Z'))).toBe(false);
  });
  it('sends the weekly plan on Sundays only', () => {
    const weekly = { ...base, key: 'weekly', time: '19:00' };
    expect(isDue(weekly, at('2026-11-29T19:05:00Z'))).toBe(true); // Sunday
    expect(isDue(weekly, at('2026-11-28T19:05:00Z'))).toBe(false); // Saturday
  });
  it('skips "plan the day" when tasks are already planned', () => {
    const plan = { ...base, key: 'plan', time: '07:15' };
    expect(isDue(plan, at('2026-11-25T07:15:00Z'))).toBe(true);
    expect(isDue({ ...plan, hasTasksToday: true }, at('2026-11-25T07:15:00Z'))).toBe(false);
  });
  it('ignores a blank or malformed time', () => {
    expect(isDue({ ...base, time: null }, at('2026-11-25T06:30:00Z'))).toBe(false);
    expect(isDue({ ...base, time: '6.30' }, at('2026-11-25T06:30:00Z'))).toBe(false);
  });
});
