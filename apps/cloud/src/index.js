import * as L from '../../../packages/core/lifecycle.mjs';
import { sendPush, newVapid } from './push.js';

const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT)',
  'CREATE TABLE IF NOT EXISTS tokens(hash TEXT PRIMARY KEY, device TEXT, created INTEGER, last_seen INTEGER)',
  `CREATE TABLE IF NOT EXISTS calls(id TEXT PRIMARY KEY, name TEXT, job TEXT, topic TEXT, phone TEXT, notes TEXT, at INTEGER,
    status TEXT DEFAULT 'scheduled', acknowledged INTEGER DEFAULT 0, imminent_acked INTEGER DEFAULT 0, snoozed_until INTEGER DEFAULT 0,
    initial_sent_at INTEGER DEFAULT 0, due_sent_at INTEGER DEFAULT 0, last_repeat_at INTEGER DEFAULT 0, repeat_count INTEGER DEFAULT 0,
    deleted INTEGER DEFAULT 0, created_at INTEGER, updated_at INTEGER)`,
  'CREATE INDEX IF NOT EXISTS idx_calls_at ON calls(at)',
  'CREATE TABLE IF NOT EXISTS subs(endpoint TEXT PRIMARY KEY, p256dh TEXT, auth TEXT, device TEXT, created INTEGER)',
];
let ready = false;
async function ensureSchema(env) { if (ready) return; await env.DB.batch(SCHEMA.map((s) => env.DB.prepare(s))); ready = true; }

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const hex = (buf) => [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('');
const sha = async (s) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const getMeta = async (env, k) => (await env.DB.prepare('SELECT v FROM meta WHERE k=?').bind(k).first())?.v ?? null;
const setMeta = (env, k, v) => env.DB.prepare('INSERT INTO meta(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').bind(k, v).run();
const DEFAULT_SETTINGS = { tz: 'America/New_York', repeatMinutes: 5, repeatCap: 12, snoozeMinutes: 5 };
const getSettings = async (env) => ({ ...DEFAULT_SETTINGS, ...JSON.parse((await getMeta(env, 'settings')) || '{}') });

async function pinHash(pin, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 5000 }, key, 256));
}
async function issueToken(env, device) {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  await env.DB.prepare('INSERT INTO tokens(hash,device,created,last_seen) VALUES(?,?,?,?)').bind(await sha(token), String(device || 'device').slice(0, 40), Date.now(), Date.now()).run();
  return token;
}
async function authed(req, env) {
  const t = (req.headers.get('Authorization') || '').replace(/^Bearer /, '');
  if (!t) return false;
  const row = await env.DB.prepare('SELECT hash FROM tokens WHERE hash=?').bind(await sha(t)).first();
  return !!row;
}

const rowToCall = (r) => ({ id: r.id, name: r.name, job: r.job, topic: r.topic, phone: r.phone, notes: r.notes || '', at: r.at, status: r.status,
  acknowledged: !!r.acknowledged, imminentAcked: !!r.imminent_acked, snoozedUntil: r.snoozed_until || 0, updatedAt: r.updated_at });
async function saveCall(env, c) {
  await env.DB.prepare(`UPDATE calls SET name=?,job=?,topic=?,phone=?,notes=?,at=?,status=?,acknowledged=?,imminent_acked=?,snoozed_until=?,
    initial_sent_at=?,due_sent_at=?,last_repeat_at=?,repeat_count=?,updated_at=? WHERE id=?`)
    .bind(c.name, c.job, c.topic, c.phone, c.notes || '', c.at, c.status, c.acknowledged ? 1 : 0, c.imminentAcked ? 1 : 0, c.snoozedUntil || 0,
      c.initial_sent_at || 0, c.due_sent_at || 0, c.last_repeat_at || 0, c.repeat_count || 0, Date.now(), c.id).run();
}
async function loadFull(env, id) { return env.DB.prepare('SELECT * FROM calls WHERE id=? AND deleted=0').bind(id).first(); }

async function getVapid(env) {
  let v = await getMeta(env, 'vapid');
  if (!v) { v = JSON.stringify(await newVapid()); await setMeta(env, 'vapid', v); }
  return JSON.parse(v);
}

