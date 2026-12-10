import { nextBusinessDays, upcomingBusinessDays } from '../packages/calendar/business-days.mjs';
import assert from 'node:assert/strict';

const tz = 'America/New_York';
// Wed Dec 9 2026, noon ET -> Dec 10,11,14,15,16,17 (today excluded)
assert.deepEqual(nextBusinessDays(new Date('2026-12-09T17:00:00Z'), tz),
  ['2026-12-10','2026-12-11','2026-12-14','2026-12-15','2026-12-16','2026-12-17']);
// Friday -> skips weekend
assert.deepEqual(nextBusinessDays(new Date('2026-12-11T17:00:00Z'), tz).slice(0,2),
  ['2026-12-14','2026-12-15']);
// Late evening ET is still the same local day (UTC already next day)
assert.deepEqual(nextBusinessDays(new Date('2026-12-10T03:30:00Z'), tz)[0], '2026-12-10');
// Month/year boundary
assert.deepEqual(nextBusinessDays(new Date('2026-12-30T17:00:00Z'), tz),
  ['2026-12-31','2027-01-01','2027-01-04','2027-01-05','2027-01-06','2027-01-07']);
// Future Calendar: starts today, 7 business days
assert.deepEqual(upcomingBusinessDays(new Date('2026-12-10T17:00:00Z'), tz),
  ['2026-12-10','2026-12-11','2026-12-14','2026-12-15','2026-12-16','2026-12-17','2026-12-18']);
// Saturday -> starts Monday
assert.deepEqual(upcomingBusinessDays(new Date('2026-12-12T17:00:00Z'), tz).slice(0,2), ['2026-12-14','2026-12-15']);
assert.equal(upcomingBusinessDays(new Date('2026-12-10T17:00:00Z'), tz).length, 7);
console.log('all business-day tests passed');
