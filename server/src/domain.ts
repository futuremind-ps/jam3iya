import { createHash } from 'node:crypto';

// ---------- Arabic normalization ----------
export function normalizeArabic(s: string): string {
  return (s || '')
    .replace(/[ً-ٰٟ]/g, '')
    .replace(/ـ/g, '')
    .replace(/[إأآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .trim().toLowerCase().replace(/\s+/g, ' ');
}
export function normalizePhone(raw: string): string {
  let p = (raw || '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[\s\-()]/g, '');
  if (p.startsWith('00')) p = '+' + p.slice(2);
  if (/^0(59|56)\d{7}$/.test(p)) p = '+970' + p.slice(1);
  else if (/^(59|56)\d{7}$/.test(p)) p = '+970' + p;
  return p;
}
export const slugify = (s: string): string =>
  normalizeArabic(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'circle';
export const initials = (name: string): string =>
  name.trim().split(/\s+/).slice(0, 2).map((w) => w[0] + '.').join(' ');

// ---------- Dates ----------
export function addMonthsClamped(iso: string, months: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const total = (m - 1) + months;
  const ny = y + Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  const nd = Math.min(d, last);
  return `${ny}-${String(nm).padStart(2, '0')}-${String(nd).padStart(2, '0')}`;
}
export function addDays(iso: string, days: number): string {
  const dt = new Date(iso + 'T00:00:00Z');
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}
export const daysBetween = (a: string, b: string): number =>
  Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);

// ---------- Rotation schedule ----------
export type Frequency = 'monthly' | 'weekly';
export interface ScheduleRound {
  index: number; // 1-based
  dueDate: string;
  recipientPosition: number; // position (1..N) receiving this round
  payoutMinor: number;
  feeMinor: number;
}
export interface Schedule {
  rounds: ScheduleRound[];
  totalPerMemberMinor: number;
  payoutMinor: number;
  feePerRoundMinor: number;
}
export function generateSchedule(opts: {
  memberCount: number;
  contributionMinor: number;
  frequency: Frequency;
  startDate: string;
  feePercent?: number; // organizer fee, disclosed, taken from payout
}): Schedule {
  const { memberCount: n, contributionMinor: c, frequency, startDate } = opts;
  if (n < 2) throw new Error('الجمعية تحتاج عضوين على الأقل');
  if (c <= 0) throw new Error('المساهمة يجب أن تكون أكبر من صفر');
  const feePercent = opts.feePercent ?? 0;
  if (feePercent < 0 || feePercent > 20) throw new Error('رسوم المنظّم بين 0 و20%');
  const gross = c * n;
  const feePerRoundMinor = Math.round((gross * feePercent) / 100);
  const payoutMinor = gross - feePerRoundMinor;
  const rounds: ScheduleRound[] = [];
  for (let i = 0; i < n; i++) {
    const dueDate = frequency === 'monthly' ? addMonthsClamped(startDate, i) : addDays(startDate, i * 7);
    rounds.push({ index: i + 1, dueDate, recipientPosition: i + 1, payoutMinor, feeMinor: feePerRoundMinor });
  }
  return { rounds, totalPerMemberMinor: c * n, payoutMinor, feePerRoundMinor };
}
/** Net cash position of a member after k rounds (paid k contributions, received if position<=k). */
export function netPosition(contributionMinor: number, payoutMinor: number, position: number, afterRounds: number): number {
  return (position <= afterRounds ? payoutMinor : 0) - contributionMinor * afterRounds;
}

// ---------- Lottery (seeded, auditable) ----------
export function hashSeed(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
export function mulberry32(a: number): () => number {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Deterministic shuffle of member ids using a public seed string. Same seed+ids => same order, forever. */
export function lotteryDraw(memberIds: number[], seed: string): number[] {
  const rand = mulberry32(hashSeed(seed));
  const arr = [...memberIds];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
export const drawHash = (seed: string, order: number[]): string =>
  createHash('sha256').update(`${seed}|${order.join(',')}`).digest('hex');

// ---------- Payment status / arrears / health ----------
export type PayStatus = 'paid' | 'partial' | 'late' | 'missed' | 'upcoming' | 'due';
export function paymentStatus(opts: {
  expectedMinor: number; paidMinor: number; dueDate: string; today: string; graceDays: number;
  lastPaidDate?: string | null;
}): { status: PayStatus; daysLate: number; remainingMinor: number } {
  const { expectedMinor, paidMinor, dueDate, today, graceDays } = opts;
  const remainingMinor = Math.max(0, expectedMinor - paidMinor);
  const deadline = addDays(dueDate, graceDays);
  if (remainingMinor === 0) {
    const lateBy = opts.lastPaidDate ? Math.max(0, daysBetween(deadline, opts.lastPaidDate)) : 0;
    return { status: lateBy > 0 ? 'late' : 'paid', daysLate: lateBy, remainingMinor: 0 };
  }
  if (today < dueDate) return { status: paidMinor > 0 ? 'partial' : 'upcoming', daysLate: 0, remainingMinor };
  if (today <= deadline) return { status: paidMinor > 0 ? 'partial' : 'due', daysLate: 0, remainingMinor };
  return { status: 'missed', daysLate: daysBetween(deadline, today), remainingMinor };
}
export interface MemberRound { expectedMinor: number; paidMinor: number; dueDate: string; lastPaidDate?: string | null }
export function arrears(rounds: MemberRound[], today: string, graceDays: number): number {
  return rounds.reduce((sum, r) => {
    const s = paymentStatus({ ...r, today, graceDays });
    return sum + (s.status === 'missed' || s.status === 'due' || (s.status === 'partial' && r.dueDate <= today) ? s.remainingMinor : 0);
  }, 0);
}
export function circleHealth(rounds: MemberRound[], today: string, graceDays: number): number {
  const due = rounds.filter((r) => r.dueDate <= today);
  if (!due.length) return 100;
  const expected = due.reduce((s, r) => s + r.expectedMinor, 0);
  const paid = due.reduce((s, r) => s + Math.min(r.paidMinor, r.expectedMinor), 0);
  void graceDays;
  return expected ? Math.round((paid / expected) * 1000) / 10 : 100;
}

// ---------- Reliability score ----------
export interface Reliability { score: number; band: 'excellent' | 'good' | 'fair' | 'risky'; bandAr: string; reasons: string[] }
export function reliabilityScore(opts: {
  dueRounds: number; onTime: number; late: number; missed: number; avgDaysLate: number; completedCircles: number;
}): Reliability {
  const { dueRounds, onTime, late, missed, avgDaysLate, completedCircles } = opts;
  const reasons: string[] = [];
  if (dueRounds === 0) return { score: 100, band: 'excellent', bandAr: 'جديد', reasons: ['لا جولات مستحقة بعد'] };
  let score = 100;
  const onTimeRate = onTime / dueRounds;
  score -= (1 - onTimeRate) * 50;
  reasons.push(`دفع بالموعد ${onTime} من ${dueRounds}`);
  score -= missed * 12;
  if (missed) reasons.push(`${missed} دفعة فائتة`);
  if (late) reasons.push(`${late} دفعة متأخرة (متوسط ${Math.round(avgDaysLate)} يوم)`);
  score -= Math.min(20, avgDaysLate * 1.5);
  score += Math.min(10, completedCircles * 5);
  if (completedCircles) reasons.push(`أكمل ${completedCircles} جمعية سابقًا`);
  score = Math.max(0, Math.min(100, Math.round(score)));
  const band = score >= 90 ? 'excellent' : score >= 75 ? 'good' : score >= 55 ? 'fair' : 'risky';
  const bandAr = { excellent: 'ممتاز', good: 'جيد', fair: 'متوسط', risky: 'مخاطر' }[band];
  return { score, band, bandAr, reasons };
}

// ---------- Swap validation ----------
export function validateSwap(a: { position: number; paidOut: boolean }, b: { position: number; paidOut: boolean }, currentRound: number): { ok: boolean; error?: string } {
  if (a.position === b.position) return { ok: false, error: 'نفس الدور' };
  if (a.paidOut || b.paidOut) return { ok: false, error: 'لا يمكن التبديل بعد استلام أحد الطرفين' };
  if (a.position < currentRound || b.position < currentRound) return { ok: false, error: 'الدور مرّ بالفعل' };
  return { ok: true };
}

// ---------- Ledger hash chain ----------
export interface LedgerEntry { seq: number; type: string; payload: string; prevHash: string; hash: string }
export const GENESIS = '0'.repeat(64);
export function ledgerHash(prevHash: string, seq: number, type: string, payload: string): string {
  return createHash('sha256').update(`${prevHash}|${seq}|${type}|${payload}`).digest('hex');
}
export function appendLedger(entries: LedgerEntry[], type: string, payloadObj: unknown): LedgerEntry {
  const prev = entries.length ? entries[entries.length - 1] : null;
  const seq = prev ? prev.seq + 1 : 1;
  const prevHash = prev ? prev.hash : GENESIS;
  const payload = JSON.stringify(payloadObj);
  return { seq, type, payload, prevHash, hash: ledgerHash(prevHash, seq, type, payload) };
}
export function verifyLedger(entries: LedgerEntry[]): { ok: boolean; brokenAt?: number } {
  let prevHash = GENESIS;
  for (const e of entries) {
    if (e.prevHash !== prevHash) return { ok: false, brokenAt: e.seq };
    if (e.hash !== ledgerHash(e.prevHash, e.seq, e.type, e.payload)) return { ok: false, brokenAt: e.seq };
    prevHash = e.hash;
  }
  return { ok: true };
}

// ---------- CSV ----------
export const csvEscape = (v: unknown): string => {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (headers: string[], rows: unknown[][]): string =>
  '﻿' + [headers, ...rows].map((r) => r.map(csvEscape).join(',')).join('\r\n');
