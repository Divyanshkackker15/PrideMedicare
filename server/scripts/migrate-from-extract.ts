/**
 * Migration from the business's existing records (read-only copies in the git-ignored _private folder).
 *
 *   npx tsx server/scripts/migrate-from-extract.ts            -> DRY RUN: writes _private/migration/report.md, changes nothing
 *   npx tsx server/scripts/migrate-from-extract.ts --commit   -> imports into the database in DATABASE_URL / PGLITE_DIR
 *
 * --commit refuses a database that already has products or parties (never overwrites), and runs in one transaction.
 * Sources: bill PDFs printed by Marg (parsed earlier into normalized.json), the business profile printed on those bills,
 * and the product visuals (de-duplicated + enhanced). The encrypted Marg database itself is NOT read.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const P = (...p: string[]) => path.resolve('_private', ...p);
const commit = process.argv.includes('--commit');
const norm = JSON.parse(fs.readFileSync(P('working-copy', 'normalized.json'), 'utf8'));
const business = JSON.parse(fs.readFileSync(P('business.json'), 'utf8'));
const vmap = JSON.parse(fs.readFileSync(P('catalogue', 'visual_map.json'), 'utf8'));
const groups: any[] = JSON.parse(fs.readFileSync(P('catalogue', 'groups.json'), 'utf8'));
const enh: any[] = JSON.parse(fs.readFileSync(P('catalogue', 'enhanced', 'enhance_report.json'), 'utf8'));

const ymd = (d: string | null) => (d ? `${d.slice(6, 10)}-${d.slice(3, 5)}-${d.slice(0, 2)}` : '');
const invoices = (norm.invoices as any[]).filter((i) => i.date).sort((a, b) => ymd(a.date).localeCompare(ymd(b.date)));

// ---------------- products from billed lines (latest bill wins for price/GST; most common packing)
const prodMap = new Map<string, any>();
for (const inv of invoices) {
  for (const l of inv.lines) {
    if (!l.name || l.name === 'SALES RETURN' || !/[A-Z]/.test(l.name)) continue;
    const p = prodMap.get(l.name) ?? { name: l.name, packings: {} as Record<string, number>, hsn: null, gst: null, mrp: null, rate: null, first: inv.date, last: inv.date, lines: 0, batches: new Set<string>(), gstHistory: [] as string[] };
    const pk = String(l.packing ?? '').replace(/^(\d+)M$/, '$1ML').trim();
    if (pk) p.packings[pk] = (p.packings[pk] ?? 0) + 1;
    if (l.hsn) p.hsn = l.hsn;
    const igst = (inv.gst_line ?? '').startsWith('IGST');
    const g = igst ? l.tax1 : (l.tax1 ?? 0) + (l.tax2 ?? 0);
    if (g !== null && g !== undefined) { if (p.gst !== g) p.gstHistory.push(`${g}% from ${inv.date}`); p.gst = g; }
    if (inv.type === 'GST INVOICE') { p.mrp = l.mrp ?? p.mrp; p.rate = l.rate ?? p.rate; }
    p.last = inv.date; p.lines++; if (l.batch) p.batches.add(l.batch);
    prodMap.set(l.name, p);
  }
}
const products = [...prodMap.values()].map((p) => ({ ...p, packing: Object.entries(p.packings as Record<string, number>).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null, batches: p.batches.size }));

// ---------------- visual-only products (brands with visuals but never billed)
const visualOnly = new Map<string, number[]>();
for (const [gid, v] of Object.entries<any>(vmap.groups)) if (v.new) visualOnly.set(v.brand.split(' / ')[0], [...(visualOnly.get(v.brand.split(' / ')[0]) ?? []), Number(gid)]);

// ---------------- parties: merge by GSTIN, else by cleaned name
const clean = (s: string) => s.toUpperCase().replace(/^M\/S\.?\s+/, '').replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const partyGroups = new Map<string, any>();
const warnings: string[] = [];
for (const inv of invoices) {
  const p = inv.party;
  if (!p?.name) { warnings.push(`Bill ${inv.no} (${inv.date}, Rs ${inv.totals['GRAND TOTAL']}) has no readable party name: ${inv.file}`); continue; }
  const key = p.gstin ? `G:${p.gstin}` : `N:${clean(p.name)}`;
  const e = partyGroups.get(key) ?? { names: new Map<string, number>(), gstin: p.gstin ?? null, phone: null, dl: null, address: null, state: null, kinds: new Set<string>(), bills: 0, total: 0, last: null, series: new Map<string, number>() };
  e.names.set(p.name, (e.names.get(p.name) ?? 0) + 1);
  for (const k of ['phone', 'dl', 'state'] as const) if (p[k]) e[k] = p[k];
  if (p.address?.length) e.address = p.address.join('\n');
  e.kinds.add(inv.type === 'DEBIT NOTE' && p.state !== '23' ? 'supplier' : 'customer');
  e.bills++; e.total += inv.totals['GRAND TOTAL'] ?? 0; e.last = inv.date;
  const ser = String(inv.no ?? '').replace(/\d+$/, ''); e.series.set(ser, (e.series.get(ser) ?? 0) + 1);
  partyGroups.set(key, e);
}
// a name-only group whose cleaned name matches a GSTIN group is merged into it (flagged)
for (const [k, e] of [...partyGroups]) {
  if (!k.startsWith('N:')) continue;
  const target = [...partyGroups.entries()].find(([k2, e2]) => k2.startsWith('G:') && [...e2.names.keys()].some((n: string) => clean(n) === k.slice(2)));
  if (target) { for (const [n, c] of e.names) target[1].names.set(n, (target[1].names.get(n) ?? 0) + c); target[1].bills += e.bills; target[1].total += e.total; warnings.push(`Merged "${[...e.names.keys()][0]}" (no GSTIN) into the party with GSTIN ${target[1].gstin}. Please confirm.`); partyGroups.delete(k); }
}
const parties = [...partyGroups.values()].map((e) => {
  const names = [...e.names.entries()].sort((a: any, b: any) => b[1] - a[1]);
  const name = clean(names.sort((a: any, b: any) => b[0].length - a[0].length)[0][0]);
  if (e.names.size > 1) warnings.push(`Party "${name}" was printed with ${e.names.size} spellings: ${[...e.names.keys()].join(' | ')}`);
  const series = [...e.series.entries()].sort((a: any, b: any) => b[1] - a[1])[0]?.[0];
  return { name, gstin: e.gstin, phone: e.phone, dl: e.dl, address: e.address, state: e.state ?? (e.gstin ? e.gstin.slice(0, 2) : null), kind: e.kinds.size > 1 ? 'both' : [...e.kinds][0], bills: e.bills, total: Math.round(e.total), last: e.last, series: series === 'S-' ? 'S' : series === 'R-' ? 'R' : null };
});
// same name under different GSTINs: keep both, label them, flag for the owner
for (const [nm, list] of Object.entries(Object.groupBy(parties, (p) => p.name)) as [string, typeof parties][]) {
  if ((list?.length ?? 0) < 2) continue;
  warnings.push(`"${nm}" appears with ${list!.length} different GSTINs (${list!.map((p) => p.gstin ?? 'none').join(', ')}): kept separately, please confirm which is current`);
  for (const p of list!) p.name = `${nm} (${p.gstin ? 'GSTIN …' + p.gstin.slice(-5) : 'no GSTIN'})`;
}
// near-duplicates without GSTIN
for (const a of parties) for (const b of parties) if (a.name < b.name && (a.name.includes(b.name) || b.name.includes(a.name))) warnings.push(`Possible duplicate parties: "${a.name}" and "${b.name}" (not merged)`);

// ---------------- numbering: last bill numbers seen per series and financial year
const fyOf = (d: string) => { const y = +d.slice(6, 10), m = +d.slice(3, 5); const s = m >= 4 ? y : y - 1; return `${s}-${String((s + 1) % 100).padStart(2, '0')}`; };
const lastNo = new Map<string, number>();
for (const inv of invoices) { const m = String(inv.no ?? '').match(/^([A-Z]+)-?(\d+)$/); if (!m) continue; const k = `${m[1]}|${fyOf(inv.date)}`; lastNo.set(k, Math.max(lastNo.get(k) ?? 0, +m[2])); }

// ---------------- images
const enhByGroup = new Map(enh.map((e) => [e.group, e]));
const productImages: { product: string; group: number; primary: boolean; review?: string }[] = [];
for (const [gid, v] of Object.entries<any>(vmap.groups)) for (const pn of v.products ?? []) productImages.push({ product: pn, group: Number(gid), primary: !v.secondary, review: v.review });
const matched = new Set(productImages.map((x) => x.product));
const billedNoImage = products.filter((p) => !matched.has(p.name)).map((p) => p.name);

// ---------------- report
const yearTotals = new Map<string, { n: number; t: number }>();
for (const inv of invoices) { if (inv.type !== 'GST INVOICE') continue; const fy = fyOf(inv.date); const e = yearTotals.get(fy) ?? { n: 0, t: 0 }; e.n++; e.t += inv.totals['GRAND TOTAL'] ?? 0; yearTotals.set(fy, e); }
const L: string[] = [];
L.push('# PRIDE MEDICARE: migration report (DRY RUN)', '', `Generated ${new Date().toISOString()} from read-only copies. Nothing has been imported.`, '');
L.push('## Sources used', '', `- Bill PDFs printed by Marg ERP Nano: ${norm.invoices.length} documents (${invoices.length} with a readable date), ${norm.invoices.reduce((a: number, i: any) => a + i.lines.length, 0)} item lines`,
  `- Business profile: taken from the header printed on those bills`, `- Product visuals: ${groups.reduce((a, g) => a + g.members.length, 0)} image files -> ${groups.length} unique visuals (duplicates removed)`,
  '- NOT used: the Marg database tables (.a02-.a06/.cdx). They are encrypted by Marg; they were not decrypted.', '');
L.push('## Business profile (will appear on bills)', '', '```', JSON.stringify({ ...business, bank: { ...business.bank, account: business.bank.account.replace(/\d(?=\d{4})/g, '•') } }, null, 1), '```', '');
L.push(`## Products: ${products.length} billed + ${visualOnly.size} visual-only`, '', '| Product | Packing | HSN | GST now | Last MRP | Last rate | Bill lines | Batches seen | GST history | Visual |', '|---|---|---|---|---|---|---|---|---|---|');
for (const p of products.sort((a, b) => a.name.localeCompare(b.name))) {
  const im = productImages.filter((x) => x.product === p.name).map((x) => `G${x.group}${x.primary ? '' : '*'}${x.review ? ' (check)' : ''}`).join(', ');
  L.push(`| ${p.name} | ${p.packing ?? ''} | ${p.hsn ?? ''} | ${p.gst ?? ''}% | ${p.mrp ?? ''} | ${p.rate ?? ''} | ${p.lines} | ${p.batches} | ${p.gstHistory.join('; ')} | ${im || '**none**'} |`);
}
L.push('', '`*` = additional visual. Prices are the last values printed on a sales bill; confirm current rates before go-live.', '');
L.push('### Visual-only brands (no bill found, need HSN / GST / rates)', '', ...[...visualOnly.entries()].map(([b, gs]) => `- ${b} (${gs.map((g) => 'G' + g).join(', ')})`), '');
L.push('## Image catalogue', '', `- Image files found: ${groups.reduce((a, g) => a + g.members.length, 0)} (54 in "products photot" incl. 1 video, 54 in "pride pictures" incl. 2 videos)`,
  `- Unique visuals: ${groups.length} (product visuals: ${groups.length - Object.keys(vmap.not_products).length}; not products: ${Object.values(vmap.not_products).join(', ')})`,
  `- Duplicate files removed: ${groups.reduce((a, g) => a + g.members.length - 1, 0)}`,
  `- Billed products with a visual: ${products.length - billedNoImage.length} of ${products.length}`, `- Billed products with NO visual: ${billedNoImage.join(', ')}`,
  `- Low-resolution originals (verify sharpness): ${enh.filter((e) => e.low_res).map((e) => 'G' + e.group).join(', ')}`,
  `- Matches needing confirmation: ${Object.entries<any>(vmap.groups).filter(([, v]) => v.review).map(([g, v]) => `G${g} ${v.brand}: ${v.review}`).join('; ')}`,
  '- Videos (3) are kept as originals and not shown in the catalogue yet.', '');
L.push('## Categories (from the iPad album screenshot, exact names)', '', ...vmap.categories_from_screenshot.map((c: string) => `- ${c}`), '',
  `Only the **Gynae** album contents are visible (${vmap.gynae_album_groups.length} images). Products in the other albums must be confirmed by the owner.`, '');
L.push(`## Parties: ${parties.length}`, '', '| Name | Type | GSTIN | Phone | DL | Bills | Billed total | Last bill | Series |', '|---|---|---|---|---|---|---|---|---|');
for (const p of parties.sort((a, b) => b.bills - a.bills)) L.push(`| ${p.name} | ${p.kind} | ${p.gstin ?? ''} | ${p.phone ?? ''} | ${p.dl ?? ''} | ${p.bills} | ${p.total} | ${p.last} | ${p.series ?? ''} |`);
L.push('', '## Bill numbering seen (last number per series and year)', '', ...[...lastNo.entries()].sort().map(([k, n]) => `- ${k.replace('|', ' in FY ')}: last ${n}`), '');
L.push('## Sales on bills found, by financial year (from the PDFs that exist, not necessarily every bill)', '', ...[...yearTotals.entries()].sort().map(([fy, e]) => `- FY ${fy}: ${e.n} bills, Rs ${Math.round(e.t).toLocaleString('en-IN')}`), '');
L.push('## What is NOT migrated yet (and why)', '',
  '- **Opening stock and batches**: needs the current batch-wise stock from Marg (Stock > Batch-wise stock report, export to Excel) on the go-live date.',
  '- **Opening balances of customers and suppliers**: needs Marg\'s outstanding / trial balance export on the go-live date. Bills alone cannot give the true balance (receipts are not in the PDFs).',
  '- **Historical bills as accounting entries**: kept as reference only. Posting 4 years of bills without the matching receipts would create wrong outstanding figures.',
  '- **Purchase details**: the folders contain monthly purchase summaries only, not item-wise supplier bills.', '');
L.push('## Warnings to review', '', ...warnings.map((w) => `- ${w}`), '');
fs.mkdirSync(P('migration'), { recursive: true });
fs.writeFileSync(P('migration', 'report.md'), L.join('\n'));
fs.writeFileSync(P('migration', 'plan.json'), JSON.stringify({ products, visualOnly: [...visualOnly.entries()], parties, lastNo: [...lastNo.entries()], productImages, warnings }, null, 1));
console.log(`Dry run: ${products.length} products, ${visualOnly.size} visual-only brands, ${parties.length} parties, ${warnings.length} warnings -> _private/migration/report.md`);

if (!commit) process.exit(0);

// ================================================================ COMMIT (only with --commit)
const { openDb } = await import('../db/index.ts');
const { ensureSystemData } = await import('../services/setup.ts');
const db = await openDb();
await ensureSystemData(db);
const has = (await db.query('SELECT (SELECT count(*) FROM products)+(SELECT count(*) FROM parties) n'))[0].n;
if (Number(has) > 0) { console.error('Refusing: this database already has products or parties. Migration only runs into an empty database.'); process.exit(1); }
await db.tx(async (q) => {
  await q.query(`UPDATE settings SET value=$1 WHERE key='business'`, [JSON.stringify({ legalName: '', city: 'Bhopal', pincode: '', pan: '', ...business })]);
  const catId = new Map<string, number>();
  for (const [i, c] of vmap.categories_from_screenshot.entries()) catId.set(c, (await q.query("INSERT INTO categories(name,kind,sort,note) VALUES ($1,'speciality',$2,$3) RETURNING id", [c, i, c === 'Gynae' ? 'From the iPad album screenshot' : 'Album seen in the screenshot; products to be confirmed']))[0].id);
  const pid = new Map<string, number>();
  for (const p of products) {
    pid.set(p.name, (await q.query("INSERT INTO products(name,packing,hsn,gst_rate,mrp,sale_rate,company,source,notes) VALUES ($1,$2,$3,$4,$5,$6,NULL,'marg-bills',$7) RETURNING id",
      [p.name, p.packing, p.hsn, p.gst ?? 0, p.mrp, p.rate, `From ${p.lines} bill lines (${p.first} to ${p.last}). Confirm current rate and GST.`]))[0].id);
  }
  for (const [brand] of visualOnly) pid.set(brand, (await q.query("INSERT INTO products(name,source,notes,active) VALUES ($1,'visual-aid','Visual only: add packing, HSN, GST and rates before billing',true) RETURNING id", [brand]))[0].id);
  const fileIds = new Map<number, { enh: number; orig: number }>();
  for (const g of groups) {
    if (vmap.not_products[String(g.group)]) continue;
    const e = enhByGroup.get(g.group); const eb = fs.readFileSync(P('catalogue', 'enhanced', e.file)); const ob = fs.readFileSync(g.best);
    const fe = (await q.query("INSERT INTO files(sha256,name,mime,size,width,height,data) VALUES ($1,$2,'image/jpeg',$3,1600,1200,$4) RETURNING id", [createHash('sha256').update(eb).digest('hex'), `G${g.group}-enhanced.jpg`, eb.length, eb]))[0].id;
    const fo = (await q.query("INSERT INTO files(sha256,name,mime,size,data) VALUES ($1,$2,'image/jpeg',$3,$4) RETURNING id", [createHash('sha256').update(ob).digest('hex'), path.basename(g.best), ob.length, ob]))[0].id;
    fileIds.set(g.group, { enh: fe, orig: fo });
  }
  for (const pi of productImages) {
    const id = pid.get(pi.product); const f = fileIds.get(pi.group); if (!id || !f) continue;
    await q.query('INSERT INTO product_images(product_id,file_id,original_file_id,original_name,source,status,note,sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [id, f.enh, f.orig, `G${pi.group}`, 'photo-folders', pi.review ? 'review' : 'ok', pi.review ?? null, pi.primary ? 0 : 1]);
    if (pi.primary) await q.query('UPDATE products SET image_file_id=$2 WHERE id=$1 AND image_file_id IS NULL', [id, f.enh]);
  }
  for (const [brand, gs] of visualOnly) { const id = pid.get(brand)!; for (const [i, g] of gs.entries()) { const f = fileIds.get(g)!; await q.query("INSERT INTO product_images(product_id,file_id,original_file_id,original_name,source,status,sort) VALUES ($1,$2,$3,$4,'photo-folders','ok',$5)", [id, f.enh, f.orig, `G${g}`, i]); if (i === 0) await q.query('UPDATE products SET image_file_id=$2 WHERE id=$1', [id, f.enh]); } }
  // Gynae album membership (the only album whose contents are visible)
  const gyn = catId.get('Gynae')!;
  for (const g of vmap.gynae_album_groups as number[]) for (const pn of vmap.groups[String(g)]?.products ?? []) if (pid.get(pn)) await q.query('INSERT INTO product_categories VALUES ($1,$2) ON CONFLICT DO NOTHING', [pid.get(pn), gyn]);
  for (const g of vmap.gynae_album_groups as number[]) { const v = vmap.groups[String(g)]; if (v?.new && pid.get(v.brand.split(' / ')[0])) await q.query('INSERT INTO product_categories VALUES ($1,$2) ON CONFLICT DO NOTHING', [pid.get(v.brand.split(' / ')[0]), gyn]); }
  for (const p of parties) {
    await q.query("INSERT INTO parties(kind,name,address,state_code,phone,gstin,dl_no,default_series,source,notes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'marg-bills',$9)",
      [p.kind, p.name, p.address, p.state, p.phone, p.gstin, p.dl, p.series, `${p.bills} bills found (last ${p.last}). Opening balance to be set from Marg on go-live.`]);
  }
  await q.query("INSERT INTO audit_log(action,entity,details) VALUES ('migration','database',$1)", [JSON.stringify({ products: products.length, parties: parties.length, images: fileIds.size })]);
});
console.log('Committed. Business profile, categories, products, images and parties imported. Opening stock and balances still need Marg exports.');
await db.close();
