import test from 'node:test'; import assert from 'node:assert';
import { createRequire } from 'node:module';
const cloud = createRequire(import.meta.url)('../apps/windows-agent/cloud-sync.js');

// A tiny pretend cloud: same routes as the real one, kept in memory.
function fakeCloud() {
  const db = new Map(); let down = false, authOk = true; const log = [];
  const fetchFn = async (url, o) => {
    if (down) throw new Error('offline');
    const path = url.replace(/^.*\/api/, ''), m = o.method, body = o.body ? JSON.parse(o.body) : {};
    log.push(m + ' ' + path);
    const res = (status, b) => ({ status, ok: status < 300, json: async () => b });
    if (path === '/login') return body.pin === '123456' ? res(200, { token: 't' }) : res(401, { error: 'Wrong PIN' });
    if (!authOk || o.headers.authorization !== 'Bearer t') return res(401, { error: 'Sign in required' });
    if (path === '/calls' && m === 'GET') return res(200, { calls: [...db.values()], now: Date.now() });
    if (path === '/calls' && m === 'POST') { if (!db.has(body.id)) db.set(body.id, { ...body, status: 'scheduled' }); return res(200, { call: db.get(body.id) }); }
    const id = decodeURIComponent(path.split('/')[2]);
    if (!db.has(id)) return res(404, { error: 'Not found' });
    if (m === 'DELETE') { db.delete(id); return res(200, { ok: true }); }
    const c = db.get(id), a = body.action;
    if (a === 'complete') c.status = 'completed'; if (a === 'acknowledge') c.acknowledged = true;
    if (a === 'reschedule') { c.at = body.at; c.status = 'scheduled'; }
    return res(200, { call: c });
  };
  return { db, fetchFn, log, setDown: (v) => (down = v), setAuth: (v) => (authOk = v) };
}
const mk = (id, extra = {}) => ({ id, name: 'N' + id, job: 'J', topic: 'T', phone: '2025550142', at: 1e12 + Number(id.length), ...extra });

test('login returns a token or an error', async () => {
  const c = fakeCloud();
  assert.strictEqual(await cloud.login({ fetchFn: c.fetchFn, url: 'http://x', pin: '123456' }), 't');
  await assert.rejects(cloud.login({ fetchFn: c.fetchFn, url: 'http://x', pin: 'nope' }), /Wrong PIN/);
});
test('a call added on the phone shows up on the laptop', async () => {
  const c = fakeCloud(); c.db.set('p1', { ...mk('p1'), status: 'scheduled' });
  const state = { calls: [], outbox: [] };
  const r = await cloud.sync({ fetchFn: c.fetchFn, url: 'http://x', token: 't', state });
  assert.ok(r.ok && r.changed); assert.deepStrictEqual(state.calls.map((x) => x.id), ['p1']);
});
test('a call added on the laptop reaches the cloud, and only once', async () => {
  const c = fakeCloud(); const call = mk('l1');
  const state = { calls: [call], outbox: cloud.opsFor('add', call) };
  await cloud.sync({ fetchFn: c.fetchFn, url: 'http://x', token: 't', state });
  await cloud.sync({ fetchFn: c.fetchFn, url: 'http://x', token: 't', state });
  assert.strictEqual(c.db.size, 1); assert.strictEqual(state.outbox.length, 0); assert.strictEqual(state.calls.length, 1);
});
test('changes made offline wait, local copy is kept, then they go out', async () => {
  const c = fakeCloud(); c.db.set('a', { ...mk('a'), status: 'scheduled' });
  const state = { calls: [{ ...mk('a'), status: 'completed' }], outbox: cloud.opsFor('complete', mk('a')) };
  c.setDown(true);
  const off = await cloud.sync({ fetchFn: c.fetchFn, url: 'http://x', token: 't', state });
  assert.ok(!off.ok && off.offline); assert.strictEqual(state.outbox.length, 1); assert.strictEqual(state.calls[0].status, 'completed');
  c.setDown(false);
  const on = await cloud.sync({ fetchFn: c.fetchFn, url: 'http://x', token: 't', state });
  assert.ok(on.ok); assert.strictEqual(c.db.get('a').status, 'completed'); assert.strictEqual(state.calls[0].status, 'completed');
});
test('pending local changes are not overwritten by an older cloud copy', async () => {
  const c = fakeCloud(); c.db.set('a', { ...mk('a'), status: 'scheduled' });
  const state = { calls: [{ ...mk('a'), at: 5 }], outbox: [{ type: 'patch', id: 'a', body: { action: 'reschedule', at: 5 } }] };
  c.fetchFn.bind(null);
  const slow = async (u, o) => { const r = await c.fetchFn(u, o); if (o.method === 'GET') state.outbox.push({ type: 'patch', id: 'a', body: { action: 'complete' } }); return r; };
  await cloud.sync({ fetchFn: slow, url: 'http://x', token: 't', state });
  assert.strictEqual(state.calls[0].at, 5); assert.strictEqual(state.outbox.length, 1);
});
test('calls deleted elsewhere disappear; test calls stay local', async () => {
  const c = fakeCloud();
  const state = { calls: [mk('gone'), { id: 99, test: true, name: 'T' }], outbox: [] };
  await cloud.sync({ fetchFn: c.fetchFn, url: 'http://x', token: 't', state });
  assert.deepStrictEqual(state.calls.map((x) => String(x.id)), ['99']);
  assert.deepStrictEqual(cloud.opsFor('add', { id: 99, test: true }), []);
});
test('signed out is reported and nothing is lost', async () => {
  const c = fakeCloud(); c.setAuth(false); const call = mk('x');
  const state = { calls: [call], outbox: cloud.opsFor('add', call) };
  const r = await cloud.sync({ fetchFn: c.fetchFn, url: 'http://x', token: 't', state });
  assert.ok(r.auth && !r.ok); assert.strictEqual(state.outbox.length, 1); assert.strictEqual(state.calls.length, 1);
});
test('first connect uploads the calls already on the laptop, with their status', async () => {
  const c = fakeCloud();
  const local = [mk('1'), { ...mk('2'), status: 'completed' }, { id: 7, test: true }];
  const state = { calls: local, outbox: cloud.migrationOps(local) };
  await cloud.sync({ fetchFn: c.fetchFn, url: 'http://x', token: 't', state });
  assert.strictEqual(c.db.size, 2); assert.strictEqual(c.db.get('2').status, 'completed');
});
