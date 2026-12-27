import { useEffect, useState, type FormEvent } from 'react';
import { FileText, Printer, Search, WalletCards } from 'lucide-react';

type Patient = { id: string; name: string; age: number | null; gender: string; phone: string; balancePaise: number };
type History = { patient: Record<string, unknown>; visits: Array<Record<string, unknown>>; payments: Array<Record<string, unknown>> };
const money = (paise: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(paise / 100);
const paise = (value: string) => {
  if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(value.trim())) throw new Error('Enter a valid amount with up to two decimal places.');
  return Math.round(Number(value) * 100);
};

export default function PatientHistory({ token, initialPatientId }: { token: string; initialPatientId?: string }) {
  const [term, setTerm] = useState('');
  const [patients, setPatients] = useState<Patient[]>([]);
  const [history, setHistory] = useState<History | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentNote, setPaymentNote] = useState('');

  async function findPatients(event?: FormEvent) {
    event?.preventDefault();
    if (!window.mcr) return;
    setError('');
    try { setPatients(await window.mcr.searchPatients(token, term)); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Patient search failed.'); }
  }

  async function openPatient(id: string) {
    if (!window.mcr) return;
    setError(''); setBusy(true);
    try {
      const result = await window.mcr.getPatientHistory(token, id);
      setHistory(result ?? null);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not load patient history.'); }
    finally { setBusy(false); }
  }

  useEffect(() => {
    void findPatients();
    if (initialPatientId) void openPatient(initialPatientId);
  }, [initialPatientId, token]);

  async function recordPayment(event: FormEvent) {
    event.preventDefault();
    if (!history || !window.mcr) return;
    setBusy(true); setError('');
    try {
      await window.mcr.recordPayment(token, { requestId: crypto.randomUUID(), patientId: String(history.patient.id), amountPaise: paise(paymentAmount), method: 'cash', note: paymentNote });
      setPaymentAmount(''); setPaymentNote('');
      await openPatient(String(history.patient.id));
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not record payment.'); }
    finally { setBusy(false); }
  }

  async function printReport() {
    if (!history || !window.mcr) return;
    try { const result = await window.mcr.printPatientReport(token, String(history.patient.id)); if (!result.ok) setError('The print dialog was closed.'); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not print the patient report.'); }
  }

  return <section className="clinic-page">
    <div className="clinic-page-heading"><div><div className="eyebrow"><span className="eyebrow-dot" /> PATIENT DIRECTORY</div><h1>Patient History</h1><p>Search saved records, review visits and print a report or saved bill.</p></div></div>
    <div className="history-layout"><aside className="entry-card history-directory"><form className="patient-search-form" onSubmit={(event) => void findPatients(event)}><input value={term} onChange={(event) => setTerm(event.target.value)} placeholder="Search name, ID or phone" /><button className="icon-button search-submit" aria-label="Search"><Search size={17} /></button></form><div className="directory-count">{patients.length} matching records</div><div className="patient-result-list">{patients.map((patient) => <button key={patient.id} onClick={() => void openPatient(patient.id)} className={`patient-result ${String(history?.patient.id) === patient.id ? 'picked' : ''}`}><div className="patient-result-avatar">{patient.name.slice(0, 1).toUpperCase()}</div><div><strong>{patient.name}</strong><span>{patient.id} · {patient.phone || 'No phone'}</span></div><b>{money(patient.balancePaise)}</b></button>)}</div></aside>
      <div className="history-detail">{history ? <><div className="entry-card history-profile"><div className="patient-profile-top"><div><span className="profile-id">{String(history.patient.id)}</span><h2>{String(history.patient.name)}</h2><p>{String(history.patient.gender)} · Age {String(history.patient.age)} · {String(history.patient.phone || 'No phone')}</p></div><button className="primary-button" onClick={() => void printReport()}><Printer size={15} /> Print report</button></div><div className="patient-balance"><span>Current outstanding balance</span><strong>{money(Number(history.patient.balancePaise))}</strong></div></div>
        <div className="entry-card saved-visits-card"><div className="entry-card-title"><div className="entry-icon"><FileText size={17} /></div><div><h2>Visit history</h2><p>Saved treatment and bill values for each visit.</p></div></div>{history.visits.map((visit) => <details key={String(visit.id)} className="history-visit"><summary><span>Visit {String(visit.visitNumber)} · {String(visit.date)}</span><b>{money(Number(visit.feePaise))}</b></summary><div className="history-visit-body"><p><strong>Treatment</strong>{String(visit.treatment || 'No treatment details recorded.')}</p>{Boolean(visit.clinicalNotes) && <p><strong>Clinical notes</strong>{String(visit.clinicalNotes)}</p>}<div className="visit-print-row"><span>Bill {String(visit.billNumber)}</span><button className="text-button" onClick={async (event) => { event.preventDefault(); try { const result = await window.mcr?.printBill(token, String(visit.billNumber)); if (!result?.ok) setError('The print dialog was closed.'); } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not print this bill.'); } }}><Printer size={14} /> Print saved bill</button></div></div></details>)}</div>
        <div className="history-bottom-grid"><form className="entry-card payment-form balance-payment-form" onSubmit={(event) => void recordPayment(event)}><div className="entry-card-title"><div className="entry-icon"><WalletCards size={17} /></div><div><h2>Balance payment</h2><p>Record money received against the patient’s outstanding balance.</p></div></div><label>Amount received (₹)<input inputMode="decimal" value={paymentAmount} onChange={(event) => setPaymentAmount(event.target.value)} required /></label><label>Note<input value={paymentNote} onChange={(event) => setPaymentNote(event.target.value)} maxLength={500} /></label><button className="primary-button" type="submit" disabled={busy || Number(history.patient.balancePaise) <= 0}>Save balance payment</button></form></div>
      </> : <div className="empty-detail history-empty"><div className="empty-detail-icon"><Search size={20} /></div><h2>{busy ? 'Loading patient…' : 'Choose a patient record'}</h2><p>Select a patient from the directory to review their saved visits and payments.</p></div>}</div></div>
    {error && <div className="inline-error history-error" role="alert">{error}</div>}
  </section>;
}
