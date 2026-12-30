import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  generateSchedule, netPosition, lotteryDraw, drawHash, paymentStatus, arrears, circleHealth,
  reliabilityScore, validateSwap, appendLedger, verifyLedger, normalizeArabic, normalizePhone,
  addMonthsClamped, initials, toCsv, type LedgerEntry,
} from '../src/domain.js';

test('schedule monthly: N rounds, each position once, payout = C×N', () => {
  const s = generateSchedule({ memberCount: 10, contributionMinor: 50000, frequency: 'monthly', startDate: '2026-01-15' });
  assert.equal(s.rounds.length, 10);
  assert.equal(s.payoutMinor, 500000);
  assert.deepEqual(s.rounds.map((r) => r.recipientPosition), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(s.totalPerMemberMinor, 500000);
});
test('schedule month-end clamp Jan31 -> Feb28 -> Mar31', () => {
  assert.equal(addMonthsClamped('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonthsClamped('2026-01-31', 2), '2026-03-31');
  const s = generateSchedule({ memberCount: 3, contributionMinor: 100, frequency: 'monthly', startDate: '2026-01-31' });
  assert.deepEqual(s.rounds.map((r) => r.dueDate), ['2026-01-31', '2026-02-28', '2026-03-31']);
});
test('schedule weekly steps 7 days', () => {
  const s = generateSchedule({ memberCount: 4, contributionMinor: 20000, frequency: 'weekly', startDate: '2026-01-05' });
  assert.deepEqual(s.rounds.map((r) => r.dueDate), ['2026-01-05', '2026-01-12', '2026-01-19', '2026-01-26']);
});
test('organizer fee disclosed and deducted from payout', () => {
  const s = generateSchedule({ memberCount: 10, contributionMinor: 50000, frequency: 'monthly', startDate: '2026-01-01', feePercent: 2 });
  assert.equal(s.feePerRoundMinor, 10000);
  assert.equal(s.payoutMinor, 490000);
});
test('schedule rejects tiny circle / zero contribution / huge fee', () => {
  assert.throws(() => generateSchedule({ memberCount: 1, contributionMinor: 100, frequency: 'monthly', startDate: '2026-01-01' }));
  assert.throws(() => generateSchedule({ memberCount: 5, contributionMinor: 0, frequency: 'monthly', startDate: '2026-01-01' }));
  assert.throws(() => generateSchedule({ memberCount: 5, contributionMinor: 100, frequency: 'monthly', startDate: '2026-01-01', feePercent: 50 }));
});
test('net position: early recipient positive then settles to zero', () => {
  assert.equal(netPosition(50000, 500000, 1, 1), 450000);
  assert.equal(netPosition(50000, 500000, 1, 10), 0);
  assert.equal(netPosition(50000, 500000, 10, 5), -250000);
});
test('lottery deterministic for same seed', () => {
  const ids = [1, 2, 3, 4, 5, 6, 7, 8];
  assert.deepEqual(lotteryDraw(ids, 'seed-علني'), lotteryDraw(ids, 'seed-علني'));
});
test('lottery is a permutation', () => {
  const ids = [11, 22, 33, 44, 55];
  assert.deepEqual([...lotteryDraw(ids, 'x')].sort((a, b) => a - b), ids);
});
test('lottery different seeds usually differ; hash stable', () => {
  const ids = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  assert.notDeepEqual(lotteryDraw(ids, 'a'), lotteryDraw(ids, 'b'));
  assert.equal(drawHash('s', [1, 2]), drawHash('s', [1, 2]));
  assert.notEqual(drawHash('s', [1, 2]), drawHash('s', [2, 1]));
});
const base = { expectedMinor: 50000, dueDate: '2026-03-01', graceDays: 5 };
test('payment paid on time', () => {
  assert.equal(paymentStatus({ ...base, paidMinor: 50000, today: '2026-03-03', lastPaidDate: '2026-03-02' }).status, 'paid');
});
test('payment paid after grace = late with days', () => {
  const s = paymentStatus({ ...base, paidMinor: 50000, today: '2026-03-20', lastPaidDate: '2026-03-10' });
  assert.equal(s.status, 'late'); assert.equal(s.daysLate, 4);
});
test('payment partial within grace', () => {
  const s = paymentStatus({ ...base, paidMinor: 20000, today: '2026-03-03' });
  assert.equal(s.status, 'partial'); assert.equal(s.remainingMinor, 30000);
});
test('payment missed after grace', () => {
  const s = paymentStatus({ ...base, paidMinor: 0, today: '2026-03-20' });
  assert.equal(s.status, 'missed'); assert.equal(s.daysLate, 14);
});
test('payment upcoming before due, due within grace', () => {
  assert.equal(paymentStatus({ ...base, paidMinor: 0, today: '2026-02-20' }).status, 'upcoming');
  assert.equal(paymentStatus({ ...base, paidMinor: 0, today: '2026-03-04' }).status, 'due');
});
test('arrears sums only due/missed remainders', () => {
  const rounds = [
    { expectedMinor: 50000, paidMinor: 50000, dueDate: '2026-01-01' },
    { expectedMinor: 50000, paidMinor: 10000, dueDate: '2026-02-01' },
    { expectedMinor: 50000, paidMinor: 0, dueDate: '2026-12-01' },
  ];
  assert.equal(arrears(rounds, '2026-03-01', 5), 40000);
});
test('circle health percentage of due collected', () => {
  const rounds = [
    { expectedMinor: 100, paidMinor: 100, dueDate: '2026-01-01' },
    { expectedMinor: 100, paidMinor: 50, dueDate: '2026-01-01' },
    { expectedMinor: 100, paidMinor: 0, dueDate: '2027-01-01' },
  ];
  assert.equal(circleHealth(rounds, '2026-06-01', 5), 75);
  assert.equal(circleHealth([], '2026-06-01', 5), 100);
});
test('reliability perfect payer excellent', () => {
  const r = reliabilityScore({ dueRounds: 10, onTime: 10, late: 0, missed: 0, avgDaysLate: 0, completedCircles: 1 });
  assert.equal(r.score, 100); assert.equal(r.band, 'excellent');
});
test('reliability missed payments drop band', () => {
  const r = reliabilityScore({ dueRounds: 10, onTime: 5, late: 2, missed: 3, avgDaysLate: 9, completedCircles: 0 });
  assert.ok(r.score < 55); assert.equal(r.band, 'risky');
  assert.ok(r.reasons.length >= 2);
});
test('reliability new member neutral', () => {
  assert.equal(reliabilityScore({ dueRounds: 0, onTime: 0, late: 0, missed: 0, avgDaysLate: 0, completedCircles: 0 }).bandAr, 'جديد');
});
test('swap valid before payout', () => {
  assert.equal(validateSwap({ position: 5, paidOut: false }, { position: 8, paidOut: false }, 3).ok, true);
});
test('swap rejected after payout / past round / same', () => {
  assert.equal(validateSwap({ position: 2, paidOut: true }, { position: 8, paidOut: false }, 3).ok, false);
  assert.equal(validateSwap({ position: 2, paidOut: false }, { position: 8, paidOut: false }, 3).ok, false);
  assert.equal(validateSwap({ position: 5, paidOut: false }, { position: 5, paidOut: false }, 3).ok, false);
});
test('ledger chain verifies', () => {
  let entries: LedgerEntry[] = [];
  entries = [...entries, appendLedger(entries, 'circle.started', { name: 'x' })];
  entries = [...entries, appendLedger(entries, 'payment.recorded', { amount: 100 })];
  entries = [...entries, appendLedger(entries, 'payout.confirmed', { amount: 1000 })];
  assert.equal(verifyLedger(entries).ok, true);
  assert.equal(entries[1].prevHash, entries[0].hash);
});
test('ledger tamper detected', () => {
  let entries: LedgerEntry[] = [];
  entries = [...entries, appendLedger(entries, 'a', { v: 1 })];
  entries = [...entries, appendLedger(entries, 'b', { v: 2 })];
  const tampered = entries.map((e) => ({ ...e }));
  tampered[0].payload = JSON.stringify({ v: 999 });
  const v = verifyLedger(tampered);
  assert.equal(v.ok, false); assert.equal(v.brokenAt, 1);
});
test('arabic normalization + phone + initials', () => {
  assert.equal(normalizeArabic('فاطمة الزهراء'), 'فاطمه الزهراء');
  assert.equal(normalizeArabic('إبراهيم ١٢٣'), 'ابراهيم 123');
  assert.equal(normalizePhone('0599 123 456'), '+970599123456');
  assert.equal(normalizePhone('٠٠٩٧٠٥٩٩١٢٣٤٥٦'.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))), '+970599123456');
  assert.equal(initials('أبو أحمد خليل'), 'أ. أ.');
});
test('csv has BOM and escapes', () => {
  const csv = toCsv(['a', 'b'], [['x,y', 'ق"ول']]);
  assert.equal(csv.charCodeAt(0), 0xfeff);
  assert.ok(csv.includes('"x,y"'));
});

test('lottery order maps to unique payout positions', async () => {
  const { slugify } = await import('../src/domain.js');
  const ids = [5, 9, 12, 20, 33, 41];
  const order = lotteryDraw(ids, 'JM-DEMO02-قرعة-علنية');
  assert.equal(new Set(order).size, ids.length);
  assert.equal(slugify('جمعية الحارة!'), 'circle');
});
test('reliability improves with completed circles bonus', () => {
  const a = reliabilityScore({ dueRounds: 10, onTime: 8, late: 2, missed: 0, avgDaysLate: 4, completedCircles: 0 });
  const b = reliabilityScore({ dueRounds: 10, onTime: 8, late: 2, missed: 0, avgDaysLate: 4, completedCircles: 2 });
  assert.ok(b.score > a.score);
});
