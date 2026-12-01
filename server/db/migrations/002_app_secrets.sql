-- Server-only secrets generated on first start (never sent to the browser, never in backups).
CREATE TABLE IF NOT EXISTS app_secrets (key text PRIMARY KEY, value text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
