# Deployment (temporary URL now, own domain later)

**No domain is bought or configured at this stage.** The app only reads its address from environment variables, so moving to a domain later is a settings change, not a code change.

## Vercel (current temporary deployment)
`vercel.json` runs `npm run build:vercel`, which writes `.vercel/output`: the web app as static files plus one Node function (`/api`) bundled with its fonts and database migrations.

1. Vercel > Add New Project > import `Divyanshkackker15/PrideMedicare` (framework: Other; settings come from `vercel.json`).
2. Vercel > Storage > create a **Neon Postgres** database and connect it to the project (this adds `DATABASE_URL`). Use the **pooled** connection string.
3. No other settings are needed: the server creates its own signing secret on first start (stored in the database) and prints a one-time **setup code** in the Vercel logs (Project > Logs, search "SETUP CODE"). Optional overrides: `SESSION_SECRET`, `SETUP_TOKEN`, `PUBLIC_BASE_URL`.
4. Redeploy. Open the URL, create the owner account with the setup code.

Without `DATABASE_URL` the server refuses to start on Vercel, so data is never written to temporary storage. Uploads are limited to 4.5 MB per request on Vercel.

## Alternative: Render (web service) + Neon (PostgreSQL)
This app is a long-running Node server with server-side PDF generation, so a normal web service fits better than serverless functions.

1. **Database**: create a free Neon project (region: Mumbai / ap-south-1). Copy the connection string (`postgresql://...?sslmode=require`).
2. **Web service** (Render, "New Web Service" from the GitHub repo):
   - Build command: `npm ci --include=dev && npm run build`
   - Start command: `npm start`
   - Environment variables:

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` |
| `DATABASE_URL` | the Neon connection string |
| `SESSION_SECRET` | 48+ random characters (`node -e "console.log(require('crypto').randomBytes(36).toString('base64url'))"`) |
| `SETUP_TOKEN` | a one-time code needed to create the first owner account |
| `COOKIE_SECURE` | `true` |
| `PUBLIC_BASE_URL` | the service URL, e.g. `https://pride-medicare.onrender.com` (later: `https://flightmedica.in`) |

3. Open the URL, create the owner account with the setup code, then fill in Settings > Business.

Free tiers sleep when idle (first open takes ~30-60 seconds) and have limited backups. For daily business use, a paid instance and a paid database plan with point-in-time restore are recommended. Download a backup from Settings > Backup regularly in any case.

## Public demo vs real data
- A **demo** deployment uses its own database seeded with `npm run seed:demo` (made-up data only).
- **Real business data** goes only into the production database, behind sign-in, after the migration report is approved.

## Moving to the domain later (flightmedica.in or another)
1. Buy the domain (owner's decision, later).
2. In the hosting dashboard add the custom domain; create the DNS record it shows (usually a CNAME).
3. Wait for HTTPS to be issued automatically.
4. Change `PUBLIC_BASE_URL` to the new address and redeploy. Nothing else changes; the old URL can stay as a redirect.
