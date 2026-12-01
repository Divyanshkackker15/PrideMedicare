# Status — 1 December 2026

## Done and tested
| Area | State | How it was checked |
|---|---|---|
| Discovery of existing data | Done | Marg ERP Nano install and data on drive G:, 1,249 bill PDFs, monthly Excel exports, GST return exports, 105 image files. Originals only read; copies in `_private/working-copy` |
| Marg database tables | Not read (encrypted) | Not decrypted, as instructed. All figures come from Marg's own printed bills and exports |
| GST / bill calculation | Done | Reproduces GST and grand total of 1,136 of 1,145 real bills exactly (other 9: sales returns, manually changed totals, 2-paise differences) |
| Bill print format | Built, **awaiting approval** | Overlay of new vs original PDFs (single and multi-page, debit note). Marg's advert line deliberately left out |
| Quick order (phone, iPad, PC) | Done | Browser test on iPad and phone size: customer by mobile, salt search, live stock, save, reload, make bill, PDF |
| Billing, returns, cancel, edit with history | Done | Automated tests |
| Batch / expiry / FEFO / expired block | Done | Automated tests |
| Purchases + import (Excel/CSV/PDF) with preview | Done | Code complete; needs one real supplier file to tune |
| Customer / supplier ledgers, outstanding, ageing, credit limits | Done | Automated tests |
| Accounts: day/cash/bank book, trial balance, P&L, balance sheet | Done | Trial balance equal, balance sheet difference 0.00 in tests |
| GST: GSTR-1, GSTR-3B, HSN, CSV export, filing log | Done | Automated test; CSV columns follow the GST offline tool |
| E-invoice | JSON + validation done, IRN **not connected** | Needs GSP account; never shows a fake IRN |
| WhatsApp | Click-to-send links done, API **not connected** | Needs a WhatsApp Business account |
| Security | Done | Lockout, roles, CSRF, idempotency, CSP tested |
| PWA / responsive | Done | Installable; tested at 375, 768 and desktop widths |
| Product images | 50 unique visuals cleaned and matched | Before/after sheet; text never altered |
| Migration tool | Dry-run report ready, **not imported** | Commit path tested on a temporary database, then deleted |

## Needs your decision / approval
1. **Bill format**: compare `_private/compare/` with the original bills and approve (Settings > Bill format has an "approved" switch).
2. **Import the real catalogue and parties** (42 products, 12 visual-only brands, 31 parties, 47 visuals) into the real database: read `_private/migration/report.md` first.
3. **Hosting**: which accounts to use (recommended Render + Neon); deployment needs your sign-in.

## Still needed from the business (for go-live)
- Marg export on the go-live date: batch-wise **stock report** and **outstanding / trial balance** (Excel). These become opening stock and opening balances.
- One or two real **supplier purchase files** (Symbiosis etc.) to tune the import.
- Category (album) membership for the 10 albums other than Gynae.
- Confirm 5 image matches flagged "check" and one party that appears under two GSTINs (see the private migration report).
- Current rates/GST for the 12 visual-only brands if they are sold.
