import type { Hono } from 'hono';
import { createHash } from 'node:crypto';
import type { DB } from '../db/index.ts';
import { actor, body, intParam } from '../app.ts';
import { requireRole } from '../lib/auth.ts';
import { validGstin } from '../lib/gst.ts';
import { D, m, q as q3 } from '../lib/money.ts';
import { bad, notFound, parseExpiry, today, isoDate } from '../lib/util.ts';
import { adjustStock, audit } from '../services/posting.ts';
import { batchList, stockSummary } from '../services/reports.ts';
import { getSetting } from '../services/setup.ts';

const str = (v: unknown, max = 300) => (v === undefined || v === null ? null : String(v).trim().slice(0, max) || null);
const money = (v: unknown) => (v === undefined || v === null || v === '' ? null : D(v as any).lt(0) ? (() => { throw bad('Amounts cannot be negative'); })() : m(v as any));

function productFields(b: any) {
  if (!str(b.name)) throw bad('Product name is required');
  const gst = D(b.gstRate ?? b.gst_rate ?? 0);
  if (gst.lt(0) || gst.gt(40)) throw bad('GST rate looks wrong');
  if (b.hsn && !/^\d{4,8}$/.test(String(b.hsn).trim())) throw bad('HSN must be 4 to 8 digits');
  return [str(b.code, 40), str(b.name, 120)!.toUpperCase(), str(b.generic), str(b.company), str(b.brand), str(b.packing, 30), str(b.unit, 20), str(b.hsn, 8), gst.toFixed(2),
    money(b.mrp), money(b.saleRate ?? b.sale_rate), money(b.purchaseRate ?? b.purchase_rate), str(b.barcode, 60), q3(b.minStock ?? b.min_stock ?? 0), q3(b.reorderQty ?? b.reorder_qty ?? 0), str(b.rack, 30), str(b.notes, 2000)];
}
function partyFields(b: any) {
  if (!str(b.name)) throw bad('Name is required');
  if (!['customer', 'supplier', 'both'].includes(b.kind)) throw bad('Choose customer or supplier');
  const gstin = str(b.gstin, 15)?.toUpperCase() ?? null;
  if (gstin && !validGstin(gstin)) throw bad('GSTIN is not valid (check digit failed). Leave it empty if the party is unregistered.');
  const phone = str(b.phone, 40);
  if (phone && !/^[0-9+\-\s,/]{6,40}$/.test(phone)) throw bad('Phone number has invalid characters');
  if (b.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(b.email)) throw bad('Email looks wrong');
  const state = str(b.stateCode ?? b.state_code, 2) ?? (gstin ? gstin.slice(0, 2) : null);
  return [b.kind, str(b.name, 120)!.toUpperCase(), str(b.address, 500), str(b.city, 60), state, str(b.pincode, 6), phone, str(b.email, 120), gstin, str(b.dlNo ?? b.dl_no, 120), str(b.pan, 10),
    str(b.contactPerson ?? b.contact_person, 80), money(b.creditLimit ?? b.credit_limit), b.creditDays ?? b.credit_days ? Number(b.creditDays ?? b.credit_days) : null, str(b.defaultSeries ?? b.default_series, 5),
    D(b.defaultCashDisc ?? b.default_cash_disc ?? 0).toFixed(2), m(b.openingBalance ?? b.opening_balance ?? 0), str(b.notes, 2000)];
}

function sniffImage(buf: Buffer): string | null {
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  return null;
}

