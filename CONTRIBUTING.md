# Contributing to Jam3iya

Thanks for helping make savings circles fairer and calmer.

## Ground rules

- **Never commit real member data** — names, phone numbers, or payment records from a real circle. Use fictional demo data only.
- Jam3iya is a record-keeping tool. Contributions must not add money custody, transfers, interest, or bidding/auction mechanics.
- Keep the Arabic-first RTL experience first-class; new UI strings in Arabic.
- Money is integer minor units everywhere. No floats for money.

## Development

```bash
npm install
npm run dev
npm run typecheck
npm test
npm run build
```

Domain logic lives in `server/src/domain.ts` as pure functions — add unit tests there for schedule, lottery, status, reliability, swap, and ledger changes. API behavior is covered in `server/tests/api.test.ts`.

## Pull requests

Small, focused PRs with tests. Describe the member/organizer problem you solve, not just the code.
