# Security Policy

## Reporting

Please report vulnerabilities privately to the FutureMind Technologies team via https://futuremind.ps — do not open public issues with exploit details or real member data.

## Deployment guidance

- Always set a long random `JWT_SECRET` and serve over HTTPS; auth tokens live in `localStorage`.
- Jam3iya stores member names, phone numbers, and payment records. Treat the database file as sensitive: back it up encrypted, restrict file permissions, and self-host where possible.
- Circle codes + phone numbers gate the member self-view; share codes only with members.
- The hash-chained ledger detects tampering with recorded history; it does not replace database access control.
- Disable demo seeding in production (`SEED_DEMO=0`) and never use the demo account.
- Jam3iya never holds or moves money; do not present deployments as financial services.
