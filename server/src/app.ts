import express from 'express';
import QRCode from 'qrcode';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Db } from './db.js';
import { hashPassword, verifyPassword, signToken, requireAuth, type AuthedRequest } from './auth.js';
import {
  normalizeArabic, normalizePhone, initials, generateSchedule, lotteryDraw, drawHash,
  paymentStatus, arrears, circleHealth, reliabilityScore, validateSwap,
  appendLedger, verifyLedger, toCsv, type LedgerEntry, type Frequency,
} from './domain.js';

const today = (): string => new Date().toISOString().slice(0, 10);
const num = (v: unknown, d = 0): number => (Number.isFinite(Number(v)) ? Number(v) : d);
const str = (v: unknown): string => String(v ?? '').trim();

export function createApp(db: Db) {
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  const auth = requireAuth(db);
  const audit = (oid: number, actor: string, action: string, details = '') =>
    db.prepare('INSERT INTO audit_log (organizer_id, actor, action, details) VALUES (?,?,?,?)').run(oid, actor, action, details);
  const notify = (oid: number, recipient: string, title: string, body = '') =>
    db.prepare('INSERT INTO notifications (organizer_id, recipient, title, body) VALUES (?,?,?,?)').run(oid, recipient, title, body);

  function ledgerAppend(oid: number, circleId: number, type: string, payload: unknown): LedgerEntry {
    const rows = db.prepare('SELECT seq, type, payload, prev_hash AS prevHash, hash FROM ledger WHERE circle_id=? ORDER BY seq').all(circleId) as unknown as LedgerEntry[];
    const entry = appendLedger(rows, type, payload);
    db.prepare('INSERT INTO ledger (organizer_id, circle_id, seq, type, payload, prev_hash, hash) VALUES (?,?,?,?,?,?,?)')
      .run(oid, circleId, entry.seq, entry.type, entry.payload, entry.prevHash, entry.hash);
    return entry;
  }
  const getCircle = (oid: number, id: number) =>
    db.prepare('SELECT * FROM circles WHERE id=? AND organizer_id=?').get(id, oid) as Record<string, unknown> | undefined;
  const membersOf = (circleId: number) =>
    db.prepare('SELECT * FROM members WHERE circle_id=? AND status=? ORDER BY COALESCE(position, 999), id').all(circleId, 'active') as Record<string, unknown>[];
  const roundsOf = (circleId: number) =>
    db.prepare(`SELECT r.*, m.name AS recipient_name FROM rounds r LEFT JOIN members m ON m.id=r.recipient_member_id
      WHERE r.circle_id=? ORDER BY r.idx`).all(circleId) as Record<string, unknown>[];

  function memberRoundStats(circle: Record<string, unknown>, memberId: number) {
    const rounds = roundsOf(Number(circle.id));
    return rounds.map((r) => {
      const pay = db.prepare('SELECT COALESCE(SUM(amount_minor),0) AS s, MAX(paid_date) AS last FROM payments WHERE round_id=? AND member_id=?')
        .get(Number(r.id), memberId) as { s: number; last: string | null };
      const st = paymentStatus({
        expectedMinor: Number(circle.contribution_minor), paidMinor: pay.s,
        dueDate: String(r.due_date), today: today(), graceDays: Number(circle.grace_days), lastPaidDate: pay.last,
      });
      return { round: r, paidMinor: pay.s, lastPaidDate: pay.last, ...st };
    });
  }
  function reliabilityFor(oid: number, phone: string, name: string) {
    // aggregate across organizer's circles by phone (or name) identity
    const ids = db.prepare('SELECT id, circle_id FROM members WHERE organizer_id=? AND (phone=? AND phone<>\'\' OR name=?)')
      .all(oid, phone, name) as { id: number; circle_id: number }[];
    let due = 0, onTime = 0, late = 0, missed = 0, lateDays = 0, lateCount = 0;
    for (const m of ids) {
      const circle = db.prepare('SELECT * FROM circles WHERE id=?').get(m.circle_id) as Record<string, unknown>;
      for (const s of memberRoundStats(circle, m.id)) {
        if (String(s.round.due_date) > today()) continue;
        due++;
        if (s.status === 'paid') onTime++;
        else if (s.status === 'late') { late++; lateDays += s.daysLate; lateCount++; }
        else if (s.status === 'missed' || s.status === 'due' || s.status === 'partial') missed++;
      }
    }
    const completed = (db.prepare(`SELECT COUNT(DISTINCT c.id) AS n FROM circles c JOIN members m ON m.circle_id=c.id
      WHERE c.organizer_id=? AND c.status='completed' AND (m.phone=? AND m.phone<>'' OR m.name=?)`).get(oid, phone, name) as { n: number }).n;
    return reliabilityScore({ dueRounds: due, onTime, late, missed, avgDaysLate: lateCount ? lateDays / lateCount : 0, completedCircles: completed });
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function circleSummary(circle: Record<string, unknown>): Record<string, any> {
    const members = membersOf(Number(circle.id));
    const rounds = roundsOf(Number(circle.id));
    const allStats = members.flatMap((m) => memberRoundStats(circle, Number(m.id)).map((s) => ({
      expectedMinor: Number(circle.contribution_minor), paidMinor: s.paidMinor, dueDate: String(s.round.due_date), lastPaidDate: s.lastPaidDate,
    })));
    const collected = (db.prepare('SELECT COALESCE(SUM(amount_minor),0) AS s FROM payments WHERE circle_id=?').get(Number(circle.id)) as { s: number }).s;
    const paidOut = rounds.filter((r) => r.payout_status === 'paid').length;
    return {
      ...circle, member_count: members.length, round_count: rounds.length,
      collected_minor: collected, paid_out_rounds: paidOut,
      health: circleHealth(allStats, today(), Number(circle.grace_days)),
      payout_minor: rounds[0] ? Number(rounds[0].payout_minor) : Number(circle.contribution_minor) * members.length,
    };
  }

  app.get('/api/health', (_req, res) => res.json({ ok: true, app: 'jam3iya', version: '0.1.0' }));

  // ---------- Auth ----------
  app.post('/api/auth/register', (req, res) => {
    const { name, email, password, city, currency } = req.body ?? {};
    if (!str(name) || !str(email).includes('@') || str(password).length < 6) {
      res.status(400).json({ error: 'الاسم والبريد وكلمة مرور 6 أحرف على الأقل مطلوبة' }); return;
    }
    if (db.prepare('SELECT id FROM users WHERE email=?').get(str(email).toLowerCase())) {
      res.status(409).json({ error: 'البريد مسجّل مسبقًا' }); return;
    }
    const info = db.prepare('INSERT INTO users (name, email, password_hash, city, currency) VALUES (?,?,?,?,?)')
      .run(str(name), str(email).toLowerCase(), hashPassword(str(password)), str(city), str(currency) || 'ILS');
    const id = Number(info.lastInsertRowid);
    audit(id, str(name), 'register');
    res.status(201).json({ token: signToken(id), user: { id, name: str(name), email: str(email).toLowerCase() } });
  });
  app.post('/api/auth/login', (req, res) => {
    const { email, password } = req.body ?? {};
    const user = db.prepare('SELECT * FROM users WHERE email=?').get(str(email).toLowerCase()) as Record<string, unknown> | undefined;
    if (!user || !verifyPassword(str(password), String(user.password_hash))) {
      res.status(401).json({ error: 'بيانات الدخول غير صحيحة' }); return;
    }
    res.json({ token: signToken(Number(user.id)), user: { id: user.id, name: user.name, email: user.email } });
  });
  app.get('/api/me', auth, (req: AuthedRequest, res) => {
    const user = db.prepare('SELECT id, name, email, city, currency FROM users WHERE id=?').get(req.organizerId!) as Record<string, unknown>;
    res.json({ user });
  });
  app.put('/api/settings', auth, (req: AuthedRequest, res) => {
    db.prepare('UPDATE users SET name=?, city=?, currency=? WHERE id=?')
      .run(str(req.body.name), str(req.body.city), str(req.body.currency) || 'ILS', req.organizerId!);
    audit(req.organizerId!, req.userName!, 'settings.update');
    res.json({ ok: true });
  });

  // ---------- Dashboard ----------
  app.get('/api/dashboard', auth, (req: AuthedRequest, res) => {
    const oid = req.organizerId!;
    const circles = (db.prepare('SELECT * FROM circles WHERE organizer_id=? ORDER BY id DESC').all(oid) as Record<string, unknown>[]).map(circleSummary);
    const month = today().slice(0, 7);
    const collectedMonth = (db.prepare("SELECT COALESCE(SUM(amount_minor),0) AS s FROM payments WHERE organizer_id=? AND substr(paid_date,1,7)=?")
      .get(oid, month) as { s: number }).s;
    const arrearsList: unknown[] = [];
    for (const c of circles.filter((x) => x.status === 'active')) {
      for (const m of membersOf(Number(c.id))) {
        const stats = memberRoundStats(c, Number(m.id)).map((s) => ({
          expectedMinor: Number(c.contribution_minor), paidMinor: s.paidMinor, dueDate: String(s.round.due_date), lastPaidDate: s.lastPaidDate,
        }));
        const a = arrears(stats, today(), Number(c.grace_days));
        if (a > 0) arrearsList.push({ member_id: m.id, member_name: m.name, phone: m.phone, circle_id: c.id, circle_name: c.name, arrears_minor: a, currency: c.currency });
      }
    }
    const upcoming = db.prepare(`SELECT r.*, c.name AS circle_name, c.currency, m.name AS recipient_name FROM rounds r
      JOIN circles c ON c.id=r.circle_id LEFT JOIN members m ON m.id=r.recipient_member_id
      WHERE r.organizer_id=? AND r.payout_status='pending' AND c.status='active' ORDER BY r.due_date LIMIT 6`).all(oid);
    const people = db.prepare(`SELECT name, phone, COUNT(*) AS circles FROM members WHERE organizer_id=? AND status='active'
      GROUP BY phone, name`).all(oid) as { name: string; phone: string; circles: number }[];
    const leaderboard = people.map((p) => ({ ...p, reliability: reliabilityFor(oid, p.phone, p.name) }))
      .sort((a, b) => b.reliability.score - a.reliability.score).slice(0, 8);
    res.json({
      circles, collected_month_minor: collectedMonth, arrears: arrearsList, upcoming_payouts: upcoming, leaderboard,
      active_circles: circles.filter((c) => c.status === 'active').length,
      total_members: people.length,
    });
  });

  // ---------- Circles ----------
  app.get('/api/circles', auth, (req: AuthedRequest, res) => {
    const rows = db.prepare('SELECT * FROM circles WHERE organizer_id=? ORDER BY id DESC').all(req.organizerId!) as Record<string, unknown>[];
    res.json({ circles: rows.map(circleSummary) });
  });
  app.post('/api/circles', auth, (req: AuthedRequest, res) => {
    const b = req.body ?? {};
    if (!str(b.name) || num(b.contribution_minor) <= 0 || !str(b.start_date)) {
      res.status(400).json({ error: 'الاسم والمساهمة وتاريخ البدء مطلوبة' }); return;
    }
    const mode = ['fixed', 'lottery', 'need'].includes(b.mode) ? b.mode : 'fixed';
    const code = 'JM-' + Math.random().toString(36).slice(2, 8).toUpperCase();
    const info = db.prepare(`INSERT INTO circles (organizer_id, name, code, contribution_minor, currency, frequency, start_date, mode, grace_days, fee_percent)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).run(req.organizerId!, str(b.name), code, Math.round(num(b.contribution_minor)),
      str(b.currency) || 'ILS', b.frequency === 'weekly' ? 'weekly' : 'monthly', str(b.start_date), mode,
      Math.max(0, Math.round(num(b.grace_days, 5))), Math.min(20, Math.max(0, num(b.fee_percent))));
    audit(req.organizerId!, req.userName!, 'circle.create', str(b.name));
    res.status(201).json({ circle: circleSummary(getCircle(req.organizerId!, Number(info.lastInsertRowid))!) });
  });
  app.get('/api/circles/:id', auth, (req: AuthedRequest, res) => {
    const circle = getCircle(req.organizerId!, num(req.params.id));
    if (!circle) { res.status(404).json({ error: 'الجمعية غير موجودة' }); return; }
    const members = membersOf(Number(circle.id)).map((m) => {
      const stats = memberRoundStats(circle, Number(m.id));
      const paidTotal = stats.reduce((s, x) => s + x.paidMinor, 0);
      const received = roundsOf(Number(circle.id)).some((r) => Number(r.recipient_member_id) === Number(m.id) && r.payout_status === 'paid');
      return {
        ...m, paid_total_minor: paidTotal, received_payout: received,
        arrears_minor: arrears(stats.map((s) => ({ expectedMinor: Number(circle.contribution_minor), paidMinor: s.paidMinor, dueDate: String(s.round.due_date), lastPaidDate: s.lastPaidDate })), today(), Number(circle.grace_days)),
        reliability: reliabilityFor(req.organizerId!, String(m.phone), String(m.name)),
      };
    });
    const rounds = roundsOf(Number(circle.id)).map((r) => {
      const pay = db.prepare('SELECT COALESCE(SUM(amount_minor),0) AS s, COUNT(DISTINCT member_id) AS n FROM payments WHERE round_id=?').get(Number(r.id)) as { s: number; n: number };
      return { ...r, collected_minor: pay.s, paid_members: pay.n };
    });
    const ledger = db.prepare('SELECT seq, type, payload, prev_hash AS prevHash, hash, created_at FROM ledger WHERE circle_id=? ORDER BY seq').all(Number(circle.id)) as unknown as LedgerEntry[];
    res.json({ circle: circleSummary(circle), members, rounds, ledger, ledger_verify: verifyLedger(ledger) });
  });
  app.put('/api/circles/:id', auth, (req: AuthedRequest, res) => {
    const circle = getCircle(req.organizerId!, num(req.params.id));
    if (!circle) { res.status(404).json({ error: 'غير موجودة' }); return; }
    if (circle.status !== 'draft') { res.status(409).json({ error: 'لا يمكن تعديل جمعية بدأت' }); return; }
    const b = req.body ?? {};
    db.prepare('UPDATE circles SET name=?, contribution_minor=?, frequency=?, start_date=?, mode=?, grace_days=?, fee_percent=? WHERE id=?')
      .run(str(b.name) || String(circle.name), Math.round(num(b.contribution_minor, Number(circle.contribution_minor))),
        b.frequency === 'weekly' ? 'weekly' : 'monthly', str(b.start_date) || String(circle.start_date),
        ['fixed', 'lottery', 'need'].includes(b.mode) ? b.mode  : String(circle.mode),
        Math.max(0, Math.round(num(b.grace_days, Number(circle.grace_days)))),
        Math.min(20, Math.max(0, num(b.fee_percent, Number(circle.fee_percent)))), Number(circle.id));
    res.json({ circle: circleSummary(getCircle(req.organizerId!, Number(circle.id))!) });
  });
  app.delete('/api/circles/:id', auth, (req: AuthedRequest, res) => {
    const circle = getCircle(req.organizerId!, num(req.params.id));
    if (!circle) { res.status(404).json({ error: 'غير موجودة' }); return; }
    if (circle.status === 'active') { res.status(409).json({ error: 'لا يمكن حذف جمعية جارية' }); return; }
    db.exec('BEGIN');
    try {
      for (const t of ['payments', 'ledger', 'swaps', 'rounds', 'members']) db.prepare(`DELETE FROM ${t} WHERE circle_id=?`).run(Number(circle.id));
      db.prepare('DELETE FROM circles WHERE id=?').run(Number(circle.id));
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    audit(req.organizerId!, req.userName!, 'circle.delete', String(circle.name));
    res.json({ ok: true });
  });

  // ---------- Members ----------
  app.post('/api/circles/:id/members', auth, (req: AuthedRequest, res) => {
    const circle = getCircle(req.organizerId!, num(req.params.id));
    if (!circle) { res.status(404).json({ error: 'غير موجودة' }); return; }
    if (circle.status !== 'draft') { res.status(409).json({ error: 'الجمعية بدأت — لا أعضاء جدد' }); return; }
    if (!str(req.body.name)) { res.status(400).json({ error: 'اسم العضو مطلوب' }); return; }
    const count = membersOf(Number(circle.id)).length;
    const position = req.body.position ? Math.round(num(req.body.position)) : count + 1;
    if (membersOf(Number(circle.id)).some((m) => Number(m.position) === position)) {
      res.status(409).json({ error: 'هذا الدور مأخوذ' }); return;
    }
    const info = db.prepare('INSERT INTO members (organizer_id, circle_id, name, phone, position, need_note) VALUES (?,?,?,?,?,?)')
      .run(req.organizerId!, Number(circle.id), str(req.body.name), normalizePhone(str(req.body.phone)), position, str(req.body.need_note));
    res.status(201).json({ member: db.prepare('SELECT * FROM members WHERE id=?').get(Number(info.lastInsertRowid)) });
  });
  app.put('/api/members/:id', auth, (req: AuthedRequest, res) => {
    const m = db.prepare('SELECT * FROM members WHERE id=? AND organizer_id=?').get(num(req.params.id), req.organizerId!) as Record<string, unknown> | undefined;
    if (!m) { res.status(404).json({ error: 'العضو غير موجود' }); return; }
    db.prepare('UPDATE members SET name=?, phone=?, need_note=? WHERE id=?')
      .run(str(req.body.name) || String(m.name), normalizePhone(str(req.body.phone ?? m.phone)), str(req.body.need_note ?? m.need_note), Number(m.id));
    res.json({ member: db.prepare('SELECT * FROM members WHERE id=?').get(Number(m.id)) });
  });
  app.delete('/api/members/:id', auth, (req: AuthedRequest, res) => {
    const m = db.prepare('SELECT * FROM members WHERE id=? AND organizer_id=?').get(num(req.params.id), req.organizerId!) as Record<string, unknown> | undefined;
    if (!m) { res.status(404).json({ error: 'غير موجود' }); return; }
    const circle = getCircle(req.organizerId!, Number(m.circle_id))!;
    if (circle.status !== 'draft') { res.status(409).json({ error: 'لا يمكن إزالة عضو بعد البدء' }); return; }
    db.prepare("UPDATE members SET status='removed', position=NULL WHERE id=?").run(Number(m.id));
    res.json({ ok: true });
  });
  app.get('/api/members', auth, (req: AuthedRequest, res) => {
    const q = normalizeArabic(str(req.query.q));
    const rows = db.prepare(`SELECT m.*, c.name AS circle_name, c.status AS circle_status FROM members m
      JOIN circles c ON c.id=m.circle_id WHERE m.organizer_id=? AND m.status='active' ORDER BY m.name`).all(req.organizerId!) as Record<string, unknown>[];
    const filtered = q ? rows.filter((r) => normalizeArabic(String(r.name)).includes(q) || String(r.phone).includes(q)) : rows;
    res.json({ members: filtered.map((m) => ({ ...m, reliability: reliabilityFor(req.organizerId!, String(m.phone), String(m.name)) })) });
  });

  // ---------- Start / lottery / swap ----------
  app.post('/api/circles/:id/start', auth, (req: AuthedRequest, res) => {
    const circle = getCircle(req.organizerId!, num(req.params.id));
    if (!circle) { res.status(404).json({ error: 'غير موجودة' }); return; }
    if (circle.status !== 'draft') { res.status(409).json({ error: 'الجمعية بدأت مسبقًا' }); return; }
    const members = membersOf(Number(circle.id));
    if (members.length < 2) { res.status(400).json({ error: 'يلزم عضوان على الأقل' }); return; }
    let ordered = [...members];
    let seed: string | null = null;
    if (circle.mode === 'lottery') {
      seed = str(req.body?.seed) || `${circle.code}-${today()}`;
      const order = lotteryDraw(members.map((m) => Number(m.id)), seed);
      ordered = order.map((id) => members.find((m) => Number(m.id) === id)!);
      db.prepare('UPDATE circles SET draw_seed=?, draw_hash=? WHERE id=?').run(seed, drawHash(seed, order), Number(circle.id));
    } else if (circle.mode === 'need') {
      ordered = [...members].sort((a, b) => (String(b.need_note).length - String(a.need_note).length) || Number(a.position ?? 99) - Number(b.position ?? 99));
    } else {
      ordered = [...members].sort((a, b) => Number(a.position ?? 99) - Number(b.position ?? 99));
    }
    const schedule = generateSchedule({
      memberCount: members.length, contributionMinor: Number(circle.contribution_minor),
      frequency: circle.frequency as Frequency, startDate: String(circle.start_date), feePercent: Number(circle.fee_percent),
    });
    db.exec('BEGIN');
    try {
      ordered.forEach((m, i) => db.prepare('UPDATE members SET position=? WHERE id=?').run(i + 1, Number(m.id)));
      schedule.rounds.forEach((r, i) => {
        db.prepare('INSERT INTO rounds (organizer_id, circle_id, idx, due_date, recipient_member_id, payout_minor, fee_minor) VALUES (?,?,?,?,?,?,?)')
          .run(req.organizerId!, Number(circle.id), r.index, r.dueDate, Number(ordered[i].id), r.payoutMinor, r.feeMinor);
      });
      db.prepare("UPDATE circles SET status='active' WHERE id=?").run(Number(circle.id));
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    ledgerAppend(req.organizerId!, Number(circle.id), 'circle.started', {
      name: circle.name, members: members.length, contribution: circle.contribution_minor,
      mode : String(circle.mode), order: ordered.map((m) => m.name), seed,
    });
    for (const m of members) notify(req.organizerId!, String(m.phone), `بدأت جمعية ${circle.name}`, `دورك رقم ${ordered.findIndex((x) => x.id === m.id) + 1}`);
    audit(req.organizerId!, req.userName!, 'circle.start', String(circle.name));
    res.json({ ok: true, order: ordered.map((m, i) => ({ position: i + 1, member_id: m.id, name: m.name })), seed });
  });
  app.post('/api/circles/:id/lottery/verify', auth, (req: AuthedRequest, res) => {
    const circle = getCircle(req.organizerId!, num(req.params.id));
    if (!circle) { res.status(404).json({ error: 'غير موجودة' }); return; }
    if (!circle.draw_seed) { res.status(400).json({ error: 'لا توجد قرعة مسجلة' }); return; }
    const members = membersOf(Number(circle.id));
    const byPosition = [...members].sort((a, b) => Number(a.position) - Number(b.position)).map((m) => Number(m.id));
    const recomputed = lotteryDraw(members.map((m) => Number(m.id)).sort((a, b) => a - b), String(circle.draw_seed));
    // original draw used member order at start (by position then id in draft = insertion order approx); verify via stored hash of current order
    const hashMatches = drawHash(String(circle.draw_seed), byPosition) === circle.draw_hash;
    res.json({ seed: circle.draw_seed, stored_hash: circle.draw_hash, current_order: byPosition, recomputed, verified: hashMatches });
  });
  app.post('/api/circles/:id/swap', auth, (req: AuthedRequest, res) => {
    const circle = getCircle(req.organizerId!, num(req.params.id));
    if (!circle) { res.status(404).json({ error: 'غير موجودة' }); return; }
    const a = db.prepare('SELECT * FROM members WHERE id=? AND circle_id=?').get(num(req.body.member_a), Number(circle.id)) as Record<string, unknown> | undefined;
    const b = db.prepare('SELECT * FROM members WHERE id=? AND circle_id=?').get(num(req.body.member_b), Number(circle.id)) as Record<string, unknown> | undefined;
    if (!a || !b) { res.status(404).json({ error: 'عضو غير موجود' }); return; }
    const rounds = roundsOf(Number(circle.id));
    const paidOut = (mid: number) => rounds.some((r) => Number(r.recipient_member_id) === mid && r.payout_status === 'paid');
    const currentRound = rounds.find((r) => r.payout_status === 'pending')?.idx ?? rounds.length + 1;
    const v = validateSwap(
      { position: Number(a.position), paidOut: paidOut(Number(a.id)) },
      { position: Number(b.position), paidOut: paidOut(Number(b.id)) },
      Number(currentRound),
    );
    if (!v.ok) { res.status(409).json({ error: v.error }); return; }
    db.exec('BEGIN');
    try {
      db.prepare('UPDATE members SET position=? WHERE id=?').run(Number(b.position), Number(a.id));
      db.prepare('UPDATE members SET position=? WHERE id=?').run(Number(a.position), Number(b.id));
      db.prepare('UPDATE rounds SET recipient_member_id=? WHERE circle_id=? AND idx=?').run(Number(b.id), Number(circle.id), Number(a.position));
      db.prepare('UPDATE rounds SET recipient_member_id=? WHERE circle_id=? AND idx=?').run(Number(a.id), Number(circle.id), Number(b.position));
      db.prepare('INSERT INTO swaps (organizer_id, circle_id, member_a, member_b) VALUES (?,?,?,?)').run(req.organizerId!, Number(circle.id), Number(a.id), Number(b.id));
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    ledgerAppend(req.organizerId!, Number(circle.id), 'positions.swapped', { a: a.name, b: b.name, aPos: a.position, bPos: b.position });
    audit(req.organizerId!, req.userName!, 'circle.swap', `${a.name} ↔ ${b.name}`);
    res.json({ ok: true });
  });

  // ---------- Rounds / payments / payout ----------
  app.get('/api/rounds/:id', auth, (req: AuthedRequest, res) => {
    const round = db.prepare('SELECT * FROM rounds WHERE id=? AND organizer_id=?').get(num(req.params.id), req.organizerId!) as Record<string, unknown> | undefined;
    if (!round) { res.status(404).json({ error: 'الجولة غير موجودة' }); return; }
    const circle = getCircle(req.organizerId!, Number(round.circle_id))!;
    const checklist = membersOf(Number(circle.id)).map((m) => {
      const pay = db.prepare('SELECT COALESCE(SUM(amount_minor),0) AS s, MAX(paid_date) AS last FROM payments WHERE round_id=? AND member_id=?')
        .get(Number(round.id), Number(m.id)) as { s: number; last: string | null };
      const st = paymentStatus({ expectedMinor: Number(circle.contribution_minor), paidMinor: pay.s, dueDate: String(round.due_date), today: today(), graceDays: Number(circle.grace_days), lastPaidDate: pay.last });
      return { member_id: m.id, name: m.name, phone: m.phone, position: m.position, paid_minor: pay.s, expected_minor: circle.contribution_minor, status: st.status, days_late: st.daysLate, remaining_minor: st.remainingMinor };
    });
    const payments = db.prepare(`SELECT p.*, m.name AS member_name FROM payments p JOIN members m ON m.id=p.member_id
      WHERE p.round_id=? ORDER BY p.id DESC`).all(Number(round.id));
    res.json({ round, circle: circleSummary(circle), checklist, payments });
  });
  app.post('/api/rounds/:id/payments', auth, (req: AuthedRequest, res) => {
    const round = db.prepare('SELECT * FROM rounds WHERE id=? AND organizer_id=?').get(num(req.params.id), req.organizerId!) as Record<string, unknown> | undefined;
    if (!round) { res.status(404).json({ error: 'الجولة غير موجودة' }); return; }
    const member = db.prepare('SELECT * FROM members WHERE id=? AND circle_id=?').get(num(req.body.member_id), Number(round.circle_id)) as Record<string, unknown> | undefined;
    if (!member) { res.status(404).json({ error: 'العضو غير موجود' }); return; }
    const amount = Math.round(num(req.body.amount_minor));
    if (amount <= 0) { res.status(400).json({ error: 'المبلغ يجب أن يكون أكبر من صفر' }); return; }
    const paidDate = str(req.body.paid_date) || today();
    const info = db.prepare('INSERT INTO payments (organizer_id, circle_id, round_id, member_id, amount_minor, paid_date, method, note) VALUES (?,?,?,?,?,?,?,?)')
      .run(req.organizerId!, Number(round.circle_id), Number(round.id), Number(member.id), amount, paidDate,
        req.body.method === 'transfer' ? 'transfer' : 'cash', str(req.body.note));
    ledgerAppend(req.organizerId!, Number(round.circle_id), 'payment.recorded', {
      round: round.idx, member: member.name, amount_minor: amount, paid_date: paidDate, method: req.body.method === 'transfer' ? 'transfer' : 'cash',
    });
    audit(req.organizerId!, req.userName!, 'payment.record', `${member.name} جولة ${round.idx}`);
    res.status(201).json({ payment: db.prepare('SELECT * FROM payments WHERE id=?').get(Number(info.lastInsertRowid)) });
  });
  app.delete('/api/payments/:id', auth, (req: AuthedRequest, res) => {
    const p = db.prepare('SELECT * FROM payments WHERE id=? AND organizer_id=?').get(num(req.params.id), req.organizerId!) as Record<string, unknown> | undefined;
    if (!p) { res.status(404).json({ error: 'غير موجودة' }); return; }
    db.prepare('DELETE FROM payments WHERE id=?').run(Number(p.id));
    ledgerAppend(req.organizerId!, Number(p.circle_id), 'payment.voided', { payment_id: p.id, amount_minor: p.amount_minor });
    res.json({ ok: true });
  });
  app.post('/api/rounds/:id/payout', auth, async (req: AuthedRequest, res) => {
    const round = db.prepare('SELECT * FROM rounds WHERE id=? AND organizer_id=?').get(num(req.params.id), req.organizerId!) as Record<string, unknown> | undefined;
    if (!round) { res.status(404).json({ error: 'الجولة غير موجودة' }); return; }
    if (round.payout_status === 'paid') { res.status(409).json({ error: 'تم التسليم مسبقًا — لا تسليم مرتين' }); return; }
    const circle = getCircle(req.organizerId!, Number(round.circle_id))!;
    const recipient = db.prepare('SELECT * FROM members WHERE id=?').get(Number(round.recipient_member_id)) as Record<string, unknown>;
    const payoutDate = str(req.body.payout_date) || today();
    db.prepare("UPDATE rounds SET payout_status='paid', payout_date=?, payout_method=? WHERE id=?")
      .run(payoutDate, req.body.method === 'transfer' ? 'transfer' : 'cash', Number(round.id));
    ledgerAppend(req.organizerId!, Number(circle.id), 'payout.confirmed', {
      round: round.idx, recipient: recipient.name, amount_minor: round.payout_minor, fee_minor: round.fee_minor, payout_date: payoutDate,
    });
    notify(req.organizerId!, String(recipient.phone), `استلمت جمعية ${circle.name}`, `المبلغ ${(Number(round.payout_minor) / 100).toLocaleString()} ${circle.currency}`);
    const remaining = (db.prepare("SELECT COUNT(*) AS n FROM rounds WHERE circle_id=? AND payout_status='pending'").get(Number(circle.id)) as { n: number }).n;
    if (remaining === 0) {
      db.prepare("UPDATE circles SET status='completed' WHERE id=?").run(Number(circle.id));
      ledgerAppend(req.organizerId!, Number(circle.id), 'circle.completed', { name: circle.name });
    }
    audit(req.organizerId!, req.userName!, 'payout.confirm', `${recipient.name} جولة ${round.idx}`);
    const qr = await QRCode.toDataURL(`JAM3IYA|${circle.code}|round:${round.idx}|${recipient.name}|${round.payout_minor}|${payoutDate}`).catch(() => '');
    res.json({ ok: true, recipient: recipient.name, amount_minor: round.payout_minor, currency: circle.currency, qr, circle_completed: remaining === 0 });
  });
  app.post('/api/circles/:id/remind', auth, (req: AuthedRequest, res) => {
    const circle = getCircle(req.organizerId!, num(req.params.id));
    if (!circle) { res.status(404).json({ error: 'غير موجودة' }); return; }
    let sent = 0;
    for (const m of membersOf(Number(circle.id))) {
      const stats = memberRoundStats(circle, Number(m.id));
      const a = arrears(stats.map((s) => ({ expectedMinor: Number(circle.contribution_minor), paidMinor: s.paidMinor, dueDate: String(s.round.due_date), lastPaidDate: s.lastPaidDate })), today(), Number(circle.grace_days));
      if (a > 0) { notify(req.organizerId!, String(m.phone), `تذكير جمعية ${circle.name}`, `عليك متأخرات ${(a / 100).toLocaleString()} ${circle.currency}`); sent++; }
    }
    res.json({ ok: true, reminders_logged: sent });
  });

  // ---------- Reports ----------
  app.get('/api/circles/:id/ledger.csv', auth, (req: AuthedRequest, res) => {
    const circle = getCircle(req.organizerId!, num(req.params.id));
    if (!circle) { res.status(404).json({ error: 'غير موجودة' }); return; }
    const rows = db.prepare('SELECT seq, type, payload, hash, created_at FROM ledger WHERE circle_id=? ORDER BY seq').all(Number(circle.id)) as Record<string, unknown>[];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.send(toCsv(['seq', 'type', 'payload', 'hash', 'created_at'], rows.map((r) => [r.seq, r.type, r.payload, r.hash, r.created_at])));
  });
  app.get('/api/reports/summary.csv', auth, (req: AuthedRequest, res) => {
    const circles = (db.prepare('SELECT * FROM circles WHERE organizer_id=?').all(req.organizerId!) as Record<string, unknown>[]).map(circleSummary);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.send(toCsv(['circle', 'code', 'status', 'members', 'contribution_minor', 'collected_minor', 'health'],
      circles.map((c) => [c.name, c.code, c.status, c.member_count, c.contribution_minor, c.collected_minor, c.health])));
  });
  app.get('/api/notifications', auth, (req: AuthedRequest, res) => {
    res.json({ notifications: db.prepare('SELECT * FROM notifications WHERE organizer_id=? ORDER BY id DESC LIMIT 100').all(req.organizerId!) });
  });
  app.get('/api/audit', auth, (req: AuthedRequest, res) => {
    res.json({ audit: db.prepare('SELECT * FROM audit_log WHERE organizer_id=? ORDER BY id DESC LIMIT 100').all(req.organizerId!) });
  });

  // ---------- Public member view ----------
  const hits = new Map<string, { n: number; reset: number }>();
  app.post('/api/public/circle/:code', (req, res) => {
    const ip = req.ip || 'unknown';
    const now = Date.now();
    const h = hits.get(ip);
    if (h && h.reset > now && h.n >= 30) { res.status(429).json({ error: 'محاولات كثيرة — انتظر دقيقة' }); return; }
    hits.set(ip, { n: h && h.reset > now ? h.n + 1 : 1, reset: h && h.reset > now ? h.reset : now + 60000 });
    const circle = db.prepare('SELECT * FROM circles WHERE code=?').get(str(req.params.code).toUpperCase()) as Record<string, unknown> | undefined;
    const phone = normalizePhone(str(req.body?.phone));
    const member = circle
      ? db.prepare("SELECT * FROM members WHERE circle_id=? AND phone=? AND status='active'").get(Number(circle.id), phone) as Record<string, unknown> | undefined
      : undefined;
    if (!circle || !member || !phone) { res.status(404).json({ error: 'لم نجد بيانات مطابقة — تأكد من الرمز ورقم التلفون' }); return; }
    const rounds = roundsOf(Number(circle.id));
    const myStats = memberRoundStats(circle, Number(member.id));
    const others = membersOf(Number(circle.id)).map((m) => ({
      initials: initials(String(m.name)), position: m.position,
      received: rounds.some((r) => Number(r.recipient_member_id) === Number(m.id) && r.payout_status === 'paid'),
      is_me: Number(m.id) === Number(member.id),
    }));
    res.json({
      circle: { name: circle.name, status: circle.status, currency: circle.currency, contribution_minor: circle.contribution_minor, frequency: circle.frequency },
      me: { name: member.name, position: member.position },
      schedule: myStats.map((s) => ({
        idx: s.round.idx, due_date: s.round.due_date, paid_minor: s.paidMinor, status: s.status,
        remaining_minor: s.remainingMinor, is_my_payout: Number(s.round.recipient_member_id) === Number(member.id),
        payout_status: s.round.payout_status, payout_minor: s.round.payout_minor,
      })),
      progress: { total_rounds: rounds.length, paid_out: rounds.filter((r) => r.payout_status === 'paid').length },
      others,
    });
  });

  const dist = join(process.cwd(), 'dist-client');
  if (existsSync(dist)) {
    app.use(express.static(dist));
    app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(join(dist, 'index.html')));
  }
  return app;
}