function timeText(ms, tz) { return new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz }); }
function messageFor(kind, row, now, tz) {
  const body = [timeText(row.at, tz), row.name, row.job, row.topic].join(' | ');
  const title = kind === 'initial' ? 'CALL IN 5 MIN' : kind === 'due' ? 'CALL DUE' : 'CALL OVERDUE +' + L.mmss(now - row.at);
  return { title, body, tag: row.id + ':' + (kind === 'repeat' ? 'overdue' : kind), url: '/?call=' + encodeURIComponent(row.id), id: row.id, kind };
}
async function pushAll(env, message) {
  const subs = (await env.DB.prepare('SELECT * FROM subs').all()).results;
  if (!subs.length) return { sent: 0, total: 0 };
  const vapid = await getVapid(env);
  let sent = 0;
  for (const s of subs) {
    try {
      const r = await sendPush(s, message, vapid, 'mailto:tracey.greene@gmail.com');
      if (r.ok) sent++; else if (r.gone) await env.DB.prepare('DELETE FROM subs WHERE endpoint=?').bind(s.endpoint).run();
      else console.log('push status', r.status);
    } catch (e) { console.log('push error', String(e)); }
  }
  return { sent, total: subs.length };
}

// Runs every minute. Stage timestamps on each call make it idempotent: nothing is sent twice.
export async function runReminders(env, now = Date.now()) {
  await ensureSchema(env);
  const st = await getSettings(env);
  const rows = (await env.DB.prepare("SELECT * FROM calls WHERE deleted=0 AND status='scheduled' AND at BETWEEN ? AND ?").bind(now - 24 * 3600e3, now + L.INITIAL_LEAD + 60000).all()).results;
  let sentCount = 0;
  for (const row of rows) {
    const call = rowToCall(row), stage = L.stageOf(call, now);
    let kind = null;
    if ((stage === 'initial' || stage === 'imminent') && !row.initial_sent_at) kind = 'initial';
    else if ((stage === 'due' || stage === 'overdue') && !row.due_sent_at) kind = 'due';
    else if (stage === 'overdue' && row.due_sent_at && row.repeat_count < st.repeatCap &&
      now - Math.max(row.last_repeat_at, row.due_sent_at) >= st.repeatMinutes * 60000) kind = 'repeat';
    if (!kind) continue;
    const r = await pushAll(env, messageFor(kind, row, now, st.tz));
    if (r.sent > 0 || r.total === 0) {
      if (kind === 'initial') row.initial_sent_at = now; else if (kind === 'due') row.due_sent_at = now; else { row.last_repeat_at = now; row.repeat_count++; }
      await saveCall(env, { ...call, initial_sent_at: row.initial_sent_at, due_sent_at: row.due_sent_at, last_repeat_at: row.last_repeat_at, repeat_count: row.repeat_count });
      sentCount += r.sent;
    }
  }
  return sentCount;
}

