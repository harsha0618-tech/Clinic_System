import { useEffect, useState } from 'react';
import { Check, FlaskConical, RefreshCw, Save } from 'lucide-react';

type OrderStatus = 'ordered' | 'in_progress' | 'ready' | 'delivered' | 'cancelled';
type Order = { id: string; patientId: string; patientName: string; labName: string; itemDescription: string; orderedAt: string; expectedAt: string | null; deliveredAt: string | null; estimatedCostPaise: number | null; actualCostPaise: number | null; status: OrderStatus; paidPaise: number };
const money = (paise: number | null) => paise === null ? '—' : new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(paise / 100);
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

export default function OrdersPage({ token }: { token: string }) {
  const [filter, setFilter] = useState<'all' | 'pending' | 'delivered' | 'overdue'>('all');
  const [orders, setOrders] = useState<Order[]>([]); const [loading, setLoading] = useState(true); const [error, setError] = useState('');
  const [editing, setEditing] = useState(''); const [labName, setLabName] = useState(''); const [expectedAt, setExpectedAt] = useState(''); const [finalCost, setFinalCost] = useState('');
  const [paymentFor, setPaymentFor] = useState(''); const [payment, setPayment] = useState(''); const [note, setNote] = useState('');
  async function refresh() { if (!window.mcr) return; setLoading(true); setError(''); try { setOrders(await window.mcr.listOrders(token, filter)); } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not load lab orders.'); } finally { setLoading(false); } }
  useEffect(() => { void refresh(); }, [token, filter]);
  async function saveStatus(order: Order, status: OrderStatus) { if (!window.mcr) return; try { await window.mcr.updateOrder(token, { id: order.id, status }); await refresh(); } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not update this order.'); } }
  function edit(order: Order) { setEditing(order.id); setLabName(order.labName); setExpectedAt(order.expectedAt ?? ''); setFinalCost(order.actualCostPaise === null ? '' : (order.actualCostPaise / 100).toFixed(2)); }
  async function saveDetails(order: Order) {
    if (!window.mcr) return;
    try {
      if (expectedAt && expectedAt < today()) throw new Error('Expected delivery date cannot be in the past.');
      if (finalCost && !/^\d{1,7}(?:\.\d{1,2})?$/.test(finalCost)) throw new Error('Enter a valid final cost.');
      const actualCostPaise = finalCost === '' ? null : Math.round(Number(finalCost) * 100);
      await window.mcr.updateOrder(token, { id: order.id, status: order.status, labName: labName.trim(), expectedAt: expectedAt || null, actualCostPaise });
      setEditing(''); await refresh();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not save order details.'); }
  }
  async function recordPayment(order: Order) {
    if (!window.mcr) return; const amount = Math.round(Number(payment) * 100);
    if (!Number.isSafeInteger(amount) || amount < 1) { setError('Enter a valid lab payment amount.'); return; }
    try { await window.mcr.payLabOrder(token, { requestId: crypto.randomUUID(), orderId: order.id, amountPaise: amount, note }); setPaymentFor(''); setPayment(''); setNote(''); await refresh(); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not record this lab payment.'); }
  }
  return <section className="clinic-page"><div className="clinic-page-heading"><div><div className="eyebrow"><span className="eyebrow-dot" /> LAB TRACKING</div><h1>Orders</h1><p>Lab name, delivery date and final cost are completed here after a visit is saved.</p></div><button className="select-button" onClick={() => void refresh()}><RefreshCw size={14} /> Refresh</button></div>
    <div className="order-filter-row">{(['all', 'pending', 'overdue', 'delivered'] as const).map((item) => <button key={item} className={filter === item ? 'active' : ''} onClick={() => setFilter(item)}>{item[0].toUpperCase() + item.slice(1)}</button>)}</div>{error && <div className="inline-error order-error" role="alert">{error}</div>}
    <div className="panel orders-table-panel"><div className="orders-table-heading"><div className="orders-heading-icon"><FlaskConical size={18} /></div><div><h2>Dental lab orders</h2><p>{orders.length} {filter === 'all' ? 'total' : filter} orders · linked to saved patient visits</p></div></div>
      {loading ? <div className="empty-orders">Loading orders…</div> : orders.length === 0 ? <div className="empty-orders"><Check size={19} /><strong>No {filter === 'all' ? '' : filter} orders</strong><span>Choose a lab item during patient entry to add an order.</span></div> : <div className="orders-list">{orders.map((order) => <article className="order-card" key={order.id}><div className="order-main"><div className="order-patient"><strong>{order.patientName}</strong><span>{order.patientId} · placed {order.orderedAt}</span></div><div className="order-description"><strong>{order.itemDescription}</strong><span>{order.labName || 'Lab not assigned'}</span></div><div className="order-due"><span>EXPECTED DELIVERY</span><strong>{order.expectedAt || 'Not set'}</strong>{order.deliveredAt && <small>Delivered {order.deliveredAt}</small>}</div><div className={`order-status ${order.status}`}>{order.status.replace('_', ' ')}</div></div>
        <div className="order-finance"><span>Final cost {money(order.actualCostPaise)}</span><span>Paid {money(order.paidPaise)}</span><div className="order-actions"><label className="order-status-select"><span>Status</span><select value={order.status} onChange={(event) => void saveStatus(order, event.target.value as OrderStatus)}><option value="ordered">Ordered</option><option value="in_progress">In progress</option><option value="ready">Ready</option><option value="delivered">Delivered</option><option value="cancelled">Cancelled</option></select></label><button className="text-button" onClick={() => edit(order)}>Edit order details</button><button className="text-button" onClick={() => setPaymentFor(paymentFor === order.id ? '' : order.id)}>Record lab payment</button></div></div>
        {editing === order.id && <div className="order-payment-form order-edit-form"><label>Lab name<input value={labName} onChange={(event) => setLabName(event.target.value)} maxLength={160} placeholder="Lab name" /></label><label>Expected delivery<input type="date" min={today()} value={expectedAt} onChange={(event) => setExpectedAt(event.target.value)} /></label><label>Final cost (₹)<input inputMode="decimal" value={finalCost} onChange={(event) => setFinalCost(event.target.value)} placeholder="Optional" /></label><button className="primary-button" onClick={() => void saveDetails(order)}><Save size={14} /> Save details</button></div>}
        {paymentFor === order.id && <div className="order-payment-form"><label>Payment (₹)<input inputMode="decimal" value={payment} onChange={(event) => setPayment(event.target.value)} placeholder="0.00" /></label><label>Note<input value={note} onChange={(event) => setNote(event.target.value)} placeholder="Optional" maxLength={500} /></label><button className="primary-button" onClick={() => void recordPayment(order)}>Save lab payment</button></div>}
      </article>)}</div>}</div>
  </section>;
}
