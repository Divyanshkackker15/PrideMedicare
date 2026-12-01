# Architecture

## Stack
- **Web**: React 19, TypeScript, Vite, Tailwind CSS 4, TanStack Query, Motion, Recharts. Installable PWA (app shell cached only; business data is never cached by the service worker).
- **Server**: Node 20+, Hono, TypeScript. All business maths on the server with `decimal.js` (never floats).
- **Database**: PostgreSQL in production (`DATABASE_URL`). Locally an embedded PostgreSQL (PGlite) in `server/data/` so nothing needs installing.
- **PDF**: pdfkit. The bill layout `marg-a4-v1` is a measured copy of the existing Marg bill. Fonts are open, metric-compatible replacements for Arial, Times New Roman and Calibri (Arimo, Tinos, Carlito).

One Node process serves both the API (`/api/*`) and the built web app, so there is one URL.

## Data model (key tables)
`products`, `batches` (batch, expiry, MRP, landed cost), `stock_moves` (every in/out, signed), `parties`, `vouchers` (sale, purchase, returns, receipt, payment, expense, journal, stock adjust) with `voucher_lines`, `journal` (double entry; party rows on Sundry Debtors/Creditors), `allocations` (bill-by-bill adjustment), `orders` and `order_lines` (drafts), `counters` (number series per FY), `idempotency`, `audit_log`, `voucher_revisions`, `files` (images in the database, so the app is host-independent), `imports`, `gst_filings`, `outbox`.

## Rules the code enforces
- A **draft order** never changes stock, ledgers or GST. Only **Make bill** posts.
- Every posting runs in **one database transaction**: bill + lines + stock + journal (+ receipt) succeed or fail together.
- **No double posting**: every write carries an idempotency key; a repeated tap or network retry returns the first result. Order conversion is idempotent; purchase bills are unique per supplier + bill number; imports remember the file hash.
- **Stock**: batch rows are locked while checking availability; expired batches cannot be sold; FEFO picks earliest expiry first.
- **Corrections, not deletions**: cancel = reversal entries + status; edit = snapshot in `voucher_revisions`, reversal, re-post with the same number. Both need the owner and a reason; both are in the activity log.
- **GST**: line amount = qty x rate x (1 - disc%); cash/scheme discount spread over lines; CGST/SGST (or IGST for another state) per line, rounded per line; total rounded to the rupee. Rates come from product data, never hard-coded. Verified on 1,136 of 1,145 real bills.
- **Profit**: batch landed cost (purchase taxable / (qty + free), weighted within a batch). Lines without a known cost are excluded and counted separately.
- **Multi-device**: one central database. Orders use client-made UUIDs plus a version number, so the same order edited on two devices is detected, and an offline save is resent safely.

## Security
bcrypt passwords (cost 12), lockout after 5 failures, http-only SameSite cookies (Secure on HTTPS), server-side role checks (owner / staff / viewer), CSRF header on every write, strict Content-Security-Policy, HSTS, parameterised SQL only, file type sniffing on uploads, CSV formula-injection protection, signed expiring links for shared bills, secrets only in environment variables.

## Integrations (ready, not connected)
`server/services/einvoice.ts` (`EinvoiceProvider`), `outbox` table for WhatsApp Business Cloud API, GST filing log. None of them claim success without a real provider response.