const need = (o, ks) => ks.find((k) => !String(o[k] ?? '').trim());
async function api(req, env, url) {
  const p = url.pathname, m = req.method;
  await ensureSchema(env);
  if (p === '/api/status' && m === 'GET') return json({ setup: !!(await getMeta(env, 'pin_hash')) });
  if ((p === '/api/setup' || p === '/api/login') && m === 'POST') {
    const b = await req.json().catch(() => ({})), pin = String(b.pin || '');
    const hash = await getMeta(env, 'pin_hash');
    if (p === '/api/setup') {
      if (hash) return json({ error: 'Already set up' }, 409);
      if (pin.length < 6) return json({ error: 'Use at least 6 characters' }, 400);
      const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
      await setMeta(env, 'pin_salt', salt); await setMeta(env, 'pin_hash', await pinHash(pin, salt));
      return json({ token: await issueToken(env, b.device) });
    }
    if (!hash) return json({ error: 'Not set up' }, 409);
    const lock = Number(await getMeta(env, 'lock_until') || 0);
    if (lock > Date.now()) return json({ error: 'Too many tries. Wait a few minutes.' }, 429);
    if (await pinHash(pin, await getMeta(env, 'pin_salt')) !== hash) {
      const fails = Number(await getMeta(env, 'fails') || 0) + 1;
      await setMeta(env, 'fails', String(fails % 5));
      if (fails >= 5) await setMeta(env, 'lock_until', String(Date.now() + 10 * 60000));
      return json({ error: 'Wrong PIN' }, 401);
    }
    await setMeta(env, 'fails', '0');
    return json({ token: await issueToken(env, b.device) });
  }
  if (!(await authed(req, env))) return json({ error: 'Sign in required' }, 401);
  if (p === '/api/vapid' && m === 'GET') return json({ publicKey: (await getVapid(env)).publicKey });
  if (p === '/api/settings') {
    if (m === 'PATCH') { const b = await req.json().catch(() => ({})); const s = { ...(await getSettings(env)) };
      for (const k of Object.keys(DEFAULT_SETTINGS)) if (k in b) s[k] = k === 'tz' ? String(b[k]) : Math.max(1, Math.min(120, Number(b[k]) || DEFAULT_SETTINGS[k]));
      await setMeta(env, 'settings', JSON.stringify(s)); return json(s); }
    return json(await getSettings(env));
  }
  if (p === '/api/push/subscribe' && m === 'POST') {
    const b = await req.json().catch(() => ({})), s = b.subscription || {};
    if (!s.endpoint || !s.keys?.p256dh || !s.keys?.auth) return json({ error: 'Bad subscription' }, 400);
    await env.DB.prepare('INSERT INTO subs(endpoint,p256dh,auth,device,created) VALUES(?,?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET p256dh=excluded.p256dh,auth=excluded.auth,device=excluded.device')
      .bind(s.endpoint, s.keys.p256dh, s.keys.auth, String(b.device || 'iPhone').slice(0, 40), Date.now()).run();
    return json({ ok: true });
  }
  if (p === '/api/push/test' && m === 'POST') {
    const r = await pushAll(env, { title: 'CALL IN 5 MIN', body: '11:30 AM | Sarah Johnson | Senior Software Engineer | Senior Developer opportunity', tag: 'test', url: '/', kind: 'test' });
    return json(r);
  }
  if (p === '/api/calls' && m === 'GET') {
    const rows = (await env.DB.prepare('SELECT * FROM calls WHERE deleted=0 ORDER BY at').all()).results;
    return json({ calls: rows.map(rowToCall), now: Date.now() });
  }
  if (p === '/api/calls' && m === 'POST') {
    const b = await req.json().catch(() => ({}));
    const miss = need(b, ['name', 'job', 'topic', 'phone']); if (miss) return json({ error: 'Missing ' + miss }, 400);
    if (!Number.isFinite(b.at)) return json({ error: 'Missing date or time' }, 400);
    const id = String(b.id || crypto.randomUUID()), t = Date.now();
    await env.DB.prepare('INSERT OR IGNORE INTO calls(id,name,job,topic,phone,notes,at,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .bind(id, b.name.trim(), b.job.trim(), b.topic.trim(), b.phone.trim(), String(b.notes || '').trim(), b.at, 'scheduled', t, t).run();
    return json({ call: rowToCall(await loadFull(env, id)) });
  }
  const mm = p.match(/^\/api\/calls\/([^/]+)$/);
  if (mm) {
    const id = decodeURIComponent(mm[1]), row = await loadFull(env, id);
    if (!row) return json({ error: 'Not found' }, 404);
    if (m === 'DELETE') { await env.DB.prepare('UPDATE calls SET deleted=1, updated_at=? WHERE id=?').bind(Date.now(), id).run(); return json({ ok: true }); }
    if (m === 'PATCH') {
      const b = await req.json().catch(() => ({})), now = Date.now(), st = await getSettings(env);
      let c = { ...rowToCall(row), initial_sent_at: row.initial_sent_at, due_sent_at: row.due_sent_at, last_repeat_at: row.last_repeat_at, repeat_count: row.repeat_count };
      switch (b.action) {
        case 'acknowledge': c = L.acknowledge(c); break;
        case 'acknowledgeImminent': c = L.acknowledgeImminent(c); break;
        case 'snooze': c = L.snooze(c, now, Number(b.minutes) || st.snoozeMinutes); c.last_repeat_at = 0; break;
        case 'reschedule': if (!(b.at > now)) return json({ error: 'Pick a future time' }, 400);
          c = { ...L.reschedule(c, b.at), initial_sent_at: 0, due_sent_at: 0, last_repeat_at: 0, repeat_count: 0 }; break;
        case 'initiated': c = L.callInitiated(c, now); break;
        case 'complete': c = L.complete(c, now); break;
        case 'cancel': c.status = 'canceled'; break;
        case 'missed': c.status = 'missed'; break;
        case 'edit': for (const k of ['name', 'job', 'topic', 'phone', 'notes']) if (k in b) c[k] = String(b[k]).trim(); break;
        default: return json({ error: 'Unknown action' }, 400);
      }
      await saveCall(env, c);
      return json({ call: rowToCall(await loadFull(env, id)) });
    }
  }
  return json({ error: 'Not found' }, 404);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/')) {
      try { return await api(req, env, url); } catch (e) { console.log('api error', String(e && e.stack || e)); return json({ error: 'Server error' }, 500); }
    }
    return env.ASSETS.fetch(req);
  },
  async scheduled(_event, env, ctx) { ctx.waitUntil(runReminders(env)); },
};
