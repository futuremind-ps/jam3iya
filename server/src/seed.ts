import type { Db } from './db.js';
import { hashPassword } from './auth.js';
import { generateSchedule, lotteryDraw, drawHash, appendLedger, addDays, addMonthsClamped, type LedgerEntry } from './domain.js';

const today = (): string => new Date().toISOString().slice(0, 10);

export function seedDemo(db: Db): boolean {
  const existing = db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number };
  if (existing.n > 0) return false;
  const oid = Number(db.prepare('INSERT INTO users (name, email, password_hash, city, currency) VALUES (?,?,?,?,?)')
    .run('أم سامر (تجريبي)', 'demo@jam3iya.app', hashPassword('demo1234'), 'رام الله', 'ILS').lastInsertRowid);

  const ledger = (circleId: number, type: string, payload: unknown) => {
    const rows = db.prepare('SELECT seq, type, payload, prev_hash AS prevHash, hash FROM ledger WHERE circle_id=? ORDER BY seq').all(circleId) as unknown as LedgerEntry[];
    const e = appendLedger(rows, type, payload);
    db.prepare('INSERT INTO ledger (organizer_id, circle_id, seq, type, payload, prev_hash, hash) VALUES (?,?,?,?,?,?,?)')
      .run(oid, circleId, e.seq, e.type, e.payload, e.prevHash, e.hash);
  };
  const mkCircle = (name: string, code: string, contribution: number, freq: string, start: string, mode: string, status: string) =>
    Number(db.prepare(`INSERT INTO circles (organizer_id, name, code, contribution_minor, currency, frequency, start_date, mode, grace_days, fee_percent, status)
      VALUES (?,?,?,?,?,?,?,?,5,0,?)`).run(oid, name, code, contribution, 'ILS', freq, start, mode, status).lastInsertRowid);
  const mkMember = (circleId: number, name: string, phone: string, position: number) =>
    Number(db.prepare('INSERT INTO members (organizer_id, circle_id, name, phone, position) VALUES (?,?,?,?,?)')
      .run(oid, circleId, name, phone, position).lastInsertRowid);
  const mkRounds = (circleId: number, memberIds: number[], contribution: number, freq: 'monthly' | 'weekly', start: string) => {
    const sched = generateSchedule({ memberCount: memberIds.length, contributionMinor: contribution, frequency: freq, startDate: start });
    return sched.rounds.map((r, i) => Number(db.prepare(
      'INSERT INTO rounds (organizer_id, circle_id, idx, due_date, recipient_member_id, payout_minor, fee_minor) VALUES (?,?,?,?,?,?,?)',
    ).run(oid, circleId, r.index, r.dueDate, memberIds[i], r.payoutMinor, r.feeMinor).lastInsertRowid));
  };
  const pay = (circleId: number, roundId: number, memberId: number, amount: number, date: string, method = 'cash') =>
    db.prepare('INSERT INTO payments (organizer_id, circle_id, round_id, member_id, amount_minor, paid_date, method) VALUES (?,?,?,?,?,?,?)')
      .run(oid, circleId, roundId, memberId, amount, date, method);

  // Circle 1: mid-cycle monthly, 10 members, started 4 months ago, some late/missed
  const start1 = addDays(addMonthsClamped(today(), -4), 10);
  const c1 = mkCircle('جمعية الحارة الشهرية', 'JM-DEMO01', 50000, 'monthly', start1, 'fixed', 'active');
  const names1 = ['أبو أحمد خليل', 'أم يوسف ناصر', 'سامر حداد', 'ريم عودة', 'خالد منصور', 'هبة سالم', 'عمر فاروق', 'لينا حبيب', 'طارق عزيز', 'دينا رامي'];
  const m1 = names1.map((n, i) => mkMember(c1, n, `+9705991000${String(i + 1).padStart(2, '0')}`, i + 1));
  const r1 = mkRounds(c1, m1, 50000, 'monthly', start1);
  ledger(c1, 'circle.started', { name: 'جمعية الحارة الشهرية', members: 10, contribution: 50000, mode: 'fixed', order: names1, seed: null });
  // rounds 1-4 due; most paid, member 8 late in r3, member 9 missed r4, member 10 partial r4
  for (let round = 0; round < 4; round++) {
    const due = addMonthsClamped(start1, round);
    m1.forEach((mid, i) => {
      if (round === 3 && i === 8) return; // missed
      if (round === 3 && i === 9) { pay(c1, r1[round], mid, 20000, due); return; } // partial
      const late = round === 2 && i === 7;
      pay(c1, r1[round], mid, 50000, late ? addDays(due, 12) : addDays(due, -1), i % 3 === 0 ? 'transfer' : 'cash');
    });
    if (round < 3) {
      db.prepare("UPDATE rounds SET payout_status='paid', payout_date=?, payout_method='cash' WHERE id=?").run(addDays(due, 1), r1[round]);
      ledger(c1, 'payout.confirmed', { round: round + 1, recipient: names1[round], amount_minor: 500000, fee_minor: 0, payout_date: addDays(due, 1) });
    }
  }

  // Circle 2: lottery just drawn, starts this month
  const start2 = addDays(today(), 3);
  const c2 = mkCircle('جمعية الصديقات بالقرعة', 'JM-DEMO02', 30000, 'monthly', start2, 'lottery', 'active');
  const names2 = ['نور الدين', 'سحر وليد', 'آية كريم', 'منى جمال', 'رنا فادي', 'سلمى هاني', 'جنى رامي', 'هيا سامي'];
  const m2draft = names2.map((n, i) => mkMember(c2, n, `+9705992000${String(i + 1).padStart(2, '0')}`, i + 1));
  const seed = 'JM-DEMO02-قرعة-علنية';
  const order = lotteryDraw(m2draft, seed);
  order.forEach((mid, i) => db.prepare('UPDATE members SET position=? WHERE id=?').run(i + 1, mid));
  db.prepare('UPDATE circles SET draw_seed=?, draw_hash=? WHERE id=?').run(seed, drawHash(seed, order), c2);
  mkRounds(c2, order, 30000, 'monthly', start2);
  ledger(c2, 'circle.started', { name: 'جمعية الصديقات بالقرعة', members: 8, contribution: 30000, mode: 'lottery', order: order.map((id) => names2[m2draft.indexOf(id)]), seed });

  // Circle 3: completed weekly, 6 members... need ~22 total: 10+8+6=24 ok
  const start3 = addDays(today(), -7 * 8);
  const c3 = mkCircle('جمعية المكتب الأسبوعية', 'JM-DEMO03', 20000, 'weekly', start3, 'fixed', 'completed');
  const names3 = ['أبو أحمد خليل', 'باسل نعيم', 'كريم وائل', 'فادي سمير', 'زياد حاتم', 'رامي جورج'];
  const m3 = names3.map((n, i) => mkMember(c3, n, i === 0 ? '+970599100001' : `+9705993000${String(i + 1).padStart(2, '0')}`, i + 1));
  const r3 = mkRounds(c3, m3, 20000, 'weekly', start3);
  ledger(c3, 'circle.started', { name: 'جمعية المكتب الأسبوعية', members: 6, contribution: 20000, mode: 'fixed', order: names3, seed: null });
  r3.forEach((rid, round) => {
    const due = addDays(start3, round * 7);
    m3.forEach((mid) => pay(c3, rid, mid, 20000, due));
    db.prepare("UPDATE rounds SET payout_status='paid', payout_date=? WHERE id=?").run(addDays(due, 1), rid);
    ledger(c3, 'payout.confirmed', { round: round + 1, recipient: names3[round], amount_minor: 120000, fee_minor: 0, payout_date: addDays(due, 1) });
  });
  ledger(c3, 'circle.completed', { name: 'جمعية المكتب الأسبوعية' });

  db.prepare('INSERT INTO audit_log (organizer_id, actor, action, details) VALUES (?,?,?,?)')
    .run(oid, 'system', 'seed.demo', 'بيانات تجريبية خيالية');
  return true;
}
