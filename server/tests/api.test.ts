import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seedDemo } from '../src/seed.js';

let server: Server;
let base = '';
let token = '';
const call = async (method: string, path: string, body?: unknown, tok = token) => {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data: Record<string, never> = {};
  try { data = JSON.parse(text); } catch { /* csv */ }
  return { status: res.status, data, text };
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

before(async () => {
  const db = openDb(':memory:');
  seedDemo(db);
  server = createApp(db).listen(0);
  const addr = server.address() as { port: number };
  base = `http://127.0.0.1:${addr.port}`;
  const login = await call('POST', '/api/auth/login', { email: 'demo@jam3iya.app', password: 'demo1234' }, '');
  token = (login.data as Any).token;
});
after(() => server.close());

test('health + demo login', async () => {
  const h = await call('GET', '/api/health', undefined, '');
  assert.equal(h.status, 200);
  assert.ok(token);
  const bad = await call('POST', '/api/auth/login', { email: 'demo@jam3iya.app', password: 'wrong' }, '');
  assert.equal(bad.status, 401);
});
test('seed shape: 3 circles, arrears exist, dashboard', async () => {
  const d = await call('GET', '/api/dashboard');
  assert.equal(d.status, 200);
  assert.equal((d.data as Any).circles.length, 3);
  assert.ok((d.data as Any).arrears.length >= 1);
  assert.ok((d.data as Any).leaderboard.length >= 1);
  assert.equal((d.data as Any).active_circles, 2);
});
test('circle detail: members, rounds, ledger verifies', async () => {
  const list = await call('GET', '/api/circles');
  const c1 = (list.data as Any).circles.find((c: Any) => c.code === 'JM-DEMO01');
  const d = await call('GET', `/api/circles/${c1.id}`);
  assert.equal((d.data as Any).members.length, 10);
  assert.equal((d.data as Any).rounds.length, 10);
  assert.equal((d.data as Any).ledger_verify.ok, true);
  const missed = (d.data as Any).members.find((m: Any) => m.arrears_minor > 0);
  assert.ok(missed);
});
test('full lifecycle: create, members, start, pay partial, payout once', async () => {
  const c = await call('POST', '/api/circles', { name: 'جمعية اختبار', contribution_minor: 10000, frequency: 'monthly', start_date: new Date().toISOString().slice(0, 10), mode: 'fixed', grace_days: 5 });
  assert.equal(c.status, 201);
  const cid = (c.data as Any).circle.id;
  const mids: number[] = [];
  for (const [i, name] of ['عضو أول', 'عضو ثانٍ', 'عضو ثالث'].entries()) {
    const m = await call('POST', `/api/circles/${cid}/members`, { name, phone: `059900000${i}` });
    assert.equal(m.status, 201);
    mids.push((m.data as Any).member.id);
  }
  const dupPos = await call('POST', `/api/circles/${cid}/members`, { name: 'رابع', phone: '0599000009', position: 1 });
  assert.equal(dupPos.status, 409);
  const start = await call('POST', `/api/circles/${cid}/start`, {});
  assert.equal(start.status, 200);
  assert.equal((start.data as Any).order.length, 3);
  const again = await call('POST', `/api/circles/${cid}/start`, {});
  assert.equal(again.status, 409);
  const detail = await call('GET', `/api/circles/${cid}`);
  const round1 = (detail.data as Any).rounds[0];
  assert.equal(round1.payout_minor, 30000);
  const partial = await call('POST', `/api/rounds/${round1.id}/payments`, { member_id: mids[1], amount_minor: 4000 });
  assert.equal(partial.status, 201);
  const rd = await call('GET', `/api/rounds/${round1.id}`);
  const row = (rd.data as Any).checklist.find((x: Any) => x.member_id === mids[1]);
  assert.equal(row.status, 'partial');
  assert.equal(row.remaining_minor, 6000);
  const payout = await call('POST', `/api/rounds/${round1.id}/payout`, {});
  assert.equal(payout.status, 200);
  assert.ok((payout.data as Any).qr.startsWith('data:image'));
  const payout2 = await call('POST', `/api/rounds/${round1.id}/payout`, {});
  assert.equal(payout2.status, 409);
});
test('lottery circle: verify endpoint confirms draw', async () => {
  const list = await call('GET', '/api/circles');
  const c2 = (list.data as Any).circles.find((c: Any) => c.code === 'JM-DEMO02');
  const v = await call('POST', `/api/circles/${c2.id}/lottery/verify`, {});
  assert.equal(v.status, 200);
  assert.equal((v.data as Any).verified, true);
});
test('swap positions before payout; rejected after', async () => {
  const list = await call('GET', '/api/circles');
  const c1 = (list.data as Any).circles.find((c: Any) => c.code === 'JM-DEMO01');
  const d = await call('GET', `/api/circles/${c1.id}`);
  const members = (d.data as Any).members;
  const late1 = members.find((m: Any) => m.position === 9);
  const late2 = members.find((m: Any) => m.position === 10);
  const ok = await call('POST', `/api/circles/${c1.id}/swap`, { member_a: late1.id, member_b: late2.id });
  assert.equal(ok.status, 200);
  const first = members.find((m: Any) => m.position === 1);
  const bad = await call('POST', `/api/circles/${c1.id}/swap`, { member_a: first.id, member_b: late1.id });
  assert.equal(bad.status, 409);
});
test('member public view privacy: own data, initials only, generic error', async () => {
  const ok = await call('POST', '/api/public/circle/JM-DEMO01', { phone: '0599100001' }, '');
  assert.equal(ok.status, 200);
  assert.equal((ok.data as Any).me.position, 1);
  assert.equal((ok.data as Any).schedule.length, 10);
  for (const o of (ok.data as Any).others) assert.ok(o.initials.length <= 6);
  const wrongPhone = await call('POST', '/api/public/circle/JM-DEMO01', { phone: '0599999999' }, '');
  const wrongCode = await call('POST', '/api/public/circle/JM-NOPE99', { phone: '0599100001' }, '');
  assert.equal(wrongPhone.status, 404);
  assert.equal(wrongCode.status, 404);
  assert.equal((wrongPhone.data as Any).error, (wrongCode.data as Any).error);
});
test('ledger CSV BOM + summary CSV', async () => {
  const list = await call('GET', '/api/circles');
  const c1 = (list.data as Any).circles[0];
  const raw = await fetch(`${base}/api/circles/${c1.id}/ledger.csv`, { headers: { Authorization: `Bearer ${token}` } });
  const bytes = new Uint8Array(await raw.arrayBuffer());
  assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.ok(new TextDecoder().decode(bytes).includes('circle.started'));
  const sum = await call('GET', '/api/reports/summary.csv');
  assert.ok(sum.text.includes('circle,code'));
});
test('isolation: second organizer sees nothing; duplicate email; 401', async () => {
  const reg = await call('POST', '/api/auth/register', { name: 'منظّم آخر', email: 'other@jam3iya.app', password: 'secret1' }, '');
  assert.equal(reg.status, 201);
  const other = (reg.data as Any).token;
  const circles = await call('GET', '/api/circles', undefined, other);
  assert.equal((circles.data as Any).circles.length, 0);
  const list = await call('GET', '/api/circles');
  const c1 = (list.data as Any).circles[0];
  const stolen = await call('GET', `/api/circles/${c1.id}`, undefined, other);
  assert.equal(stolen.status, 404);
  const dup = await call('POST', '/api/auth/register', { name: 'x', email: 'demo@jam3iya.app', password: 'secret1' }, '');
  assert.equal(dup.status, 409);
  const noAuth = await call('GET', '/api/circles', undefined, '');
  assert.equal(noAuth.status, 401);
});
test('reminders + audit + notifications logged', async () => {
  const list = await call('GET', '/api/circles');
  const c1 = (list.data as Any).circles.find((c: Any) => c.code === 'JM-DEMO01');
  const r = await call('POST', `/api/circles/${c1.id}/remind`, {});
  assert.equal(r.status, 200);
  assert.ok((r.data as Any).reminders_logged >= 1);
  const audit = await call('GET', '/api/audit');
  assert.ok((audit.data as Any).audit.length >= 1);
  const notifs = await call('GET', '/api/notifications');
  assert.ok((notifs.data as Any).notifications.length >= 1);
});
test('members search arabic-aware with reliability', async () => {
  const d = await call('GET', `/api/members?q=${encodeURIComponent('احمد')}`);
  assert.ok((d.data as Any).members.length >= 1);
  assert.ok((d.data as Any).members[0].reliability.score >= 0);
});
test('completed circle status and health 100', async () => {
  const list = await call('GET', '/api/circles');
  const c3 = (list.data as Any).circles.find((c: Any) => c.code === 'JM-DEMO03');
  assert.equal(c3.status, 'completed');
  assert.equal(c3.health, 100);
  assert.equal(c3.paid_out_rounds, 6);
});
