# PRIDE MEDICARE

Billing, inventory, accounting, GST, purchases and payments. All connected.

A web app (and installable iPad / phone app) for a pharmaceutical wholesale business: phone orders from anywhere, bills in the business's existing Marg print format, batch and expiry stock, ledgers, outstanding, GST returns and profit.

## Run it on this computer

```powershell
npm install
npm run build
npm start
```

Open http://localhost:8787. The first visit asks you to create the owner account. Data is stored in `server/data/` (embedded PostgreSQL).

Development with live reload: `npm run dev` (web on :5173, API on :8787).
Synthetic demo data (empty database only): `npm run seed:demo`.
Tests: `npm test` (calculation engine, stock, ledgers, orders, API security).

## Documents
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how it is built and the rules it enforces
- [docs/FEATURES-vs-MARG-NANO.md](docs/FEATURES-vs-MARG-NANO.md): what Marg Nano offers and what this app does
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md): temporary hosting and moving to a domain later
- [docs/STATUS.md](docs/STATUS.md): what is done, what is pending, what needs approval

## Real business data
Real records are never stored in this repository. Working copies, the migration report and private tests live in `_private/` (git-ignored). The original Marg folders are only ever read.
