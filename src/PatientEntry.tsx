import { useMemo, useState, type FormEvent } from 'react';
import { Check, ChevronRight, FilePlus2, Plus, Search, UserRoundPlus } from 'lucide-react';

type Patient = { id: string; name: string; age: number | null; gender: string; phone: string; balancePaise: number };
type History = { patient: Record<string, unknown>; visits: Array<Record<string, unknown>>; payments: Array<Record<string, unknown>> };
const money = (paise: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(paise / 100);
const toPaise = (value: string) => {
  if (!value.trim()) return 0;
  if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(value.trim())) throw new Error('Enter an amount with up to two decimal places.');
  return Math.round(Number(value) * 100);
};

export default function PatientEntry({ token, onHistory }: { token: string; onHistory: (patientId: string) => void }) {
  const [mode, setMode] = useState<'new' | 'returning'>('new');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [savedBill, setSavedBill] = useState('');
  const [search, setSearch] = useState('');
  const [matches, setMatches] = useState<Patient[]>([]);
  const [selected, setSelected] = useState<Patient | null>(null);
  const [history, setHistory] = useState<History | null>(null);
  const [name, setName] = useState('');
  const [age, setAge] = useState('');
  const [gender, setGender] = useState<'male' | 'female' | 'other'>('female');
  const [phone, setPhone] = useState('');
  const [additionalPhone, setAdditionalPhone] = useState('');
  const [showAdditionalPhone, setShowAdditionalPhone] = useState(false);
  const [medicalHistory, setMedicalHistory] = useState('');
  const [treatment, setTreatment] = useState('');
  const [fee, setFee] = useState('');
  const [paid, setPaid] = useState('');
  const [labRequired, setLabRequired] = useState(false);
  const [labItem, setLabItem] = useState('');

  const computedBalance = useMemo(() => {
    try { return Math.max(0, toPaise(fee) - toPaise(paid)); } catch { return 0; }
  }, [fee, paid]);

  async function searchForPatient(event?: FormEvent) {
    event?.preventDefault();
    if (!window.mcr) return;
    setError('');
    setSelected(null);
    setHistory(null);
    try { setMatches(await window.mcr.searchPatients(token, search.trim())); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Patient search failed.'); }
  }

  async function choosePatient(patient: Patient) {
    if (!window.mcr) return;
    setSelected(patient);
    setError('');
    try {
      const result = await window.mcr.getPatientHistory(token, patient.id);
      if (result) setHistory(result);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not load patient history.'); }
  }

  async function saveNew(event: FormEvent) {
    event.preventDefault();
    if (!window.mcr) return;
    setBusy(true); setError(''); setSuccess('');
    try {
      const result = await window.mcr.createPatient(token, {
        requestId: crypto.randomUUID(), name, age: Number(age), gender, phone, additionalPhone, medicalHistory, treatment,
        feePaise: toPaise(fee), paidPaise: toPaise(paid), paymentMethod: 'cash',
        labOrder: labRequired ? { labName: '', itemDescription: labItem, expectedAt: null, estimatedCostPaise: 0 } : undefined
      });
      setSavedBill(result.billNumber);
      setSuccess(`Saved ${result.patientId} · bill ${result.billNumber} · outstanding ${money(result.balancePaise)}`);
      setName(''); setAge(''); setPhone(''); setAdditionalPhone(''); setShowAdditionalPhone(false); setMedicalHistory(''); setTreatment(''); setFee(''); setPaid('');
      setLabRequired(false); setLabItem('');
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not save the patient.'); }
    finally { setBusy(false); }
  }

  async function saveVisit(event: FormEvent) {
    event.preventDefault();
    if (!window.mcr || !selected) return;
    setBusy(true); setError(''); setSuccess('');
    try {
      const result = await window.mcr.createVisit(token, {
        requestId: crypto.randomUUID(), patientId: selected.id, treatment, clinicalNotes: '',
        feePaise: toPaise(fee), paidPaise: toPaise(paid), paymentMethod: 'cash',
        labOrder: labRequired ? { labName: '', itemDescription: labItem, expectedAt: null, estimatedCostPaise: 0 } : undefined
      });
      setSavedBill(result.billNumber);
      setSuccess(`Saved visit ${result.visitNumber} · bill ${result.billNumber} · outstanding ${money(result.balancePaise)}`);
      setFee(''); setPaid(''); setTreatment('');
      setLabRequired(false); setLabItem('');
      await choosePatient(selected);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not save this visit.'); }
    finally { setBusy(false); }
  }

  return <section className="clinic-page">
    <div className="clinic-page-heading"><div><div className="eyebrow"><span className="eyebrow-dot" /> PATIENT WORKSPACE</div><h1>Patient Entry</h1><p>Register a new patient or continue an existing patient’s care.</p></div><div className="date-chip">Date is recorded automatically · Asia/Kolkata</div></div>
    <div className="entry-tabs"><button className={mode === 'new' ? 'selected' : ''} onClick={() => { setMode('new'); setError(''); setSuccess(''); }}><UserRoundPlus size={16} /> New patient</button><button className={mode === 'returning' ? 'selected' : ''} onClick={() => { setMode('returning'); setError(''); setSuccess(''); }}><Search size={16} /> Visited patient</button></div>
    {mode === 'new' ? <form className="entry-card" onSubmit={(event) => void saveNew(event)}>
      <div className="entry-card-title"><div className="entry-icon"><FilePlus2 size={18} /></div><div><h2>New patient registration</h2><p>The patient ID is generated atomically when you save.</p></div><span className="auto-date">TODAY · AUTOMATIC</span></div>
      <div className="entry-form-grid"><label className="span-two">Patient name<input value={name} onChange={(event) => setName(event.target.value)} required maxLength={160} placeholder="Full name" /></label>
        <label>Age<input type="number" min="0" max="125" step="1" value={age} onChange={(event) => setAge(event.target.value)} required /></label>
        <label>Gender<select value={gender} onChange={(event) => setGender(event.target.value as typeof gender)}><option value="male">Male</option><option value="female">Female</option><option value="other">Other</option></select></label>
        <label className="span-two">Phone number<input value={phone} onChange={(event) => setPhone(event.target.value)} maxLength={30} placeholder="Optional · used for bill and WhatsApp" /></label>
        {showAdditionalPhone ? <label className="span-two">Additional phone number<input value={additionalPhone} onChange={(event) => setAdditionalPhone(event.target.value)} maxLength={30} placeholder="Optional alternate contact number" /></label> : <button className="add-phone-button span-two" type="button" onClick={() => setShowAdditionalPhone(true)}><Plus size={14} /> Add phone number</button>}
        <label className="span-two">Medical / dental history<textarea rows={4} value={medicalHistory} onChange={(event) => setMedicalHistory(event.target.value)} maxLength={5000} placeholder="Allergies, relevant conditions, previous treatment…" /></label>
        <label className="span-two">Treatment for this visit<textarea rows={4} value={treatment} onChange={(event) => setTreatment(event.target.value)} maxLength={5000} placeholder="Treatment notes" /></label>
      </div>
      <div className="money-entry"><div className="money-entry-heading"><div><h3>Visit charges</h3><p>Amounts are stored in integer paise for exact calculations.</p></div></div><div className="money-fields"><label>Treatment fee (₹)<input inputMode="decimal" value={fee} onChange={(event) => setFee(event.target.value)} placeholder="0.00" /></label><label>Paid now (₹)<input inputMode="decimal" value={paid} onChange={(event) => setPaid(event.target.value)} placeholder="0.00" /></label><div className="balance-preview"><span>Balance after save</span><strong>{money(computedBalance)}</strong></div></div></div>
      <LabFields required={labRequired} setRequired={setLabRequired} item={labItem} setItem={setLabItem} />
      <EntryFeedback error={error} success={success} /><div className="entry-actions"><button className="primary-button" type="submit" disabled={busy}>{busy ? 'Saving securely…' : 'Save patient'}<ChevronRight size={16} /></button>{savedBill ? <button className="text-button" type="button" onClick={() => void window.mcr?.printBill(token, savedBill)}><span>Print saved bill</span></button> : <span>Print becomes available after a successful save.</span>}</div>
    </form> : <div className="returning-layout"><div className="entry-card returning-search"><div className="entry-card-title"><div className="entry-icon"><Search size={18} /></div><div><h2>Find a patient</h2><p>Search by patient ID, name or phone.</p></div></div><form className="patient-search-form" onSubmit={(event) => void searchForPatient(event)}><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="MCR260001 or patient name" /><button className="primary-button" type="submit"><Search size={15} /> Search</button></form><div className="patient-result-list">{matches.map((patient) => <button key={patient.id} onClick={() => void choosePatient(patient)} className={`patient-result ${selected?.id === patient.id ? 'picked' : ''}`}><div className="patient-result-avatar">{patient.name.trim().slice(0, 1).toUpperCase()}</div><div><strong>{patient.name}</strong><span>{patient.id} · {patient.phone || 'No phone'}</span></div><b>{money(patient.balancePaise)}</b></button>)}{matches.length === 0 && <div className="empty-results">Search to see matching patients.</div>}</div></div>
      <div className="returning-detail">{selected && history ? <><div className="patient-profile-card"><div className="patient-profile-top"><div><span className="profile-id">{String(history.patient.id)}</span><h2>{String(history.patient.name)}</h2><p>{String(history.patient.gender)} · Age {String(history.patient.age)} · {String(history.patient.phone || 'No phone')}</p></div><button className="text-button" onClick={() => onHistory(selected.id)}>Full history <ChevronRight size={15} /></button></div><div className="patient-balance"><span>Outstanding balance</span><strong>{money(Number(history.patient.balancePaise))}</strong></div><div className="visit-history-list"><h3>Previous visits</h3>{history.visits.map((visit) => <div key={String(visit.id)} className="visit-history-row"><div><strong>Visit {String(visit.visitNumber)} · {String(visit.date)}</strong><span>{String(visit.treatment || 'No treatment note')}</span></div><b>{money(Number(visit.feePaise))}</b></div>)}</div></div>
        <form className="entry-card new-visit-card" onSubmit={(event) => void saveVisit(event)}><div className="entry-card-title"><div className="entry-icon"><FilePlus2 size={17} /></div><div><h2>Record today’s visit</h2><p>Patient ID stays {selected.id}.</p></div></div><label>Treatment<textarea rows={3} value={treatment} onChange={(event) => setTreatment(event.target.value)} maxLength={5000} /></label><div className="money-fields"><label>Fee (₹)<input inputMode="decimal" value={fee} onChange={(event) => setFee(event.target.value)} placeholder="0.00" /></label><label>Paid now (₹)<input inputMode="decimal" value={paid} onChange={(event) => setPaid(event.target.value)} placeholder="0.00" /></label><div className="balance-preview"><span>New balance</span><strong>{money(Math.max(0, Number(history.patient.balancePaise) + computedBalance))}</strong></div></div><LabFields required={labRequired} setRequired={setLabRequired} item={labItem} setItem={setLabItem} /><EntryFeedback error={error} success={success} /><div className="entry-actions"><button className="primary-button" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save visit'}<ChevronRight size={16} /></button>{savedBill && <button className="text-button" type="button" onClick={() => void window.mcr?.printBill(token, savedBill)}>Print saved bill</button>}</div></form></> : <div className="empty-detail"><div className="empty-detail-icon"><Search size={20} /></div><h2>Select a patient</h2><p>Choose a patient from the search results to review their visits and record today’s treatment.</p></div>}</div></div>}
  </section>;
}

function EntryFeedback({ error, success }: { error: string; success: string }) {
  if (error) return <div className="inline-error" role="alert">{error}</div>;
  if (success) return <div className="inline-success"><Check size={16} />{success}</div>;
  return null;
}

function LabFields({ required, setRequired, item, setItem }: { required: boolean; setRequired: (value: boolean) => void; item: string; setItem: (value: string) => void }) {
  return <div className="lab-entry"><label className="lab-checkbox"><input type="checkbox" checked={required} onChange={(event) => setRequired(event.target.checked)} /> Lab order required for this visit</label>{required && <div className="lab-entry-grid"><label className="span-two">Item to order<input value={item} onChange={(event) => setItem(event.target.value)} maxLength={300} required placeholder="Describe the dental item" /></label><p className="field-help">Lab, delivery date and actual cost can be filled in Orders after this visit is saved.</p></div>}</div>;
}
