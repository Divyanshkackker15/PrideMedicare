import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { motion } from 'motion/react';
import { BarChart3, Boxes, ClipboardList, CloudOff, FileText, HeartHandshake, Home, IndianRupee, Landmark, LogOut, Menu, Moon, Package, Plus, ReceiptText, Settings, ShoppingCart, Sun, Truck, Users, Wallet, X } from 'lucide-react';
import { api } from '../lib/api';
import { localDrafts, syncAll } from '../lib/drafts';
import { cx } from './ui';

export interface Me { id: number; username: string; name: string; role: 'owner' | 'staff' | 'viewer'; mustChangePassword: boolean }
export const MeCtx = createContext<{ me: Me; business: string; refresh: () => void }>(null as any);
export const useMe = () => useContext(MeCtx);
export const canWrite = (me: Me) => me.role !== 'viewer';

const NAV: { to: string; label: string; icon: any; group?: string; owner?: boolean }[] = [
  { to: '/', label: 'Dashboard', icon: Home },
  { to: '/order', label: 'Quick Order', icon: ClipboardList },
  { to: '/bills', label: 'Sales Bills', icon: ReceiptText },
  { to: '/orders', label: 'Orders', icon: ShoppingCart },
  { to: '/products', label: 'Products', icon: Package, group: 'Stock' },
  { to: '/stock', label: 'Stock & Expiry', icon: Boxes },
  { to: '/purchases', label: 'Purchases', icon: Truck },
  { to: '/parties', label: 'Customers & Suppliers', icon: Users, group: 'Money' },
  { to: '/outstanding', label: 'Outstanding', icon: Wallet },
  { to: '/money', label: 'Receipts & Payments', icon: IndianRupee },
  { to: '/accounts', label: 'Accounts', icon: Landmark },
  { to: '/gst', label: 'GST', icon: FileText, group: 'Reports' },
  { to: '/reports', label: 'Reports & Profit', icon: BarChart3 },
  { to: '/settings', label: 'Settings', icon: Settings },
];
const TABS = [
  { to: '/', label: 'Home', icon: Home }, { to: '/bills', label: 'Bills', icon: ReceiptText }, { to: '/order', label: 'Order', icon: Plus, primary: true },
  { to: '/stock', label: 'Stock', icon: Boxes }, { to: '/parties', label: 'Parties', icon: Users },
];

