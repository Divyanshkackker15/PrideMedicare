# PRIDE MEDICARE vs Marg Nano: feature comparison

Source studied: the public Marg Nano landing page (`margcompusoft.com/landingPages/marg-nano.html`, read on 1 Dec 2026, all 12 FAQ answers expanded) and the business's own Marg ERP Nano bills. Marg was used as a functional reference only. No Marg code, text, branding or assets are used.

## What Marg Nano says it provides

| Area | Marg Nano claim | PRIDE MEDICARE |
|---|---|---|
| Billing | GST-ready bills, "40% faster", "e-invoice in 5 seconds" | Quick Order and Make bill in one tap. GST is calculated on the server per line, exactly as on the existing bills (checked against 1,145 real bills) |
| Inventory | Real-time stock, low stock, reorder | Batch and expiry-wise stock, FEFO picking, expired batches blocked, near-expiry and low-stock alerts, fast/slow/dead stock |
| Purchases | "Unlimited purchase imports", one-click upload | Excel/CSV/PDF import with column mapping, product matching, supplier name memory, duplicate-bill block, preview and confirm. No limits |
| Accounts | Integrated accounting, "no accounting knowledge needed" | Full double entry posted automatically: day book, cash and bank book, ledgers, trial balance, P&L, balance sheet (self-checking) |
| GST returns | "Single-click GST return filing" | GSTR-1 (B2B, B2CS, B2CL, CDNR, HSN B2B/B2C, documents) and GSTR-3B prepared, CSV in offline-tool format, filing log with ARN. Direct filing is **not** simulated: it needs a GSP |
| Payments / dues | Track customer dues, WhatsApp reminders | Bill-wise adjustment, ageing 0-30/31-60/61-90/90+, credit limits enforced, WhatsApp reminder and bill links (user presses Send) |
| Banking | Connected banking with 5 banks, auto-reconciliation with 140+ | Not included. Receipts record UTR numbers. Needs a bank API later |
| Reports | Sales and purchase reports | Registers, product and bill-wise profit with a stated costing method, customer-wise sales, exports to PDF, Excel and CSV |
| Access | Desktop software | Web app and PWA: Windows, iPad Safari, phones. One central database; orders made on the iPad appear on the PC |
| Plan limits | Nano 1.0 / 3.0 cap bills per month (600 / 1,000) and turnover | No limits on bills, products or imports |
| Price | From Rs 5,550 + GST | Own software. Hosting costs only |

## FAQ answers (summarised)

1. **What is it?** One system for billing, stock, accounts, purchases, payments and GST records.
2. **Small shops?** Yes; replaces separate registers.
3. **Billing and inventory together?** Stock updates on every bill and purchase.
4. **GST billing and filing?** GST-ready bills and organised records; claims return filing.
5. **Payments and dues?** Tracks what customers owe.
6. **Purchases and stock?** Purchase entry updates stock.
7. **No accounting knowledge?** Designed for owners, not accountants.
8. **Cost / demo?** From Rs 5,550 + GST, free demo.
9. **Different businesses?** Retail, wholesale, traders.
10. **Moving data?** Depends on the old software and format.
11. **Without GST registration?** Depends on the business's GST status.
12. **Credit and dues?** Pending amounts can be followed up.

## Useful for a pharma wholesaler (like PRIDE MEDICARE)

Batch and expiry on every line, free quantity, drug licence numbers on bills, R (retail store) and S (stockist) series, cash discount per customer, purchase returns (debit notes) with IGST to an out-of-state manufacturer. All of these are in the existing bills and are implemented.

## Needs third parties or government authorisation

| Feature | Needs |
|---|---|
| E-invoice IRN generation | Only if turnover is above the e-invoice limit. Needs a GSP/ASP account and IRP credentials. Today: the JSON is built and validated, IRN can be recorded after using the IRP portal |
| GST return filing from the app | GSP + the GSTIN's login and OTP |
| WhatsApp messages sent by the system | WhatsApp Business account + Cloud API (Meta) |
| Bank reconciliation | Bank API access |
| E-way bills | NIC e-way bill API (not built yet) |
