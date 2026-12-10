// Keeps this laptop's call list in step with the CallRadar cloud database.
// The cloud is the master copy. Changes made here are queued ("outbox") and sent in order;
// if the internet is down they wait and go out later, and local alerts keep working from the local copy.
const ACTIONS = { initiated: 'initiated', complete: 'complete', cancel: 'cancel', missed: 'missed' };

async function call(fetchFn, url, token, method, path, body) {
  const r = await fetchFn(url + '/api' + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let j = {}; try { j = await r.json(); } catch (_) {}
  return { status: r.status, ok: r.ok, body: j };
}

async function login({ fetchFn = fetch, url, pin }) {
  const r = await call(fetchFn, url, null, 'POST', '/login', { pin, device: 'Laptop' });
  if (!r.ok) throw new Error(r.body.error || 'Could not sign in');
  return r.body.token;
}

// Turns the calls already on this laptop into outbox steps so they are uploaded once.
function migrationOps(calls) {
  const ops = [];
  for (const c of calls) {
    if (c.test) continue;
    const id = String(c.id);
    ops.push({ type: 'add', id, call: { id, name: c.name, job: c.job, topic: c.topic, phone: c.phone, notes: c.notes || '', at: c.at } });
    const a = { completed: 'complete', canceled: 'cancel', missed: 'missed', initiated: 'initiated' }[c.status];
    if (a) ops.push({ type: 'patch', id, body: { action: a } });
  }
  return ops;
}

// state = { calls: [], outbox: [] } is the live object; the app may change it while a sync waits on the network.
async function sync({ fetchFn = fetch, url, token, state, log = () => {} }) {
  // 1. send queued changes, oldest first
  while (state.outbox.length) {
    const op = state.outbox[0];
    let r;
    try {
      if (op.type === 'add') r = await call(fetchFn, url, token, 'POST', '/calls', op.call);
      else if (op.type === 'patch') r = await call(fetchFn, url, token, 'PATCH', '/calls/' + encodeURIComponent(op.id), op.body);
      else r = await call(fetchFn, url, token, 'DELETE', '/calls/' + encodeURIComponent(op.id));
    } catch (e) { return { ok: false, offline: true, error: 'No internet' }; }
    if (r.status === 401) return { ok: false, auth: true, error: 'Signed out. Enter your PIN again.' };
    if (r.status >= 500) return { ok: false, offline: true, error: 'Cloud is busy' };
    if (!r.ok) log('dropped ' + op.type + ' ' + op.id + ' -> ' + r.status + ' ' + (r.body.error || ''));
    state.outbox.shift();
  }
  // 2. read the master list
  let r;
  try { r = await call(fetchFn, url, token, 'GET', '/calls'); } catch (e) { return { ok: false, offline: true, error: 'No internet' }; }
  if (r.status === 401) return { ok: false, auth: true, error: 'Signed out. Enter your PIN again.' };
  if (!r.ok) return { ok: false, offline: true, error: 'Cloud is busy' };
  // 3. merge using the live state (the app may have queued new changes while we waited)
  const pending = new Set(state.outbox.map((o) => String(o.id)));
  const merged = r.body.calls.filter((c) => !pending.has(String(c.id)));
  for (const c of state.calls) if (c.test || pending.has(String(c.id))) merged.push(c);
  const before = JSON.stringify(state.calls);
  state.calls = merged.map((c) => ({ ...c, id: String(c.id) }));
  return { ok: true, changed: before !== JSON.stringify(state.calls) };
}

// Describes a local change as outbox steps. Returns [] for local-only test calls.
function opsFor(kind, call, extra = {}) {
  if (!call || call.test) return [];
  const id = String(call.id);
  if (kind === 'add') return [{ type: 'add', id, call: { id, name: call.name, job: call.job, topic: call.topic, phone: call.phone, notes: call.notes || '', at: call.at } }];
  if (kind === 'delete') return [{ type: 'delete', id }];
  return [{ type: 'patch', id, body: { action: kind, ...extra } }];
}

module.exports = { login, sync, opsFor, migrationOps, ACTIONS };