export function masterRoutes(api: Hono, db: DB) {
  // ---------------- search (billing autocomplete: name, generic/salt, code, barcode)
  api.get('/search/products', async (c) => {
    const s = (c.req.query('q') ?? '').trim();
    const date = c.req.query('date') && isoDate(c.req.query('date')) ? c.req.query('date')! : today();
    const cfg = await getSetting<any>(db, 'stock');
    const near = new Date(Date.parse(date) + Number(cfg.nearExpiryDays ?? 90) * 864e5).toISOString().slice(0, 10);
    const rows = await db.query(`SELECT p.id, p.name, p.packing, p.generic, p.company, p.hsn, p.gst_rate, p.mrp, p.sale_rate, p.barcode, p.code, p.image_file_id, p.min_stock,
        coalesce((SELECT json_agg(x ORDER BY x.expiry NULLS LAST) FROM (
          SELECT b.id, b.batch_no, b.expiry, b.mrp, b.sale_rate, sum(s.qty)::text AS stock, (b.expiry < $2) AS expired, (b.expiry >= $2 AND b.expiry <= $3) AS near
          FROM batches b JOIN stock_moves s ON s.batch_id=b.id WHERE b.product_id=p.id GROUP BY b.id HAVING sum(s.qty) <> 0) x), '[]') AS batches
      FROM products p WHERE p.active AND ($1 = '' OR p.name ILIKE '%' || $1 || '%' OR p.generic ILIKE '%' || $1 || '%' OR p.code ILIKE $1 || '%' OR p.barcode = $1 OR p.company ILIKE $1 || '%')
      ORDER BY (p.barcode = $1) DESC, (p.name ILIKE $1 || '%') DESC, p.name LIMIT 25`, [s, date, near]);
    return c.json(rows.map((r: any) => {
      const sellable = (r.batches as any[]).filter((b) => !b.expired).reduce((a, b) => a.plus(b.stock), D(0));
      return { ...r, sellable: sellable.toString(), totalStock: (r.batches as any[]).reduce((a, b) => a.plus(b.stock), D(0)).toString() };
    }));
  });
  api.get('/search/parties', async (c) => {
    const s = (c.req.query('q') ?? '').trim(); const kind = c.req.query('kind');
    const rows = await db.query(`SELECT p.id, p.name, p.kind, p.phone, p.city, p.gstin, p.address, p.credit_limit, p.default_series, p.default_cash_disc,
        (p.opening_balance + coalesce((SELECT sum(debit-credit) FROM journal j WHERE j.party_id=p.id),0))::numeric(14,2)::text AS balance
      FROM parties p WHERE p.active AND ($2::text IS NULL OR p.kind=$2 OR p.kind='both')
        AND ($1 = '' OR p.name ILIKE '%' || $1 || '%' OR regexp_replace(coalesce(p.phone,''),'[^0-9]','','g') LIKE '%' || regexp_replace($1,'[^0-9]','','g') || '%' AND length(regexp_replace($1,'[^0-9]','','g')) >= 4)
      ORDER BY (p.name ILIKE $1 || '%') DESC, p.name LIMIT 25`, [s, kind || null]);
    return c.json(rows);
  });

  // ---------------- categories
  api.get('/categories', async (c) => c.json(await db.query('SELECT c.*, (SELECT count(*)::int FROM product_categories pc WHERE pc.category_id=c.id) AS products FROM categories c ORDER BY sort, name')));
  api.post('/categories', requireRole('owner', 'staff'), async (c) => {
    const b = await body(c); if (!str(b.name)) throw bad('Name is required');
    const r = (await db.query('INSERT INTO categories(name,kind,sort,note) VALUES ($1,$2,$3,$4) RETURNING *', [str(b.name, 60), b.kind ?? 'speciality', Number(b.sort ?? 0), str(b.note)]))[0];
    await audit(db, actor(c), 'create', 'category', r.id, b); return c.json(r);
  });
  api.patch('/categories/:id', requireRole('owner', 'staff'), async (c) => {
    const id = intParam(c); const b = await body(c);
    await db.query('UPDATE categories SET name=coalesce($2,name), sort=coalesce($3,sort), note=coalesce($4,note) WHERE id=$1', [id, str(b.name, 60), b.sort ?? null, str(b.note)]);
    await audit(db, actor(c), 'update', 'category', id, b); return c.json({ ok: true });
  });
  api.delete('/categories/:id', requireRole('owner'), async (c) => {
    const id = intParam(c);
    const n = (await db.query('SELECT count(*)::int n FROM product_categories WHERE category_id=$1', [id]))[0].n;
    if (n > 0) throw bad(`This category still has ${n} products. Move them first.`);
    await db.query('DELETE FROM categories WHERE id=$1', [id]); await audit(db, actor(c), 'delete', 'category', id); return c.json({ ok: true });
  });

  // ---------------- products
  api.get('/products', async (c) => c.json(await stockSummary(db, { q: c.req.query('q') || undefined, categoryId: c.req.query('category') ? Number(c.req.query('category')) : undefined })));
  api.get('/products/:id', async (c) => {
    const id = intParam(c);
    const p = (await db.query('SELECT * FROM products WHERE id=$1', [id]))[0];
    if (!p) throw notFound('Product');
    const [batches, cats, images, moves, sales] = await Promise.all([
      batchList(db, { productId: id }),
      db.query('SELECT c.id, c.name FROM categories c JOIN product_categories pc ON pc.category_id=c.id WHERE pc.product_id=$1 ORDER BY c.sort, c.name', [id]),
      db.query('SELECT id, file_id, original_file_id, original_name, status, note FROM product_images WHERE product_id=$1 ORDER BY sort, id', [id]),
      db.query(`SELECT s.date, s.qty, s.kind, s.note, b.batch_no, v.doc_no, v.id AS voucher_id, pa.name AS party_name FROM stock_moves s JOIN batches b ON b.id=s.batch_id LEFT JOIN vouchers v ON v.id=s.voucher_id LEFT JOIN parties pa ON pa.id=v.party_id
        WHERE s.product_id=$1 ORDER BY s.date DESC, s.id DESC LIMIT 200`, [id]),
      db.query(`SELECT to_char(v.date,'YYYY-MM') AS month, sum(l.qty + l.free)::text AS qty, sum(l.taxable)::numeric(14,2)::text AS value FROM voucher_lines l JOIN vouchers v ON v.id=l.voucher_id
        WHERE l.product_id=$1 AND v.vtype='sale' AND v.status='posted' GROUP BY 1 ORDER BY 1 DESC LIMIT 12`, [id]),
    ]);
    return c.json({ ...p, batches, categories: cats, images, moves, sales });
  });
  api.post('/products', requireRole('owner', 'staff'), async (c) => {
    const b = await body(c);
    const r = await db.tx(async (q) => {
      const p = (await q.query(`INSERT INTO products(code,name,generic,company,brand,packing,unit,hsn,gst_rate,mrp,sale_rate,purchase_rate,barcode,min_stock,reorder_qty,rack,notes,source)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,'manual') RETURNING *`, productFields(b)))[0];
      for (const cid of b.categoryIds ?? []) await q.query('INSERT INTO product_categories VALUES ($1,$2) ON CONFLICT DO NOTHING', [p.id, cid]);
      await audit(q, actor(c), 'create', 'product', p.id, { name: p.name }); return p;
    });
    return c.json(r);
  });
  api.patch('/products/:id', requireRole('owner', 'staff'), async (c) => {
    const id = intParam(c); const b = await body(c);
    const old = (await db.query('SELECT * FROM products WHERE id=$1', [id]))[0]; if (!old) throw notFound('Product');
    const merged = { ...old, ...b };
    await db.tx(async (q) => {
      await q.query(`UPDATE products SET code=$2,name=$3,generic=$4,company=$5,brand=$6,packing=$7,unit=$8,hsn=$9,gst_rate=$10,mrp=$11,sale_rate=$12,purchase_rate=$13,barcode=$14,min_stock=$15,reorder_qty=$16,rack=$17,notes=$18,
        active=$19, updated_at=now() WHERE id=$1`, [id, ...productFields(merged), merged.active !== false]);
      if (Array.isArray(b.categoryIds)) {
        await q.query('DELETE FROM product_categories WHERE product_id=$1', [id]);
        for (const cid of b.categoryIds) await q.query('INSERT INTO product_categories VALUES ($1,$2) ON CONFLICT DO NOTHING', [id, cid]);
      }
      const changed = Object.fromEntries(Object.keys(b).filter((k) => String(old[k] ?? '') !== String(b[k] ?? '')).map((k) => [k, { from: old[k], to: b[k] }]));
      await audit(q, actor(c), 'update', 'product', id, changed);
    });
    return c.json({ ok: true });
  });
  api.post('/products/:id/image', requireRole('owner', 'staff'), async (c) => {
    const id = intParam(c);
    const form = await c.req.parseBody();
    const f = form.file as File | undefined;
    if (!f || typeof f === 'string') throw bad('Choose an image');
    const buf = Buffer.from(await f.arrayBuffer());
    if (buf.length > 8 * 1024 * 1024) throw bad('Image is larger than 8 MB');
    const mime = sniffImage(buf); if (!mime) throw bad('Only JPG, PNG or WEBP images');
    const r = await db.tx(async (q) => {
      const file = (await q.query('INSERT INTO files(sha256,name,mime,size,data) VALUES ($1,$2,$3,$4,$5) RETURNING id', [createHash('sha256').update(buf).digest('hex'), f.name.slice(0, 120), mime, buf.length, buf]))[0];
      await q.query("INSERT INTO product_images(product_id,file_id,original_file_id,original_name,source,status) VALUES ($1,$2,$2,$3,'upload','ok')", [id, file.id, f.name]);
      await q.query('UPDATE products SET image_file_id=$2, updated_at=now() WHERE id=$1', [id, file.id]);
      await audit(q, actor(c), 'image_upload', 'product', id, { name: f.name, size: buf.length });
      return file;
    });
    return c.json(r);
  });
  api.get('/files/:id', async (c) => {
    const f = (await db.query('SELECT mime, data, sha256 FROM files WHERE id=$1', [intParam(c)]))[0];
    if (!f) throw notFound('File');
    if (c.req.header('if-none-match') === f.sha256) return c.body(null, 304);
    return c.body(f.data, 200, { 'Content-Type': f.mime, 'Cache-Control': 'private, max-age=86400', ETag: f.sha256 });
  });

  // ---------------- parties
  api.get('/parties', async (c) => {
    const kind = c.req.query('kind'); const s = c.req.query('q') ?? '';
    return c.json(await db.query(`SELECT p.*, (p.opening_balance + coalesce((SELECT sum(debit-credit) FROM journal j WHERE j.party_id=p.id),0))::numeric(14,2)::text AS balance
      FROM parties p WHERE ($1::text IS NULL OR p.kind=$1 OR p.kind='both') AND ($2 = '' OR p.name ILIKE '%' || $2 || '%' OR p.phone LIKE '%' || $2 || '%' OR p.gstin ILIKE $2 || '%') ORDER BY p.name`, [kind || null, s]));
  });
  api.get('/parties/:id', async (c) => {
    const p = (await db.query(`SELECT p.*, (p.opening_balance + coalesce((SELECT sum(debit-credit) FROM journal j WHERE j.party_id=p.id),0))::numeric(14,2)::text AS balance FROM parties p WHERE id=$1`, [intParam(c)]))[0];
    if (!p) throw notFound('Party');
    const stats = (await db.query(`SELECT coalesce(sum(total) FILTER (WHERE vtype='sale'),0)::numeric(14,2)::text sales, coalesce(sum(total) FILTER (WHERE vtype='purchase'),0)::numeric(14,2)::text purchases,
      coalesce(sum(total) FILTER (WHERE vtype='receipt'),0)::numeric(14,2)::text received, coalesce(sum(total) FILTER (WHERE vtype='payment'),0)::numeric(14,2)::text paid, count(*) FILTER (WHERE vtype='sale')::int bills
      FROM vouchers WHERE party_id=$1 AND status='posted'`, [p.id]))[0];
    return c.json({ ...p, stats });
  });
  api.post('/parties', requireRole('owner', 'staff'), async (c) => {
    const b = await body(c);
    const r = (await db.query(`INSERT INTO parties(kind,name,address,city,state_code,pincode,phone,email,gstin,dl_no,pan,contact_person,credit_limit,credit_days,default_series,default_cash_disc,opening_balance,notes,source)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,'manual') RETURNING *`, partyFields(b)))[0];
    await audit(db, actor(c), 'create', 'party', r.id, { name: r.name, kind: r.kind, opening: r.opening_balance });
    return c.json(r);
  });
  api.patch('/parties/:id', requireRole('owner', 'staff'), async (c) => {
    const id = intParam(c); const b = await body(c);
    const old = (await db.query('SELECT * FROM parties WHERE id=$1', [id]))[0]; if (!old) throw notFound('Party');
    const merged = { ...old, ...b };
    if (String(merged.opening_balance) !== String(old.opening_balance) && actor(c).role !== 'owner') throw bad('Only the owner can change an opening balance');
    await db.query(`UPDATE parties SET kind=$2,name=$3,address=$4,city=$5,state_code=$6,pincode=$7,phone=$8,email=$9,gstin=$10,dl_no=$11,pan=$12,contact_person=$13,credit_limit=$14,credit_days=$15,default_series=$16,default_cash_disc=$17,opening_balance=$18,notes=$19,
      active=$20, updated_at=now() WHERE id=$1`, [id, ...partyFields(merged), merged.active !== false]);
    const changed = Object.fromEntries(Object.keys(b).filter((k) => String(old[k] ?? '') !== String(b[k] ?? '')).map((k) => [k, { from: old[k], to: b[k] }]));
    await audit(db, actor(c), 'update', 'party', id, changed);
    return c.json({ ok: true });
  });

  // ---------------- stock
  api.get('/stock/batches', async (c) => c.json(await batchList(db, { filter: (c.req.query('filter') as any) || 'instock', productId: c.req.query('productId') ? Number(c.req.query('productId')) : undefined })));
  api.post('/stock/opening', requireRole('owner'), async (c) => {
    // opening stock for a batch (used at go-live / migration). Recorded as an "opening" stock movement with full audit.
    const b = await body(c);
    const exp = parseExpiry(b.expiry); if (!exp) throw bad('Enter a valid expiry (MM/YY)');
    if (!str(b.batchNo)) throw bad('Enter the batch number');
    const qty = D(b.qty); if (qty.lte(0)) throw bad('Enter a quantity');
    const r = await db.tx(async (q) => {
      const p = (await q.query('SELECT * FROM products WHERE id=$1', [b.productId]))[0]; if (!p) throw notFound('Product');
      let bt = (await q.query('SELECT * FROM batches WHERE product_id=$1 AND batch_no=$2 AND expiry=$3', [p.id, String(b.batchNo).trim().toUpperCase(), exp]))[0];
      if (!bt) bt = (await q.query('INSERT INTO batches(product_id,batch_no,expiry,mrp,purchase_rate,sale_rate) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [p.id, String(b.batchNo).trim().toUpperCase(), exp, money(b.mrp) ?? p.mrp, money(b.purchaseRate), money(b.saleRate) ?? p.sale_rate]))[0];
      return adjustStock(q, actor(c), { batchId: bt.id, qty: qty.toString(), reason: b.reason || 'Opening stock', kind: 'opening', date: b.date });
    });
    return c.json(r);
  });
  api.post('/stock/adjust', requireRole('owner', 'staff'), async (c) => {
    const b = await body(c);
    return c.json(await db.tx((q) => adjustStock(q, actor(c), { batchId: Number(b.batchId), qty: b.qty, reason: b.reason, kind: b.kind === 'expiry_writeoff' ? 'expiry_writeoff' : 'adjust', date: b.date })));
  });
  api.patch('/batches/:id', requireRole('owner'), async (c) => {
    const id = intParam(c); const b = await body(c);
    await db.query('UPDATE batches SET mrp=coalesce($2,mrp), sale_rate=coalesce($3,sale_rate), purchase_rate=coalesce($4,purchase_rate) WHERE id=$1', [id, money(b.mrp), money(b.saleRate), money(b.purchaseRate)]);
    await audit(db, actor(c), 'update', 'batch', id, b); return c.json({ ok: true });
  });
}
