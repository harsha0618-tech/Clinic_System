import { useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle, History, PackagePlus, Plus, RefreshCw, RotateCcw, Trash2 } from 'lucide-react';

type Item = { id: string; name: string; category: string; unit: string; threshold: number; usableQuantity: number; expiredQuantity: number; nextExpiry: string | null };
type Alert = { itemId: string; itemName: string; batchId: string | null; batchCode: string; expiresOn: string | null; quantity: number; threshold: number; alertType: 'expired' | 'expiring' | 'low_stock' };
const money = (paise: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(paise / 100);
const parsePaise = (value: string) => { if (!value) return 0; if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(value)) throw new Error('Enter a valid amount.'); return Math.round(Number(value) * 100); };
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const tomorrow = () => { const [year, month, day] = today().split('-').map(Number); return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10); };

export default function InventoryPage({ token }: { token: string }) {
  const [items, setItems] = useState<Item[]>([]);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [purchases, setPurchases] = useState<Array<Record<string, unknown>>>([]);
  const [movements, setMovements] = useState<Array<Record<string, unknown>>>([]);
  const [showAdd, setShowAdd] = useState(false);
  const [actionItem, setActionItem] = useState<Item | null>(null);
  const [mode, setMode] = useState<'restock' | 'use' | 'adjust' | 'replace'>('restock');
  const [replacementBatchId, setReplacementBatchId] = useState('');
  const [historyName, setHistoryName] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [unit, setUnit] = useState('unit');
  const [threshold, setThreshold] = useState('');
  const [quantity, setQuantity] = useState('');
  const [unitCost, setUnitCost] = useState('');
  const [amountPaid, setAmountPaid] = useState('');
  const [batchCode, setBatchCode] = useState('');
  const [expiresOn, setExpiresOn] = useState('');
  const [reason, setReason] = useState('');
  const [dispenseItemId, setDispenseItemId] = useState('');
  const [dispenseQuantity, setDispenseQuantity] = useState('');
  const [dispenseReason, setDispenseReason] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);

  async function refresh() {
    if (!window.mcr) return;
    setError('');
    try {
      const [itemRows, alertRows, purchaseRows] = await Promise.all([window.mcr.listInventory(token), window.mcr.inventoryAlerts(token), window.mcr.inventoryPurchases(token)]);
      setItems(itemRows); setAlerts(alertRows); setPurchases(purchaseRows);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not load inventory.'); }
  }
  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 60_000);
    const refreshOnFocus = () => void refresh();
    window.addEventListener('focus', refreshOnFocus);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', refreshOnFocus); };
  }, [token]);

  function openAction(item: Item, action: 'restock' | 'use' | 'adjust') {
    setActionItem(item); setMode(action); setQuantity(''); setUnitCost(''); setAmountPaid(''); setBatchCode(''); setExpiresOn(''); setReason(''); setSuccess(''); setError('');
  }

  function openReplacement(alert: Alert) {
    const item = items.find((candidate) => candidate.id === alert.itemId);
    if (!item || !alert.batchId) { setError('This expired batch is no longer available. Refresh inventory and try again.'); return; }
    setActionItem(item); setMode('replace'); setReplacementBatchId(alert.batchId); setQuantity(String(alert.quantity)); setUnitCost(''); setAmountPaid(''); setBatchCode(''); setExpiresOn(''); setReason(''); setSuccess(''); setError('');
  }

  async function saveNew(event: FormEvent) {
    event.preventDefault(); if (!window.mcr) return;
    setBusy(true); setError('');
    try {
      await window.mcr.createInventoryItem(token, { name, category, unit, threshold: Number(threshold || 0), initialBatch: {
        quantity: Number(quantity), unitCostPaise: parsePaise(unitCost), amountPaidPaise: parsePaise(amountPaid), batchCode, expiresOn: expiresOn || null, purchaseDate: today()
      } });
      setShowAdd(false); setName(''); setCategory(''); setUnit('unit'); setThreshold(''); setQuantity(''); setUnitCost(''); setAmountPaid(''); setBatchCode(''); setExpiresOn('');
      setSuccess('Inventory item and opening stock saved.'); await refresh();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not create the item.'); }
    finally { setBusy(false); }
  }

  async function saveAction(event: FormEvent) {
    event.preventDefault(); if (!window.mcr || !actionItem) return;
    setBusy(true); setError(''); setSuccess('');
    try {
      if (mode === 'replace') {
        const result = await window.mcr.replaceExpiredInventory(token, { batchId: replacementBatchId, batch: { quantity: Number(quantity), unitCostPaise: parsePaise(unitCost), amountPaidPaise: parsePaise(amountPaid), batchCode, expiresOn, purchaseDate: today() } });
        setSuccess(`Cleared ${result.clearedQuantity} expired ${actionItem.unit} of ${actionItem.name} and started a replacement batch.`);
      } else if (mode === 'restock') await window.mcr.restockInventory(token, { itemId: actionItem.id, batch: { quantity: Number(quantity), unitCostPaise: parsePaise(unitCost), amountPaidPaise: parsePaise(amountPaid), batchCode, expiresOn: expiresOn || null, purchaseDate: today() } });
      else if (mode === 'use') await window.mcr.useInventory(token, { itemId: actionItem.id, quantity: Number(quantity), reason });
      else await window.mcr.adjustInventory(token, { itemId: actionItem.id, delta: Number(quantity), reason });
      if (mode !== 'replace') setSuccess(`${actionItem.name} stock updated.`); setActionItem(null); await refresh();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not update inventory.'); }
    finally { setBusy(false); }
  }

  async function dispenseStock(event: FormEvent) {
    event.preventDefault(); if (!window.mcr || !dispenseItemId) return;
    setBusy(true); setError(''); setSuccess('');
    try { const selectedItem = items.find((item) => item.id === dispenseItemId); await window.mcr.useInventory(token, { itemId: dispenseItemId, quantity: Number(dispenseQuantity), reason: dispenseReason }); setSuccess(`Dispensed ${dispenseQuantity} ${selectedItem?.unit ?? 'unit(s)'} of ${selectedItem?.name ?? 'stock'}.`); setDispenseQuantity(''); setDispenseReason(''); await refresh(); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not dispense stock.'); }
    finally { setBusy(false); }
  }

  async function dispose(alert: Alert) {
    if (!window.mcr || !alert.batchId) return;
    const amount = window.prompt(`How many expired ${alert.itemName} units should be disposed?`, String(alert.quantity));
    if (amount === null) return;
    const why = window.prompt('Enter the disposal reason.');
    if (!why) return;
    setError('');
    try { await window.mcr.disposeExpiredInventory(token, { batchId: alert.batchId, quantity: Number(amount), reason: why }); await refresh(); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not record expired stock disposal.'); }
  }

  async function showHistory(item: Item) {
    if (!window.mcr) return;
    setHistoryName(item.name);
    try { setMovements(await window.mcr.inventoryMovements(token, item.id)); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not load stock history.'); }
  }

  return <section className="clinic-page"><div className="clinic-page-heading"><div><div className="eyebrow"><span className="eyebrow-dot" /> STOCK CONTROL</div><h1>Inventory</h1><p>Track stock by batch, expiry date and recorded purchase expense.</p></div><div className="inventory-header-actions"><button className="select-button" onClick={() => void refresh()}><RefreshCw size={14} /> Refresh</button><button className="primary-button" onClick={() => { setShowAdd(true); setError(''); setSuccess(''); }}><Plus size={15} /> Add item</button></div></div>
    {error && <div className="inline-error inventory-error" role="alert">{error}</div>}{success && <div className="inline-success inventory-success">{success}</div>}
    {alerts.length > 0 && <div className="inventory-alerts"><div className="inventory-alert-title"><AlertTriangle size={16} /> Inventory alerts <span>{alerts.length}</span></div><div className="inventory-alert-grid">{alerts.map((alert, index) => <div className={`inventory-alert ${alert.alertType}`} key={`${alert.itemId}-${alert.alertType}-${index}`}><div><strong>{alert.itemName}</strong><span>{alert.alertType === 'low_stock' ? `${alert.quantity} usable · threshold ${alert.threshold}` : alert.alertType === 'expired' ? `${alert.quantity} expired · ${alert.expiresOn}` : `Expires ${alert.expiresOn} · ${alert.quantity} remaining`}</span></div>{(alert.alertType === 'expired' || (alert.alertType === 'expiring' && alert.expiresOn === today())) && <><button className="secondary-button inventory-replace-button" type="button" onClick={() => openReplacement(alert)}><RotateCcw size={13} /> Replace</button>{alert.alertType === 'expired' && <button className="icon-button" type="button" onClick={() => void dispose(alert)} title="Record expired stock disposal"><Trash2 size={15} /></button>}</>}</div>)}</div></div>}
    <form className="panel dispense-panel" onSubmit={(event) => void dispenseStock(event)}><div className="inventory-panel-heading"><div><h2>Dispense stock</h2><p>Select an item and record the quantity used. Stock thresholds update immediately.</p></div></div><div className="dispense-form-grid"><label>Stock item<select value={dispenseItemId} onChange={(event) => setDispenseItemId(event.target.value)} required><option value="">Select item</option>{items.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.usableQuantity} {item.unit} available</option>)}</select></label><label>Quantity used<input type="number" min="1" step="1" value={dispenseQuantity} onChange={(event) => setDispenseQuantity(event.target.value)} required /></label><label>Reason / patient ID<input value={dispenseReason} onChange={(event) => setDispenseReason(event.target.value)} maxLength={300} required placeholder="For example, MCR260001 treatment" /></label><button className="primary-button" type="submit" disabled={busy || items.length === 0}>Dispense</button></div></form>
    <div className="panel inventory-panel"><div className="inventory-panel-heading"><div><h2>Stock items</h2><p>Usable quantity excludes expired batches.</p></div><span>{items.length} items</span></div>{items.length === 0 ? <div className="empty-orders"><PackagePlus size={20} /><strong>No inventory items yet</strong><span>Add an item to begin tracking stock and expiry.</span></div> : <div className="inventory-table-wrap"><table className="inventory-table"><thead><tr><th>ITEM</th><th>USABLE</th><th>EXPIRED</th><th>THRESHOLD</th><th>NEXT EXPIRY</th><th>ACTIONS</th></tr></thead><tbody>{items.map((item) => <tr key={item.id}><td><strong>{item.name}</strong><span>{item.category || item.unit}</span></td><td><b className={item.usableQuantity <= item.threshold ? 'stock-low' : ''}>{item.usableQuantity} {item.unit}</b></td><td>{item.expiredQuantity}</td><td>{item.threshold}</td><td>{item.nextExpiry || '—'}</td><td><div className="inventory-row-actions"><button onClick={() => openAction(item, 'restock')} title="Restock"><RotateCcw size={14} /></button><button onClick={() => openAction(item, 'adjust')} title="Adjust count"><span>±</span></button><button onClick={() => void showHistory(item)} title="Movement history"><History size={14} /></button></div></td></tr>)}</tbody></table></div>}</div>
    <div className="inventory-lower"><div className="panel inventory-history"><div className="inventory-panel-heading"><div><h2>{historyName ? `${historyName} · movement history` : 'Stock movement history'}</h2><p>Purchases, use and physical count adjustments.</p></div></div>{movements.length ? movements.slice(0, 8).map((movement) => <div className="movement-row" key={String(movement.id)}><span>{String(movement.date)} · {String(movement.type)}</span><b>{Number(movement.quantityDelta) > 0 ? '+' : ''}{String(movement.quantityDelta)}</b><small>{String(movement.reason)}</small></div>) : <div className="compact-empty">Choose a stock item to view its history.</div>}</div><div className="panel inventory-purchases"><div className="inventory-panel-heading"><div><h2>Recent purchases</h2><p>Actual inventory payments in Revenue.</p></div></div>{purchases.slice(0, 6).map((purchase, index) => <div className="purchase-row" key={`${String(purchase.date)}-${index}`}><div><strong>{String(purchase.item)}</strong><span>{String(purchase.date)} · {String(purchase.quantity)} units</span></div><b>{money(Number(purchase.amountPaise))}</b></div>)}{purchases.length === 0 && <div className="compact-empty">No inventory purchases recorded.</div>}</div></div>
    {showAdd && <div className="modal-backdrop"><form className="inventory-modal" onSubmit={(event) => void saveNew(event)}><button type="button" className="modal-close" onClick={() => setShowAdd(false)}>Close</button><h2>Add inventory item</h2><p>Opening stock is saved as a separate dated batch.</p><div className="modal-form-grid"><label>Item name<input value={name} onChange={(event) => setName(event.target.value)} required maxLength={160} /></label><label>Category<input value={category} onChange={(event) => setCategory(event.target.value)} maxLength={120} /></label><label>Unit<input value={unit} onChange={(event) => setUnit(event.target.value)} required maxLength={40} /></label><label>Low stock threshold<input type="number" min="0" value={threshold} onChange={(event) => setThreshold(event.target.value)} /></label><label>Opening quantity<input type="number" min="1" required value={quantity} onChange={(event) => setQuantity(event.target.value)} /></label><label>Batch code<input value={batchCode} onChange={(event) => setBatchCode(event.target.value)} maxLength={100} /></label><label>Unit cost (₹)<input inputMode="decimal" value={unitCost} onChange={(event) => setUnitCost(event.target.value)} /></label><label>Amount paid (₹)<input inputMode="decimal" value={amountPaid} onChange={(event) => setAmountPaid(event.target.value)} /></label><label>Expiry date<input type="date" min={today()} value={expiresOn} onChange={(event) => setExpiresOn(event.target.value)} /></label></div><button className="primary-button" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save item and stock'}</button></form></div>}
    {actionItem && <div className="modal-backdrop"><form className="inventory-modal compact-modal" onSubmit={(event) => void saveAction(event)}><button type="button" className="modal-close" onClick={() => setActionItem(null)}>Close</button><h2>{mode === 'replace' ? 'Replace expired batch' : mode === 'restock' ? 'Restock' : mode === 'use' ? 'Use stock' : 'Adjust physical count'}</h2><p>{actionItem.name} · {mode === 'replace' ? 'Expired stock will be cleared completely.' : `Current usable stock ${actionItem.usableQuantity} ${actionItem.unit}`}</p>{mode === 'restock' || mode === 'replace' ? <div className="modal-form-grid"><label>{mode === 'replace' ? 'Replacement quantity' : 'Quantity'}<input type="number" min="1" required value={quantity} onChange={(event) => setQuantity(event.target.value)} /></label><label>Batch code<input value={batchCode} onChange={(event) => setBatchCode(event.target.value)} /></label><label>Expiry date<input type="date" min={mode === 'replace' ? tomorrow() : today()} value={expiresOn} onChange={(event) => setExpiresOn(event.target.value)} required={mode === 'replace'} /></label><label>Unit cost (₹)<input inputMode="decimal" value={unitCost} onChange={(event) => setUnitCost(event.target.value)} /></label><label>Amount paid (₹)<input inputMode="decimal" value={amountPaid} onChange={(event) => setAmountPaid(event.target.value)} /></label></div> : <div className="modal-form-grid"><label>{mode === 'use' ? 'Quantity used' : 'Adjustment (+ or −)'}<input type="number" required value={quantity} onChange={(event) => setQuantity(event.target.value)} /></label><label className="modal-span-two">Reason<input value={reason} onChange={(event) => setReason(event.target.value)} required minLength={3} maxLength={300} /></label></div>}<button className="primary-button" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save stock movement'}</button></form></div>}
  </section>;
}
