import { useEffect, useState } from 'react';
import { Bell, CalendarDays, ChevronLeft, ChevronRight, FilePlus2, FlaskConical, LayoutDashboard, LockKeyhole, Package, Settings2, Users, WalletCards } from 'lucide-react';
import AuthGate from './AuthGate';
import DashboardPage from './DashboardPage';
import PatientEntry from './PatientEntry';
import PatientHistory from './PatientHistory';
import OrdersPage from './OrdersPage';
import InventoryPage from './InventoryPage';
import RevenuePage from './RevenuePage';
import SettingsPage from './SettingsPage';

type Section = 'Overview' | 'Patient Entry' | 'Patient History' | 'Orders' | 'Inventory' | 'Revenue' | 'Settings';
const navigation: { label: Section; icon: typeof LayoutDashboard }[] = [
  { label: 'Overview', icon: LayoutDashboard }, { label: 'Patient Entry', icon: FilePlus2 },
  { label: 'Patient History', icon: Users }, { label: 'Orders', icon: FlaskConical },
  { label: 'Inventory', icon: Package }, { label: 'Revenue', icon: WalletCards }
];

export default function App() {
  const [active, setActive] = useState<Section>('Patient Entry');
  const [collapsed, setCollapsed] = useState(false);
  const [status, setStatus] = useState('Opening protected clinic data…');
  const [setupState, setSetupState] = useState<{ configured: boolean; clinicName: string } | null>(null);
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [historyPatientId, setHistoryPatientId] = useState('');

  useEffect(() => {
    if (!window.mcr) { setSetupState({ configured: false, clinicName: '' }); setStatus('Desktop connection unavailable'); return; }
    void Promise.all([window.mcr.getStatus(), window.mcr.authState()]).then(([result, auth]) => { setStatus(result.database); setSetupState(auth); })
      .catch(() => { setStatus('Secure database unavailable'); setSetupState({ configured: false, clinicName: '' }); });
  }, []);
  useEffect(() => {
    if (!sessionToken || !window.mcr) return;
    let lastTouch = 0;
    const touch = () => { if (Date.now() - lastTouch < 5_000) return; lastTouch = Date.now(); void window.mcr?.touchSession(sessionToken).catch(() => setSessionToken(null)); };
    const check = window.setInterval(() => { void window.mcr?.validateSession(sessionToken).catch(() => setSessionToken(null)); }, 15_000);
    window.addEventListener('pointerdown', touch); window.addEventListener('keydown', touch); window.addEventListener('wheel', touch);
    return () => { window.clearInterval(check); window.removeEventListener('pointerdown', touch); window.removeEventListener('keydown', touch); window.removeEventListener('wheel', touch); };
  }, [sessionToken]);
  if (!setupState) return <main className="loading-screen"><div className="brand-mark">HF</div><strong>Opening encrypted clinic workspace</strong><span>{status}</span></main>;
  if (!sessionToken) return <AuthGate configured={setupState.configured} clinicName={setupState.clinicName} onLogin={(token) => { setSessionToken(token); setActive('Patient Entry'); }} />;
  const logout = () => { void window.mcr?.logout(sessionToken); setSessionToken(null); };
  return <div className="app-shell">
    <aside className={`sidebar ${collapsed ? 'sidebar-collapsed' : ''}`}>
      <div className="brand-row"><div className="brand-mark">HF</div>{!collapsed && <div className="brand-copy"><strong>HarshaForge</strong><span>DIGITAL SOLUTIONS</span></div>}<button className="icon-button collapse-button" aria-label="Collapse navigation" onClick={() => setCollapsed(!collapsed)}>{collapsed ? <ChevronRight size={17} /> : <ChevronLeft size={17} />}</button></div>
      <div className="clinic-switcher"><div className="clinic-avatar">HF</div>{!collapsed && <div className="clinic-copy"><strong>{setupState.clinicName || 'Clinic'}</strong><span>Clinic workspace</span></div>}</div>
      <div className="nav-caption">WORKSPACE</div>
      <nav className="main-nav" aria-label="Main navigation">{navigation.map(({ label, icon: Icon }) => <button key={label} className={`nav-item ${active === label ? 'active' : ''}`} onClick={() => setActive(label)} title={collapsed ? label : undefined}><Icon size={18} strokeWidth={1.9} /><span>{label}</span></button>)}</nav>
      <div className="sidebar-spacer" /><div className="nav-caption">PREFERENCES</div>
      <button className={`nav-item ${active === 'Settings' ? 'active' : ''}`} onClick={() => setActive('Settings')} title={collapsed ? 'Settings' : undefined}><Settings2 size={18} /><span>Settings</span></button>
      <a className="harshaforge-link" href="https://harshaforge.vercel.app" target="_blank" rel="noreferrer">{collapsed ? 'HF' : 'HarshaForge Digital Solutions ↗'}</a>
      <button className="sidebar-footer session-lock-button" onClick={logout} title="Lock the clinic workspace"><div className="doctor-avatar">DR</div>{!collapsed && <div className="doctor-copy"><strong>Doctor account</strong><span>Click to lock</span></div>}{!collapsed && <LockKeyhole size={16} className="muted-icon" />}</button>
    </aside>
    <main className="main-area"><header className="topbar"><div className="breadcrumb"><span>{setupState.clinicName || 'Clinic'}</span><ChevronRight size={14} /><strong>{active}</strong></div><div className="top-actions"><div className="today-chip"><CalendarDays size={15} /><span>{new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date())}</span></div><button className="icon-button notification-button" aria-label="Open inventory alerts" title="Inventory alerts" onClick={() => setActive('Inventory')}><Bell size={18} /></button><div className="top-avatar">DR</div></div></header>
      <div className="page-content">{active === 'Overview' ? <DashboardPage token={sessionToken} onPatientHistory={(id) => { setHistoryPatientId(id); setActive('Patient History'); }} onNewPatient={() => setActive('Patient Entry')} onInventory={() => setActive('Inventory')} onOrders={() => setActive('Orders')} /> : active === 'Patient Entry' ? <PatientEntry token={sessionToken} onHistory={(id) => { setHistoryPatientId(id); setActive('Patient History'); }} /> : active === 'Patient History' ? <PatientHistory token={sessionToken} initialPatientId={historyPatientId || undefined} /> : active === 'Orders' ? <OrdersPage token={sessionToken} /> : active === 'Inventory' ? <InventoryPage token={sessionToken} /> : active === 'Revenue' ? <RevenuePage token={sessionToken} /> : <SettingsPage token={sessionToken} />}</div>
    </main>
  </div>;
}
