# Jam3iya · جمعية

**The Arabic-first rotating savings circle manager. The jam'iya, without the notebook.**

[![CI](https://github.com/futuremind-ps/jam3iya/actions/workflows/ci.yml/badge.svg)](https://github.com/futuremind-ps/jam3iya/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-blue)
![License: MIT](https://img.shields.io/badge/License-MIT-green)
![RTL](https://img.shields.io/badge/UI-Arabic--first%20RTL-emerald)

Millions across the Arab world run rotating savings circles — جمعية / دورة — on paper notebooks and WhatsApp threads. Disputes follow: who paid, who is next, who is late. Jam3iya digitizes the trust: circles with clear payout rotation, a public verifiable lottery, payment tracking with grace days and arrears, explainable reliability scores, and a hash-chained ledger every member can audit.

> ⚖️ **Important disclaimer:** Jam3iya is a **record-keeping and organization tool only**. It does **not** hold, move, or custody money, and it is not a financial service. Money stays between the organizer and members exactly as they already arrange it; the system only records what was agreed. There are no interest (riba) features and no bidding/auction modes — by design.

## How a jam'iya works here

1. The organizer creates a circle: contribution per round, monthly or weekly, start date, grace days, and an optional disclosed organizer fee %.
2. Members join with name + phone. Payout order is chosen by **fixed order**, a **public lottery**, or **need priority**.
3. Starting the circle generates one round per member. Each round, everyone contributes; one member receives the pot (`contribution × members`, minus any disclosed fee).
4. The organizer records payments (cash/transfer, partial allowed) and confirms each payout — once only, with a printable QR receipt.
5. Members open their own page with the circle code + their phone: schedule, payments, position, and anonymized progress (initials only).

## Fairness you can verify

- **Lottery:** seeded deterministic shuffle (mulberry32 over a hash of a public seed string). Same seed + same members ⇒ same order, forever. The seed and a SHA-256 hash of the result are stored; anyone can re-run and verify from the lottery page.
- **Ledger:** every start, payment, void, swap, payout, and completion is appended with a running SHA-256 hash chain (`hash = sha256(prev | seq | type | payload)`). Editing history breaks the chain and is detected in the UI and in tests.
- **Reliability score:** 0–100 from on-time rate, missed payments, average days late, and completed circles — with the reasons shown, not a black box.
- **Swaps:** two members may swap payout positions before either has received; validated server-side and recorded in the ledger.

## Features

- 🪙 Circles CRUD (draft → active → completed), invite code per circle
- 👥 Members with Arabic-aware search, payout positions, need notes
- 🔄 Rotation schedule with month-end clamping (Jan 31 → Feb 28 → Mar 31)
- 🎲 Lottery ceremony page with animated reveal + verify button
- ✅ Round checklists: paid / partial / late / missed / due / upcoming, grace days, arrears per member, circle health %
- 🧾 One-time payout confirmation with QR receipt, printable circle statement
- ⭐ Reliability leaderboard with explainable reasons
- 📱 Member self-view (`#/circle/:code` + phone), generic errors, rate-limited, initials-only for others
- 🔔 Reminder log for members in arrears (log channel; WhatsApp/SMS pluggable, not wired)
- 📊 Dashboard, CSV exports with UTF-8 BOM (ledger + summary), audit log
- 🔐 Organizer isolation, scrypt password hashing, HS256 tokens, PWA, Arabic-first RTL

## Quick start

```bash
npm install
npm run dev        # API :4000, web http://localhost:5173
```

Demo (fictional data, seeded on empty DB): `demo@jam3iya.app` / `demo1234` — three circles: a mid-cycle monthly circle with late/missed payments, a lottery circle just drawn, and a completed weekly circle. Member view demo: code `JM-DEMO01`, phone `0599100001`. Disable seeding with `SEED_DEMO=0`.

Production:

```bash
npm run build
JWT_SECRET="a-long-random-secret" npm start
# or
docker compose up --build
```

## Stack

React 19 + Vite + TypeScript strict (Arabic-first RTL) · Express 4 + TypeScript strict · SQLite via Node's built-in `node:sqlite` (WAL, foreign keys, versioned migrations) · money in integer minor units · minimal dependencies (react, react-dom, express, qrcode).

## API (selected)

| Method | Path | Description |
|---|---|---|
| POST | `/api/auth/register` · `/api/auth/login` | Organizer auth |
| GET | `/api/dashboard` | Circles, arrears, upcoming payouts, leaderboard |
| GET/POST | `/api/circles` | List / create circles |
| GET/PUT/DELETE | `/api/circles/:id` | Detail (members, rounds, ledger) / edit draft / delete |
| POST | `/api/circles/:id/members` | Add member (draft only) |
| POST | `/api/circles/:id/start` | Generate rounds (lottery accepts `seed`) |
| POST | `/api/circles/:id/lottery/verify` | Re-run draw, compare hash |
| POST | `/api/circles/:id/swap` | Swap two payout positions |
| GET | `/api/rounds/:id` | Round checklist + payments |
| POST | `/api/rounds/:id/payments` | Record payment |
| POST | `/api/rounds/:id/payout` | Confirm payout once, QR receipt |
| POST | `/api/circles/:id/remind` | Log reminders for arrears |
| GET | `/api/circles/:id/ledger.csv` | Ledger export (BOM) |
| POST | `/api/public/circle/:code` | Member self-view by phone |

## Tests

```bash
npm run typecheck
npm test   # 39 tests: schedule/lottery/status/reliability/swap/hash-chain units + API integration
npm run build
```

## Roadmap

- WhatsApp/SMS reminder channels
- Member accounts with push notifications
- Multi-organizer circles and co-admin roles
- Exportable signed PDF statements

## Limitations (honest)

- One organizer account manages its own circles; no staff roles yet.
- Notifications are logged, not sent (channels pluggable).
- Member view relies on circle code + phone number; treat the code as semi-private.
- Auth token in `localStorage`; serve over HTTPS in production.
- **Record-keeping only** — Jam3iya never holds or moves money (see disclaimer above).

## License

MIT © FutureMind Technologies — open source from Palestine 🇵🇸
