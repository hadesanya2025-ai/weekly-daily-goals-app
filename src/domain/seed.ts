import { uid } from './actions';
import type { State } from './types';

const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];

export function seedState(): State {
  return {
    version: 1,
    projects: [
      { id: uid(), name: 'Work', colour: '#2f6b5a', priority: 1, targetShare: 40, side: 'work' },
      { id: uid(), name: 'Learning', colour: '#3d5a99', priority: 2, targetShare: 25, side: 'work' },
      { id: uid(), name: 'Home and health', colour: '#b0552f', priority: 3, targetShare: 25, side: 'life' },
      { id: uid(), name: 'Side projects', colour: '#8a6a17', priority: 4, targetShare: 10, side: 'work' },
    ],
    ideas: [],
    weeks: [],
    goals: [],
    tasks: [],
    routineItems: [
      { id: uid(), label: 'Get up on time', order: 0, days: ALL_DAYS, active: true },
      { id: uid(), label: 'Drink a glass of water', order: 1, days: ALL_DAYS, active: true },
      { id: uid(), label: 'Stretch 10 minutes', order: 2, days: ALL_DAYS, active: true },
      { id: uid(), label: 'Make the bed', order: 3, days: ALL_DAYS, active: true },
      { id: uid(), label: 'Tidy one room', order: 4, days: [0, 1, 2, 3, 4, 5], active: true },
      { id: uid(), label: "Read today's plan", order: 5, days: ALL_DAYS, active: true },
    ],
    routineLogs: [],
    reminders: [
      { key: 'routine', label: 'Morning routine', time: '07:00', enabled: true },
      { key: 'plan', label: 'Plan the day: 5 minutes', time: '08:00', enabled: true },
      { key: 'close', label: "Close the day: tick what's done", time: '21:00', enabled: true },
      { key: 'weekly', label: 'Weekly review: 10 minutes (Sundays)', time: '19:00', enabled: true },
    ],
    quests: [],
    checkpoints: [],
  };
}

/** Prompt questions for Capture, shown one at a time per project. */
export const PROMPTS: Record<string, string[]> = {
  'job search': [
    'Which applications or follow-ups are due this week?',
    'Who could you reach out to for a referral or chat?',
    'Which part of your CV or portfolio is weakest right now?',
  ],
  study: [
    'What topic is blocking progress right now?',
    'What could you practise for 30 minutes a day?',
    'Is there a deadline or exam coming up?',
  ],
  work: [
    'What is due or waiting on you this week?',
    'What would make next month easier?',
    'Which task keeps getting put off, and why?',
  ],
  learning: [
    'What topic is blocking progress right now?',
    'What could you practise for 30 minutes a day?',
    'Is there a deadline or exam coming up?',
  ],
  'home and health': [
    'What at home would feel good to have finished?',
    'What would help you sleep, eat or move better this week?',
    'Is there an appointment you need to book?',
  ],
  'business ideas': [
    'Which idea could you test in under an hour?',
    'What is the one question that would kill or confirm an idea?',
    'Anything to park for good?',
  ],
};

export const GENERIC_PROMPTS = ['What would move this project forward most this week?', 'What is stuck, and why?'];