export function useTheme() {
  const [t, setT] = useState(() => document.documentElement.dataset.theme ?? 'dark');
  const toggle = () => { const n = t === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = n; localStorage.setItem('pm-theme', n); setT(n);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', n === 'dark' ? '#0a1020' : '#f4f6fb'); };
  return { theme: t, toggle };
}

function Brand() {
  return (
    <div className="flex items-center gap-2.5">
      <div className="relative w-9 h-9 rounded-xl grid place-items-center bg-gradient-to-br from-accent to-accent2 shadow-[0_8px_24px_-8px] shadow-accent/60">
        <svg viewBox="0 0 24 24" className="w-5 h-5 text-white" aria-hidden><path fill="currentColor" d="M9.5 3h5v6.5H21v5h-6.5V21h-5v-6.5H3v-5h6.5z" /></svg>
      </div>
      <div className="leading-none">
        <div className="font-semibold tracking-[0.14em] text-[13px]">PRIDE</div>
        <div className="text-[10px] tracking-[0.32em] text-muted mt-1">MEDICARE</div>
      </div>
    </div>
  );
}

export function Footer() {
  return (
    <footer className="mt-14 mb-24 md:mb-6 text-center no-print">
      <div className="mx-auto max-w-xl px-6">
        <div className="mx-auto mb-3 w-10 h-10 rounded-full grid place-items-center bg-surface2 border border-line text-accent"><HeartHandshake size={18} /></div>
        <p className="text-sm text-muted leading-relaxed">
          For Papa — you taught me everything I know, one patient lesson at a time.<br className="hidden sm:block" />
          This one is my thank-you, built line by line for you.
        </p>
        <p className="mt-2 text-xs text-faint tracking-wide">Made with love by your son, <span className="text-ink font-medium">Divyansh Kackker</span></p>
      </div>
    </footer>
  );
}

export function Shell({ me, business, onSignOut }: { me: Me; business: string; onSignOut: () => void }) {
  const loc = useLocation();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const [pending, setPending] = useState(localDrafts().filter((d) => d.queued).length);
  const { theme, toggle } = useTheme();
  useEffect(() => setOpen(false), [loc.pathname]);
  useEffect(() => {
    const on = () => { setOnline(true); syncAll(); }, off = () => setOnline(false), dr = () => setPending(localDrafts().filter((d) => d.queued).length);
    window.addEventListener('online', on); window.addEventListener('offline', off); window.addEventListener('pm:drafts', dr);
    syncAll();
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); window.removeEventListener('pm:drafts', dr); };
  }, []);
  const signOut = async () => { await api('/auth/logout', { method: 'POST' }).catch(() => {}); onSignOut(); };
  const items = NAV.filter((n) => !n.owner || me.role === 'owner');

  const side = (
    <nav className="flex flex-col gap-0.5" aria-label="Main">
      {items.map((n) => (
        <div key={n.to}>
          {n.group && <div className="px-3 pt-4 pb-1.5 text-[10px] font-semibold tracking-[0.18em] uppercase text-faint">{n.group}</div>}
          <NavLink to={n.to} end={n.to === '/'} className={({ isActive }) => cx('group relative flex items-center gap-3 px-3 min-h-11 rounded-xl text-[14px] font-medium transition-colors', isActive ? 'text-ink' : 'text-muted hover:text-ink hover:bg-surface2/60')}>
            {({ isActive }) => (<>
              {isActive && <motion.span layoutId="nav-active" className="absolute inset-0 rounded-xl bg-surface2 border border-line" transition={{ type: 'spring', damping: 30, stiffness: 380 }} />}
              <n.icon size={18} className={cx('relative', isActive && 'text-accent')} /><span className="relative">{n.label}</span>
            </>)}
          </NavLink>
        </div>
      ))}
    </nav>
  );

  return (
    <MeCtx.Provider value={{ me, business, refresh: () => {} }}>
      <div className="ambient min-h-dvh">
        {/* desktop sidebar */}
        <aside className="hidden lg:flex fixed inset-y-0 left-0 w-64 flex-col border-r border-line bg-bg2/70 backdrop-blur-xl z-30 no-print">
          <div className="px-5 py-5"><Brand /></div>
          <div className="px-3"><button onClick={() => nav('/order')} className="btn btn-primary w-full btn-lg"><Plus size={20} />New order</button></div>
          <div className="flex-1 overflow-y-auto px-3 py-2">{side}</div>
          <div className="p-3 border-t border-line flex items-center gap-2">
            <div className="w-9 h-9 rounded-full bg-surface2 grid place-items-center font-semibold text-sm">{me.name.slice(0, 1).toUpperCase()}</div>
            <div className="flex-1 min-w-0"><div className="text-sm font-medium truncate">{me.name}</div><div className="text-[11px] text-faint capitalize">{me.role}</div></div>
            <button className="btn btn-ghost !min-h-10 !px-2.5" onClick={toggle} aria-label="Switch light or dark">{theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}</button>
            <button className="btn btn-ghost !min-h-10 !px-2.5" onClick={signOut} aria-label="Sign out"><LogOut size={17} /></button>
          </div>
        </aside>

        {/* top bar (tablet / phone) */}
        <header className="lg:hidden sticky top-0 z-40 glass border-b border-line pt-safe no-print">
          <div className="flex items-center justify-between px-4 h-14">
            <button className="btn btn-ghost !min-h-10 !px-2.5" onClick={() => setOpen(true)} aria-label="Open menu" aria-expanded={open}><Menu size={20} /></button>
            <Brand />
            <button className="btn btn-ghost !min-h-10 !px-2.5" onClick={toggle} aria-label="Switch light or dark">{theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}</button>
          </div>
        </header>
        {open && (
          <div className="lg:hidden fixed inset-0 z-[60]">
            <div className="absolute inset-0 bg-black/50" onClick={() => setOpen(false)} />
            <motion.div initial={{ x: -300 }} animate={{ x: 0 }} transition={{ type: 'spring', damping: 30, stiffness: 330 }} className="absolute inset-y-0 left-0 w-[290px] bg-bg2 border-r border-line flex flex-col pt-safe">
              <div className="flex items-center justify-between px-4 h-16"><Brand /><button className="btn btn-ghost !min-h-10 !px-2.5" onClick={() => setOpen(false)} aria-label="Close menu"><X size={18} /></button></div>
              <div className="flex-1 overflow-y-auto px-3">{side}</div>
              <div className="p-3 border-t border-line flex items-center gap-2 pb-safe">
                <div className="flex-1 min-w-0"><div className="text-sm font-medium truncate">{me.name}</div><div className="text-[11px] text-faint capitalize">{me.role}</div></div>
                <button className="btn btn-ghost" onClick={signOut}><LogOut size={16} />Sign out</button>
              </div>
            </motion.div>
          </div>
        )}

        {(!online || pending > 0) && (
          <div className="lg:pl-64 sticky top-14 lg:top-0 z-30 no-print">
            <div className={cx('mx-4 mt-3 lg:mx-8 card px-4 py-2.5 text-sm flex items-center gap-2', !online ? 'border-warn/50' : 'border-accent/40')}>
              <CloudOff size={16} className={!online ? 'text-warn' : 'text-accent'} />
              {!online ? 'You are offline. Orders are kept on this device and sent when the internet returns. Bills need a connection.' : `${pending} order(s) saved on this device while offline, sending now…`}
            </div>
          </div>
        )}

        <main className="relative z-10 lg:pl-64">
          <div className="mx-auto max-w-[1400px] px-4 md:px-6 lg:px-8 pt-5 lg:pt-8">
            <motion.div key={loc.pathname} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .22, ease: [0.22, 1, 0.36, 1] }}>
              <Outlet />
            </motion.div>
            <Footer />
          </div>
        </main>

        {/* bottom tab bar (phone / iPad portrait) */}
        <nav className="lg:hidden fixed bottom-0 inset-x-0 z-40 glass border-t border-line pb-safe no-print" aria-label="Quick">
          <div className="grid grid-cols-5 h-16 max-w-xl mx-auto">
            {TABS.map((t) => (
              <NavLink key={t.to} to={t.to} end={t.to === '/'} className={({ isActive }) => cx('flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium', isActive ? 'text-accent' : 'text-muted')}>
                {t.primary ? <span className="w-12 h-12 -mt-6 rounded-2xl grid place-items-center bg-gradient-to-br from-accent to-accent2 text-white shadow-lg shadow-accent/40"><t.icon size={24} /></span> : <t.icon size={21} />}
                <span>{t.label}</span>
              </NavLink>
            ))}
          </div>
        </nav>
      </div>
    </MeCtx.Provider>
  );
}

export function Back({ to, label }: { to: string; label: string }) {
  const nav = useNavigate();
  return <button onClick={() => nav(to)} className="text-sm text-muted hover:text-ink mb-1.5 inline-flex items-center gap-1 min-h-8">← {label}</button>;
}
export type { ReactNode };
