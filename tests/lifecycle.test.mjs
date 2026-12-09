import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../packages/core/lifecycle.mjs';
const T = Date.UTC(2026, 11, 10, 16, 30); // call time
const call = { id: 1, at: T, status: 'scheduled' };
test('no alert earlier than 5 minutes', () => assert.equal(L.stageOf(call, T - 5 * 60000 - 1), 'none'));
test('initial alert at exactly 5 minutes shows 05:00', () => { const v = L.view(call, T - 300000); assert.equal(v.stage, 'initial'); assert.equal(v.timer, '05:00'); });
test('countdown 04:59 one second later', () => assert.equal(L.view(call, T - 299000).timer, '04:59'));
test('acknowledge hides initial, due still comes', () => {
  const c = L.acknowledge(call);
  assert.equal(L.stageOf(c, T - 60000), 'none');
  assert.equal(L.stageOf(c, T), 'due');
});
test('due then overdue with elapsed', () => {
  assert.equal(L.stageOf(call, T + 30000), 'due');
  const v = L.view(call, T + 222000); assert.equal(v.stage, 'overdue'); assert.equal(v.timer, '+03:42');
});
test('snooze hides alert until snooze ends, then returns', () => {
  const c = L.snooze(call, T + 120000, 5);
  assert.equal(L.stageOf(c, T + 200000), 'none');
  assert.equal(L.stageOf(c, T + 120000 + 300000), 'overdue');
});
test('call initiated stops alerts', () => assert.equal(L.stageOf(L.callInitiated(call, T + 1), T + 400000), 'none'));
test('reschedule resets everything', () => {
  const c = L.reschedule(L.acknowledge(L.snooze(call, T, 5)), T + 3600000);
  assert.equal(c.acknowledged, false); assert.equal(L.stageOf(c, T + 3600000 - 100000), 'initial');
});
test('complete/cancel/missed never alert', () => { for (const s of ['completed','canceled','missed']) assert.equal(L.stageOf({ ...call, status: s }, T + 99999), 'none'); });

test('imminent stage starts 45 seconds before the call', () => {
  assert.equal(L.stageOf(call, T - 45001), 'initial');
  assert.equal(L.stageOf(call, T - 45000), 'imminent');
  assert.equal(L.view(call, T - 30000).primary, 'ACKNOWLEDGE REMINDER');
});
test('acknowledging at 5 minutes does not stop the 45 second alert', () => {
  const c = L.acknowledge(call);
  assert.equal(L.stageOf(c, T - 120000), 'none');
  assert.equal(L.stageOf(c, T - 40000), 'imminent');
  assert.equal(L.radarSoundOn(c, T - 40000), true);
});
test('acknowledging the imminent alert stops the radar sound for good', () => {
  const c = L.acknowledgeImminent(call);
  assert.equal(L.radarSoundOn(c, T - 30000), false);
  assert.equal(L.radarSoundOn(c, T + 5000), false);
  assert.equal(L.radarSoundOn(c, T + 400000), false);
});
test('radar sound keeps repeating through due and overdue until acted on', () => {
  assert.equal(L.radarSoundOn(call, T - 10000), true);
  assert.equal(L.radarSoundOn(call, T + 30000), true);
  assert.equal(L.radarSoundOn(call, T + 600000), true);
  assert.equal(L.radarSoundOn(L.callInitiated(call, T + 5000), T + 6000), false);
  assert.equal(L.radarSoundOn(L.snooze(call, T + 1000, 5), T + 60000), false);
});
test('reschedule re-arms the radar sound', () => {
  const c = L.reschedule(L.acknowledgeImminent(call), T + 3600000);
  assert.equal(L.radarSoundOn(c, T + 3600000 - 10000), true);
});
