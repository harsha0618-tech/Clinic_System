import { useEffect, useState, type ReactNode } from 'react';
import { ArrowDownLeft, ArrowUpRight, RefreshCw, WalletCards } from 'lucide-react';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const money = (paise: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(paise / 100);
const monthStart = (date: string) => `${date.slice(0, 7)}-01`;
const amount = (value: string) => { if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(value.trim())) throw new Error('Enter a valid amount.'); return Math.round(Number(value) * 100); };

export default function RevenuePage({ token }: { token: string }) {
  const [summary, setSummary] = useState<Record<string, number | string> | null>(null);
  const [expenses, setExpenses] = useState<Array<Record<string, unknown>>>([]); const [error, setError] = useState('');
  async function refresh() {
    if (!window.mcr) return; const date = today(); setError('');
    try { const [totals, ledger] = await Promise.all([window.mcr.revenueSummary(token, date), window.mcr.listExpenses(token, monthStart(date), date)]); setSummary(totals); setExpenses(ledger); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not load revenue data.'); }
  }
  useEffect(() => { void refresh(); }, [token]);
  async function correctExpense(expenseId: string) {
    if (!window.mcr) return; const corrected = window.prompt('Enter corrected amount in rupees. Leave blank to void this expense.', ''); if (corrected === null) return;
    const reason = window.prompt('Enter the reason for this correction.'); if (!reason) return; let amountPaise: number | null = null;
    try { if (corrected.trim()) amountPaise = amount(corrected); } catch (caught) { setError(caught instanceof Error ? caught.message : 'Invalid correction.'); return; }
    setError(''); try { await window.mcr.correctExpense(token, { expenseId, amountPaise, reason }); await refresh(); } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not correct this expense.'); }
  }
  return <section className="clinic-page"><div className="clinic-page-heading"><div><div className="eyebrow"><span className="eyebrow-dot" /> CASH MOVEMENT</div><h1>Revenue</h1><p>Daily and monthly collections, actual expenses and net cash.</p></div><button className="select-button" onClick={() => void refresh()}><RefreshCw size={14} /> Refresh</button></div>
    {error && <div className="inline-error revenue-error" role="alert">{error}</div>}
    {summary && <><div className="finance-section-title"><div><h2>Today · {String(summary.date)}</h2><p>Collections are patient payments received on this date.</p></div></div><div className="finance-metrics"><FinanceMetric label="Collections" value={Number(summary.dailyCollectionsPaise)} color="green" icon={<ArrowDownLeft size={16} />} /><FinanceMetric label="Expenses" value={Number(summary.dailyExpensesPaise)} color="orange" icon={<ArrowUpRight size={16} />} /><FinanceMetric label="Net cash" value={Number(summary.dailyNetPaise)} color="blue" icon={<WalletCards size={16} />} /></div>
      <div className="finance-section-title monthly-title"><div><h2>This month · {String(summary.date).slice(0, 7)}</h2><p>Month to date totals.</p></div></div><div className="finance-metrics monthly-metrics"><FinanceMetric label="Monthly collections" value={Number(summary.monthlyCollectionsPaise)} color="green" icon={<ArrowDownLeft size={16} />} /><FinanceMetric label="Monthly expenses" value={Number(summary.monthlyExpensesPaise)} color="orange" icon={<ArrowUpRight size={16} />} /><FinanceMetric label="Monthly net cash" value={Number(summary.monthlyNetPaise)} color="blue" icon={<WalletCards size={16} />} /></div></>}
    <div className="panel expense-ledger-panel revenue-expense-ledger"><div className="finance-panel-heading"><div><h2>Recorded expenses</h2><p>Lab and inventory payments flow in from their modules. Corrections preserve the original entry.</p></div></div>{expenses.map((expense) => <div className={`expense-ledger-row ${expense.voidedAt ? 'voided' : ''}`} key={String(expense.id)}><div><strong>{String(expense.description)}</strong><span>{String(expense.date)} · {String(expense.category)}{Boolean(expense.correctionReason) ? ` · ${String(expense.correctionReason)}` : ''}</span></div><b>{money(Number(expense.amountPaise))}</b>{!Boolean(expense.voidedAt) && <button onClick={() => void correctExpense(String(expense.id))}>Correct</button>}{Boolean(expense.voidedAt) && <i>corrected</i>}</div>)}{expenses.length === 0 && <div className="compact-empty">No expenses have been recorded this month.</div>}</div>
  </section>;
}
function FinanceMetric({ label, value, color, icon }: { label: string; value: number; color: string; icon: ReactNode }) { return <div className="finance-metric-card"><div className={`finance-metric-icon ${color}`}>{icon}</div><span>{label}</span><strong className={value < 0 ? 'negative-cash' : ''}>{money(value)}</strong><small>{value < 0 ? 'Expenses exceeded collections' : 'Recorded transaction totals'}</small></div>; }
