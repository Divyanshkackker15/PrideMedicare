import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { motion } from 'motion/react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, Boxes, CalendarClock, ClipboardList, IndianRupee, Plus, ReceiptText, TrendingUp, Truck, Wallet, Zap } from 'lucide-react';
import { api } from '../lib/api';
import { ago, compact, dmy, exp, qty, rs } from '../lib/format';
import { Button, Card, Chip, Empty, ErrorBox, Skeleton, Stat, cx } from '../components/ui';
import { useMe } from '../components/Shell';

export default function Dashboard() {
  const nav = useNavigate();
  const { me } = useMe();
  const { data: d, error, refetch, isLoading } = useQuery({ queryKey: ['dashboard'], queryFn: () => api('/dashboard'), refetchInterval: 60_000 });
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  if (error) return <ErrorBox error={error} retry={refetch} />;
  const col = d?.collections ?? {};
  const bank = Object.entries(col).filter(([k]) => k !== 'cash').reduce((a, [, v]) => a + Number(v), 0);

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
        <div>
          <div className="text-muted text-sm">{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</div>
          <h1 className="text-3xl md:text-4xl font-semibold tracking-tight mt-1">{greet}, <span className="bg-gradient-to-r from-accent to-accent2 bg-clip-text text-transparent">{me.name.split(' ')[0]}</span></h1>
        </div>
        <div className="flex gap-2">
          <Button variant="primary" size="lg" onClick={() => nav('/order')}><Plus size={18} />New order</Button>
          <Button size="lg" onClick={() => nav('/purchases/new')}><Truck size={18} />Purchase</Button>
        </div>
      </div>

      {isLoading ? <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">{Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} h={104} />)}</div> : (
        <motion.div initial="h" animate="s" variants={{ s: { transition: { staggerChildren: 0.04 } } }} className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            <Stat key="a" label="Today's sales" value={rs(d.todaySales.s)} sub={`${d.todaySales.n} bill(s) · month ${compact(d.monthSales.s)}`} icon={<ReceiptText size={16} />} tone="accent" onClick={() => nav('/bills')} />,
            <Stat key="b" label="Today's purchases" value={rs(d.todayPurch.s)} sub={`${d.todayPurch.n} bill(s) · month ${compact(d.monthPurch.s)}`} icon={<Truck size={16} />} onClick={() => nav('/purchases')} />,
            <Stat key="c" label="Cash received today" value={rs(col.cash ?? 0)} sub={`Bank / UPI ${rs(bank)}`} icon={<IndianRupee size={16} />} tone="ok" onClick={() => nav('/money')} />,
            <Stat key="d" label="Profit this month" value={rs(d.profit.month.grossProfit)} sub={`${d.profit.month.margin}% margin on ${compact(d.profit.month.sales)}`} icon={<TrendingUp size={16} />} tone={Number(d.profit.month.grossProfit) >= 0 ? 'ok' : 'bad'} onClick={() => nav('/reports')} />,
            <Stat key="e" label="Customers owe you" value={rs(d.receivable)} sub={d.overLimit.length ? `${d.overLimit.length} over credit limit` : 'Receivable'} icon={<ArrowDownLeft size={16} />} tone="warn" onClick={() => nav('/outstanding')} />,
            <Stat key="f" label="You owe suppliers" value={rs(d.payable)} sub="Payable" icon={<ArrowUpRight size={16} />} onClick={() => nav('/outstanding?kind=supplier')} />,
            <Stat key="g" label="Stock value" value={compact(d.stockValue)} sub={`${d.productCount} products at cost${d.uncostedStock ? ` · ${d.uncostedStock} without cost` : ''}`} icon={<Boxes size={16} />} onClick={() => nav('/stock')} />,
            <Stat key="h" label="Needs attention" value={`${d.lowStock.length + d.nearExpiryCount + d.expiredCount}`} sub={`${d.lowStock.length} low · ${d.nearExpiryCount} near expiry · ${d.expiredCount} expired`} icon={<AlertTriangle size={16} />} tone={d.expiredCount ? 'bad' : d.lowStock.length || d.nearExpiryCount ? 'warn' : 'ok'} onClick={() => nav('/stock?tab=alerts')} />,
          ].map((n, i) => <motion.div key={i} variants={{ h: { opacity: 0, y: 8 }, s: { opacity: 1, y: 0 } }}>{n}</motion.div>)}
        </motion.div>
      )}

      {d && (
        <div className="grid xl:grid-cols-3 gap-4 mt-4">
          <Card className="p-4 xl:col-span-2">
            <div className="flex items-center justify-between mb-2"><div className="font-semibold">Sales and purchases · last 30 days</div><div className="text-xs text-muted">FY sales {compact(d.fySales.s)}</div></div>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={d.trend.map((t: any) => ({ day: t.day.slice(8, 10) + '/' + t.day.slice(5, 7), sales: Number(t.sales), purchases: Number(t.purchases) }))} margin={{ left: 0, right: 8, top: 8 }}>
                  <defs>
                    <linearGradient id="gs" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--accent)" stopOpacity={0.45} /><stop offset="100%" stopColor="var(--accent)" stopOpacity={0} /></linearGradient>
                    <linearGradient id="gp" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--accent2)" stopOpacity={0.3} /><stop offset="100%" stopColor="var(--accent2)" stopOpacity={0} /></linearGradient>
                  </defs>
                  <CartesianGrid stroke="var(--line)" vertical={false} />
                  <XAxis dataKey="day" tick={{ fill: 'var(--faint)', fontSize: 11 }} tickLine={false} axisLine={false} interval={4} />
                  <YAxis tick={{ fill: 'var(--faint)', fontSize: 11 }} tickLine={false} axisLine={false} width={52} tickFormatter={(v) => compact(v).replace('₹', '')} />
                  <Tooltip contentStyle={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12, color: 'var(--ink)' }} formatter={(v: any, n: any) => [rs(v), n === 'sales' ? 'Sales' : 'Purchases']} />
                  <Area type="monotone" dataKey="purchases" stroke="var(--accent2)" strokeWidth={2} fill="url(#gp)" />
                  <Area type="monotone" dataKey="sales" stroke="var(--accent)" strokeWidth={2.5} fill="url(#gs)" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <Card className="p-4">
            <div className="flex items-center justify-between mb-3"><div className="font-semibold flex items-center gap-2"><ClipboardList size={17} className="text-accent" />Pending orders</div><button className="text-xs text-accent min-h-8" onClick={() => nav('/orders')}>All orders</button></div>
            {d.pendingOrders.length === 0 ? <Empty title="No pending orders" text="Orders taken on the phone or iPad appear here." /> : (
              <div className="space-y-1.5 max-h-72 overflow-y-auto">
                {d.pendingOrders.map((o: any) => (
                  <button key={o.id} onClick={() => nav(`/order/${o.id}`)} className="w-full text-left rounded-xl px-3 py-2.5 bg-surface2/60 hover:bg-surface2 flex items-center justify-between min-h-14">
                    <div className="min-w-0"><div className="font-medium truncate">{o.party_name ?? 'Customer not chosen'}</div><div className="text-xs text-muted">{o.number} · {o.items} item(s) · {ago(o.updated_at)}</div></div>
                    <Chip tone={o.status === 'confirmed' ? 'accent' : undefined}>{o.status}</Chip>
                  </button>
                ))}
              </div>
            )}
          </Card>

          <AlertList title="Low stock" icon={<Zap size={17} className="text-warn" />} empty="Every product is above its minimum." rows={d.lowStock} onRow={(r: any) => nav(`/products/${r.id}`)}
            render={(r: any) => <><span className="truncate">{r.name}</span><span className="num text-warn">{qty(r.sellable)} / min {qty(r.min)}</span></>} />
          <AlertList title="Near expiry" icon={<CalendarClock size={17} className="text-warn" />} empty="Nothing expires soon." rows={d.nearExpiry} onRow={(r: any) => nav(`/products/${r.product_id}`)}
            render={(r: any) => <><span className="truncate">{r.name} <span className="text-faint">{r.batch_no}</span></span><span className="num text-warn">{exp(r.expiry)} · {qty(r.stock)}</span></>} />
          <AlertList title="Expired stock (cannot be sold)" icon={<AlertTriangle size={17} className="text-bad" />} empty="No expired stock on hand." rows={d.expired} onRow={(r: any) => nav(`/products/${r.product_id}`)}
            render={(r: any) => <><span className="truncate">{r.name} <span className="text-faint">{r.batch_no}</span></span><span className="num text-bad">{exp(r.expiry)} · {qty(r.stock)}</span></>} />

          <Card className="p-4">
            <div className="font-semibold mb-3 flex items-center gap-2"><TrendingUp size={17} className="text-ok" />Fast moving · 30 days</div>
            {d.fastMoving.length === 0 ? <div className="text-sm text-muted">No sales in the last 30 days.</div> : d.fastMoving.map((r: any) => (
              <div key={r.id} className="flex justify-between text-sm py-1.5 border-b border-line/50 last:border-0"><span className="truncate">{r.name}</span><span className="num text-muted">{qty(r.sold_qty)} sold</span></div>
            ))}
            {d.deadStock.length > 0 && <><div className="font-semibold mt-4 mb-2 text-sm">No sale in 30 days (money stuck)</div>{d.deadStock.slice(0, 4).map((r: any) => <div key={r.id} className="flex justify-between text-sm py-1"><span className="truncate text-muted">{r.name}</span><span className="num">{rs(r.stock_value)}</span></div>)}</>}
          </Card>
          <Card className="p-4">
            <div className="flex items-center justify-between mb-3"><div className="font-semibold">Recent bills</div><button className="text-xs text-accent min-h-8" onClick={() => nav('/bills')}>All bills</button></div>
            {d.recentInvoices.length === 0 ? <div className="text-sm text-muted">No bills yet.</div> : d.recentInvoices.map((v: any) => (
              <button key={v.id} onClick={() => nav(`/bills/${v.id}`)} className="w-full flex justify-between text-sm py-2 border-b border-line/50 last:border-0 hover:text-accent min-h-10">
                <span className="truncate text-left">{v.doc_no} · {v.party_name}</span><span className={cx('num', v.status === 'cancelled' && 'line-through text-faint')}>{rs(v.total)}</span>
              </button>
            ))}
          </Card>
          <Card className="p-4">
            <div className="flex items-center justify-between mb-3"><div className="font-semibold flex items-center gap-2"><Wallet size={17} className="text-accent" />Recent payments</div><button className="text-xs text-accent min-h-8" onClick={() => nav('/money')}>Receipts</button></div>
            {d.recentPayments.length === 0 ? <div className="text-sm text-muted">No payments recorded yet.</div> : d.recentPayments.map((v: any) => (
              <div key={v.id} className="flex justify-between text-sm py-2 border-b border-line/50 last:border-0"><span className="truncate">{v.vtype === 'receipt' ? '↓' : '↑'} {v.party_name} <span className="text-faint">{dmy(v.date)}</span></span><span className={cx('num', v.vtype === 'receipt' ? 'text-ok' : '')}>{rs(v.total)}</span></div>
            ))}
            {d.overLimit.length > 0 && <div className="mt-3 text-xs text-warn">Over credit limit: {d.overLimit.map((p: any) => p.name).join(', ')}</div>}
          </Card>
        </div>
      )}
      {d && Number(d.profit.uncostedLines) > 0 && <div className="mt-4 text-xs text-faint">Profit excludes {d.profit.uncostedLines} sold line(s) whose purchase cost is not known yet. {d.profit.costing}</div>}
      {d?.profit.month.expenseNote && <div className="mt-1 text-xs text-faint">{d.profit.month.expenseNote}</div>}
    </div>
  );
}

function AlertList({ title, icon, rows, render, empty, onRow }: any) {
  return (
    <Card className="p-4">
      <div className="font-semibold mb-3 flex items-center gap-2">{icon}{title} <span className="text-faint text-sm font-normal">{rows.length || ''}</span></div>
      {rows.length === 0 ? <div className="text-sm text-muted">{empty}</div> : (
        <div className="max-h-60 overflow-y-auto">{rows.map((r: any, i: number) => <button key={i} onClick={() => onRow(r)} className="w-full flex justify-between gap-3 text-sm py-2 border-b border-line/50 last:border-0 hover:text-accent min-h-10 text-left">{render(r)}</button>)}</div>
      )}
    </Card>
  );
}
