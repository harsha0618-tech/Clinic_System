import { useEffect, useState } from 'react';
import { ArrowRight, Bell, Package, Users, WalletCards, FlaskConical, RefreshCw } from 'lucide-react';

type Dashboard = { date: string; patientCount: number; patientsToday: number; collectionsTodayPaise: number; openOrders: number; recentVisits: Array<Record<string, unknown>> };
type Alert = { itemId: string; itemName: string; expiresOn: string | null; quantity: number; threshold: number; alertType: 'expired' | 'expiring' | 'low_stock' };
const money = (value: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(value / 100);

export default function DashboardPage({ token, onPatientHistory, onNewPatient, onInventory, onOrders }: { token: string; onPatientHistory: (id: string) => void; onNewPatient: () => void; onInventory: () => void; onOrders: () => void }) {
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [error, setError] = useState('');
  async function refresh() {
    if (!window.mcr) return;
    setError('');
    try { const [data, inventoryAlerts] = await Promise.all([window.mcr.dashboard(token), window.mcr.inventoryAlerts(token)]); setDashboard(data); setAlerts(inventoryAlerts); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not load clinic overview.'); }
  }
  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 60_000);
    const refreshOnFocus = () => void refresh();
    window.addEventListener('focus', refreshOnFocus);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', refreshOnFocus); };
  }, [token]);
  return <section className="clinic-page">
    <div className="clinic-page-heading"><div><div className="eyebrow"><span className="eyebrow-dot" /> CLINIC OVERVIEW</div><h1>Today at the clinic</h1><p>Patient visits, collections, lab work and stock alerts from your saved records.</p></div><div className="inventory-header-actions"><button className="select-button" onClick={() => void refresh()}><RefreshCw size={14} /> Refresh</button><button className="primary-button" onClick={onNewPatient}>New patient <ArrowRight size={15} /></button></div></div>
    {error && <div className="inline-error" role="alert">{error}</div>}
    {dashboard && <><div className="metric-grid"><article className="metric-card"><div className="metric-icon blue"><Users size={18} /></div><span className="metric-label">Patient records</span><div className="metric-value-row"><strong>{dashboard.patientCount}</strong></div><span className="metric-detail">{dashboard.patientsToday} visits today</span></article><article className="metric-card"><div className="metric-icon green"><WalletCards size={18} /></div><span className="metric-label">Collected today</span><div className="metric-value-row"><strong>{money(dashboard.collectionsTodayPaise)}</strong></div><span className="metric-detail">Payments recorded today</span></article><article className="metric-card"><div className="metric-icon orange"><FlaskConical size={18} /></div><span className="metric-label">Open lab orders</span><div className="metric-value-row"><strong>{dashboard.openOrders}</strong></div><button className="text-button" onClick={onOrders}>Open order list</button></article><article className="metric-card"><div className="metric-icon purple"><Package size={18} /></div><span className="metric-label">Inventory alerts</span><div className="metric-value-row"><strong>{alerts.length}</strong></div><button className="text-button" onClick={onInventory}>Review stock</button></article></div>
      <div className="panel activity-panel dashboard-activity"><div className="panel-heading"><div><h2>Recent visits</h2><p>Most recently saved patient visits</p></div><button className="text-button" onClick={onNewPatient}>Add patient <ArrowRight size={14} /></button></div>
        {dashboard.recentVisits.length ? <div className="table-wrap"><table><thead><tr><th>PATIENT</th><th>DATE</th><th>VISIT</th><th>TREATMENT</th><th>FEE</th><th>PAID</th><th /></tr></thead><tbody>{dashboard.recentVisits.map((visit) => <tr key={String(visit.billNumber)}><td><div className="patient-cell"><div className="patient-result-avatar">{String(visit.patientName).trim().slice(0, 1).toUpperCase()}</div><div><strong>{String(visit.patientName)}</strong><span>{String(visit.patientId)}</span></div></div></td><td>{String(visit.visitDate)}</td><td>#{String(visit.visitNumber)}</td><td>{String(visit.treatment || '—')}</td><td>{money(Number(visit.feePaise))}</td><td>{money(Number(visit.paidPaise))}</td><td><button className="row-arrow" aria-label={`Open ${String(visit.patientName)} history`} onClick={() => onPatientHistory(String(visit.patientId))}><ArrowRight size={16} /></button></td></tr>)}</tbody></table></div> : <div className="compact-empty dashboard-empty"><Users size={19} /><strong>No patient visits yet</strong><span>Your overview will fill from records entered in Patient Entry.</span><button className="primary-button" onClick={onNewPatient}>Register first patient</button></div>}
      </div>
      <div className="panel alerts-panel dashboard-alerts"><div className="panel-heading"><div><h2><Bell size={16} /> Needs attention</h2><p>Current inventory alerts</p></div><button className="text-button" onClick={onInventory}>Inventory <ArrowRight size={14} /></button></div>{alerts.length ? alerts.slice(0, 8).map((alert, index) => <div className="alert-item" key={`${alert.itemId}-${alert.alertType}-${index}`}><div className={`alert-icon ${alert.alertType === 'low_stock' ? 'stock' : 'order'}`}><Package size={16} /></div><div className="alert-copy"><strong>{alert.itemName} · {alert.alertType.replace('_', ' ')}</strong><span>{alert.alertType === 'low_stock' ? `${alert.quantity} remaining · threshold ${alert.threshold}` : `Expiry ${alert.expiresOn ?? ''} · ${alert.quantity} remaining`}</span></div><button className="row-arrow" aria-label="Open inventory" onClick={onInventory}><ArrowRight size={16} /></button></div>) : <div className="compact-empty">No inventory alerts.</div>}</div>
      <footer className="page-footer"><span>HarshaForge System · Live clinic data</span><span>Today · {dashboard.date}</span></footer></>}
  </section>;
}
