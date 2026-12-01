-- PRIDE MEDICARE core schema. Money = numeric(14,2), quantities = numeric(12,3).
-- Financial rows are never deleted: corrections are reversals (see vouchers.status / voucher_revisions).

CREATE TABLE settings (key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE users (
  id serial PRIMARY KEY,
  username text NOT NULL UNIQUE,
  name text NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner','staff','viewer')),
  active boolean NOT NULL DEFAULT true,
  failed_logins int NOT NULL DEFAULT 0,
  locked_until timestamptz,
  must_change_password boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  id_hash text PRIMARY KEY,
  user_id int NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  user_agent text,
  ip text
);
CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE audit_log (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  user_id int REFERENCES users(id),
  action text NOT NULL,
  entity text,
  entity_id text,
  details jsonb,
  ip text
);
CREATE INDEX audit_at ON audit_log(at DESC);

CREATE TABLE idempotency (
  key text PRIMARY KEY,
  user_id int,
  route text NOT NULL,
  status int NOT NULL,
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE files (
  id serial PRIMARY KEY,
  sha256 text NOT NULL,
  name text NOT NULL,
  mime text NOT NULL,
  size int NOT NULL,
  width int, height int,
  data bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX files_sha ON files(sha256);

CREATE TABLE categories (
  id serial PRIMARY KEY,
  name text NOT NULL UNIQUE,
  kind text NOT NULL DEFAULT 'speciality',
  sort int NOT NULL DEFAULT 0,
  note text
);

CREATE TABLE products (
  id serial PRIMARY KEY,
  code text UNIQUE,
  name text NOT NULL,
  generic text,
  company text,
  brand text,
  packing text,
  unit text,
  hsn text,
  gst_rate numeric(5,2) NOT NULL DEFAULT 0,
  mrp numeric(14,2),
  sale_rate numeric(14,2),
  purchase_rate numeric(14,2),
  barcode text,
  min_stock numeric(12,3) NOT NULL DEFAULT 0,
  reorder_qty numeric(12,3) NOT NULL DEFAULT 0,
  rack text,
  active boolean NOT NULL DEFAULT true,
  notes text,
  image_file_id int REFERENCES files(id),
  source text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX products_name_pack ON products(upper(name), coalesce(upper(packing),''));
CREATE INDEX products_barcode ON products(barcode);

CREATE TABLE product_categories (
  product_id int NOT NULL REFERENCES products(id),
  category_id int NOT NULL REFERENCES categories(id),
  PRIMARY KEY (product_id, category_id)
);

CREATE TABLE product_images (
  id serial PRIMARY KEY,
  product_id int REFERENCES products(id),
  file_id int NOT NULL REFERENCES files(id),
  original_file_id int REFERENCES files(id),
  original_name text,
  source text,
  phash text,
  status text NOT NULL DEFAULT 'ok' CHECK (status IN ('ok','review','duplicate','unmatched')),
  note text,
  sort int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- alternate names a supplier uses for our products (purchase import mapping)
CREATE TABLE product_aliases (
  id serial PRIMARY KEY,
  supplier_id int,
  alias text NOT NULL,
  product_id int NOT NULL REFERENCES products(id),
  UNIQUE (supplier_id, alias)
);

CREATE TABLE parties (
  id serial PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('customer','supplier','both')),
  name text NOT NULL,
  address text,
  city text,
  state_code text,
  pincode text,
  phone text,
  email text,
  gstin text,
  dl_no text,
  pan text,
  contact_person text,
  credit_limit numeric(14,2),
  credit_days int,
  default_series text,
  default_cash_disc numeric(5,2) NOT NULL DEFAULT 0,
  opening_balance numeric(14,2) NOT NULL DEFAULT 0, -- positive = Dr (they owe us), negative = Cr
  opening_date date,
  active boolean NOT NULL DEFAULT true,
  notes text,
  source text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX parties_name ON parties(upper(name));
CREATE INDEX parties_phone ON parties(phone);

CREATE TABLE batches (
  id serial PRIMARY KEY,
  product_id int NOT NULL REFERENCES products(id),
  batch_no text NOT NULL,
  expiry date,          -- stored as last day of the expiry month
  mfg date,
  mrp numeric(14,2),
  purchase_rate numeric(14,2), -- landed cost per unit (net of discounts, excl. GST) used for profit
  sale_rate numeric(14,2),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (product_id, batch_no, expiry)
);

CREATE TABLE accounts (
  id serial PRIMARY KEY,
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  grp text NOT NULL CHECK (grp IN ('asset','liability','income','expense','equity')),
  sub text NOT NULL,
  system boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  opening_balance numeric(14,2) NOT NULL DEFAULT 0
);

CREATE TABLE counters (
  vtype text NOT NULL, series text NOT NULL, fy text NOT NULL, last int NOT NULL DEFAULT 0,
  PRIMARY KEY (vtype, series, fy)
);

CREATE TABLE vouchers (
  id serial PRIMARY KEY,
  vtype text NOT NULL CHECK (vtype IN ('sale','purchase','sale_return','purchase_return','receipt','payment','expense','journal','contra','stock_adjust')),
  series text NOT NULL,
  fy text NOT NULL,
  number int NOT NULL,
  doc_no text NOT NULL,
  date date NOT NULL,
  party_id int REFERENCES parties(id),
  status text NOT NULL DEFAULT 'posted' CHECK (status IN ('posted','cancelled')),
  inter_state boolean NOT NULL DEFAULT false,
  place_of_supply text,
  sub_total numeric(14,2) NOT NULL DEFAULT 0,
  sch_discount numeric(14,2) NOT NULL DEFAULT 0,
  cash_disc_pct numeric(5,2) NOT NULL DEFAULT 0,
  cash_discount numeric(14,2) NOT NULL DEFAULT 0,
  taxable numeric(14,2) NOT NULL DEFAULT 0,
  cgst numeric(14,2) NOT NULL DEFAULT 0,
  sgst numeric(14,2) NOT NULL DEFAULT 0,
  igst numeric(14,2) NOT NULL DEFAULT 0,
  round_off numeric(14,2) NOT NULL DEFAULT 0,
  total numeric(14,2) NOT NULL DEFAULT 0,
  pay_mode text,            -- cash/upi/bank/card/cheque/credit/other (receipts, payments, cash bills)
  account_id int REFERENCES accounts(id), -- cash/bank account for receipts/payments/expenses
  ref_no text,              -- supplier bill no, cheque/UTR no
  ref_date date,
  due_date date,
  narration text,
  remark text,
  order_id uuid,
  import_id int,
  revision int NOT NULL DEFAULT 0,
  einv_status text,         -- null | 'pending' | 'generated' | 'failed' | 'cancelled'
  irn text, ack_no text, ack_date timestamptz, signed_qr text,
  created_by int REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  cancelled_by int REFERENCES users(id),
  cancelled_at timestamptz,
  cancel_reason text,
  UNIQUE (vtype, series, fy, number)
);
CREATE INDEX vouchers_date ON vouchers(date);
CREATE INDEX vouchers_party ON vouchers(party_id);
-- a purchase bill from the same supplier with the same bill number is a duplicate
CREATE UNIQUE INDEX vouchers_supplier_bill ON vouchers(party_id, upper(ref_no)) WHERE vtype = 'purchase' AND status = 'posted' AND ref_no IS NOT NULL;

CREATE TABLE voucher_lines (
  id serial PRIMARY KEY,
  voucher_id int NOT NULL REFERENCES vouchers(id),
  line_no int NOT NULL,
  product_id int REFERENCES products(id),
  batch_id int REFERENCES batches(id),
  name text NOT NULL,
  packing text, hsn text, batch_no text, expiry date,
  qty numeric(12,3) NOT NULL DEFAULT 0,
  free numeric(12,3) NOT NULL DEFAULT 0,
  mrp numeric(14,2),
  old_mrp numeric(14,2),
  rate numeric(14,2) NOT NULL DEFAULT 0,
  disc_pct numeric(5,2) NOT NULL DEFAULT 0,
  amount numeric(14,2) NOT NULL DEFAULT 0,
  gst_rate numeric(5,2) NOT NULL DEFAULT 0,
  taxable numeric(14,2) NOT NULL DEFAULT 0,
  cgst numeric(14,2) NOT NULL DEFAULT 0,
  sgst numeric(14,2) NOT NULL DEFAULT 0,
  igst numeric(14,2) NOT NULL DEFAULT 0,
  cost_rate numeric(14,2),   -- batch landed cost at time of sale (profit), null = unknown
  account_id int REFERENCES accounts(id) -- for expense/journal style lines
);
CREATE INDEX vlines_voucher ON voucher_lines(voucher_id);
CREATE INDEX vlines_product ON voucher_lines(product_id);

CREATE TABLE voucher_revisions (
  id serial PRIMARY KEY,
  voucher_id int NOT NULL REFERENCES vouchers(id),
  revision int NOT NULL,
  snapshot jsonb NOT NULL,
  reason text,
  user_id int REFERENCES users(id),
  at timestamptz NOT NULL DEFAULT now()
);

-- double-entry journal. party_id tags rows on Sundry Debtors / Creditors (sub-ledger).
CREATE TABLE journal (
  id bigserial PRIMARY KEY,
  voucher_id int NOT NULL REFERENCES vouchers(id),
  date date NOT NULL,
  account_id int NOT NULL REFERENCES accounts(id),
  party_id int REFERENCES parties(id),
  debit numeric(14,2) NOT NULL DEFAULT 0,
  credit numeric(14,2) NOT NULL DEFAULT 0,
  narration text,
  reversal boolean NOT NULL DEFAULT false,
  CHECK (debit >= 0 AND credit >= 0)
);
CREATE INDEX journal_acc ON journal(account_id, date);
CREATE INDEX journal_party ON journal(party_id, date);
CREATE INDEX journal_voucher ON journal(voucher_id);

CREATE TABLE stock_moves (
  id bigserial PRIMARY KEY,
  date date NOT NULL,
  product_id int NOT NULL REFERENCES products(id),
  batch_id int NOT NULL REFERENCES batches(id),
  qty numeric(12,3) NOT NULL,   -- signed: + in, - out (includes free goods)
  kind text NOT NULL,
  voucher_id int REFERENCES vouchers(id),
  note text,
  user_id int REFERENCES users(id),
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX stock_batch ON stock_moves(batch_id);
CREATE INDEX stock_product ON stock_moves(product_id, date);

-- bill-by-bill adjustment of receipts/payments/notes against bills
CREATE TABLE allocations (
  id serial PRIMARY KEY,
  from_voucher_id int NOT NULL REFERENCES vouchers(id),
  to_voucher_id int NOT NULL REFERENCES vouchers(id),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  active boolean NOT NULL DEFAULT true
);
CREATE INDEX alloc_to ON allocations(to_voucher_id);

CREATE TABLE orders (
  id uuid PRIMARY KEY,
  number text NOT NULL UNIQUE,
  date date NOT NULL,
  party_id int REFERENCES parties(id),
  status text NOT NULL CHECK (status IN ('draft','confirmed','invoiced','cancelled')),
  series text,
  notes text,
  version int NOT NULL DEFAULT 1,
  invoice_id int REFERENCES vouchers(id),
  created_by int REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by int REFERENCES users(id),
  source_device text
);
CREATE TABLE order_lines (
  id serial PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES orders(id),
  line_no int NOT NULL,
  product_id int NOT NULL REFERENCES products(id),
  batch_id int REFERENCES batches(id),
  qty numeric(12,3) NOT NULL,
  free numeric(12,3) NOT NULL DEFAULT 0,
  rate numeric(14,2),
  disc_pct numeric(5,2) NOT NULL DEFAULT 0,
  note text
);

CREATE TABLE imports (
  id serial PRIMARY KEY,
  kind text NOT NULL,
  file_name text NOT NULL,
  sha256 text NOT NULL,
  status text NOT NULL CHECK (status IN ('preview','committed','discarded')),
  party_id int REFERENCES parties(id),
  ref_no text,
  preview jsonb,
  voucher_id int REFERENCES vouchers(id),
  user_id int REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE gst_filings (
  id serial PRIMARY KEY,
  return_type text NOT NULL,
  period text NOT NULL,     -- YYYY-MM
  status text NOT NULL CHECK (status IN ('prepared','exported','filed_on_portal')),
  arn text,
  filed_on date,
  summary jsonb,
  note text,
  user_id int REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE outbox (  -- integration-ready messages (WhatsApp etc). Never marked sent without a provider receipt.
  id serial PRIMARY KEY,
  channel text NOT NULL,
  to_party_id int REFERENCES parties(id),
  to_address text,
  template text,
  payload jsonb,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','failed','handed_to_user')),
  provider_ref text,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
