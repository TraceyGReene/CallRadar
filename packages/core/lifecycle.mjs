// Call reminder lifecycle: pure functions, no timers, no I/O.
export const MIN = 60000;
export const INITIAL_LEAD = 5 * MIN;
export const IMMINENT_LEAD = 45000; // radar sound starts 45 s before the call
export const DUE_WINDOW = 1 * MIN;
const DONE = new Set(['initiated', 'completed', 'canceled', 'missed']);

export function stageOf(call, now) {
  if (DONE.has(call.status)) return 'none';
  if (call.snoozedUntil && call.snoozedUntil > now) return 'none';
  const delta = call.at - now;
  if (delta > INITIAL_LEAD) return 'none';
  if (delta > IMMINENT_LEAD) return call.acknowledged ? 'none' : 'initial';
  if (delta > 0) return call.imminentAcked ? 'none' : 'imminent';
  if (-delta < DUE_WINDOW) return 'due';
  return 'overdue';
}

export function mmss(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
}

export function view(call, now) {
  const stage = stageOf(call, now);
  const delta = call.at - now;
  if (stage === 'initial') return { stage, label: 'UPCOMING CANDIDATE CALL', timer: mmss(delta), sub: 'TIME REMAINING', primary: 'ACKNOWLEDGE REMINDER', progress: Math.min(1, Math.max(0, delta / INITIAL_LEAD)) };
  if (stage === 'imminent') return { stage, label: 'UPCOMING CANDIDATE CALL', timer: mmss(delta), sub: 'TIME REMAINING', primary: 'ACKNOWLEDGE REMINDER', progress: Math.min(1, Math.max(0, delta / INITIAL_LEAD)) };
  if (stage === 'due') return { stage, label: 'CALL DUE', timer: '+' + mmss(-delta), sub: 'TIME ELAPSED', primary: 'CALL INITIATED', progress: 0 };
  if (stage === 'overdue') return { stage, label: 'CALL OVERDUE', timer: '+' + mmss(-delta), sub: 'TIME ELAPSED', primary: 'CALL INITIATED', progress: 0 };
  return { stage };
}

export const acknowledge = (c) => ({ ...c, acknowledged: true });
export const acknowledgeImminent = (c) => ({ ...c, acknowledged: true, imminentAcked: true });
// Radar sound plays from 45 s before the call until the user acknowledges, acts on, or snoozes the call.
export const radarSoundOn = (call, now) => ['imminent', 'due', 'overdue'].includes(stageOf(call, now)) && !call.imminentAcked;
export const snooze = (c, now, minutes = 5) => ({ ...c, snoozedUntil: now + minutes * MIN });
export const reschedule = (c, newAt) => ({ ...c, at: newAt, acknowledged: false, imminentAcked: false, snoozedUntil: 0, status: 'scheduled' });
export const callInitiated = (c, now) => ({ ...c, status: 'initiated', initiatedAt: now });
export const complete = (c, now) => ({ ...c, status: 'completed', completedAt: now });
