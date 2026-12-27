import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { ClinicDatabase } from '../database/connection.js';

const nowIso = () => new Date().toISOString();
const indiaDate = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

export const setupSchema = z.object({
  clinicName: z.string().trim().min(1).max(120), doctorName: z.string().trim().min(1).max(120),
  doctorQualifications: z.string().trim().max(300).default(''),
  address: z.string().trim().max(500).default(''), phone: z.string().trim().max(30).default(''),
  email: z.string().trim().email().max(254), password: z.string().min(12).max(256), backupPassphrase: z.string().min(12).max(256)
});
export type SetupInput = z.input<typeof setupSchema>;

const newPatientSchema = z.object({
  requestId: z.string().uuid(), name: z.string().trim().min(1).max(160),
  age: z.number().int().min(0).max(125), gender: z.enum(['male', 'female', 'other']),
  phone: z.string().trim().max(30).default(''), additionalPhone: z.string().trim().max(30).default(''), medicalHistory: z.string().max(5000).default(''),
  treatment: z.string().max(5000).default(''), feePaise: z.number().int().min(0).max(100_000_000),
  paidPaise: z.number().int().min(0).max(100_000_000), paymentMethod: z.enum(['cash', 'upi', 'card', 'bank', 'other']).default('cash'),
  labOrder: z.object({ labName: z.string().trim().max(160).default(''), itemDescription: z.string().trim().min(1).max(300), expectedAt: z.string().date().nullable().refine((date) => !date || date >= indiaDate(), { message: 'Expected delivery date must be today or later.' }).default(null), estimatedCostPaise: z.number().int().min(0).max(100_000_000).default(0) }).optional()
}).refine((input) => input.paidPaise <= input.feePaise, { message: 'Payment cannot exceed the treatment fee.', path: ['paidPaise'] });
export type NewPatientInput = z.input<typeof newPatientSchema>;

const visitSchema = z.object({
  requestId: z.string().uuid(), patientId: z.string().regex(/^MCR\d{6}$/), treatment: z.string().max(5000).default(''),
  clinicalNotes: z.string().max(5000).default(''), feePaise: z.number().int().min(0).max(100_000_000),
  paidPaise: z.number().int().min(0).max(100_000_000), paymentMethod: z.enum(['cash', 'upi', 'card', 'bank', 'other']).default('cash'),
  labOrder: z.object({ labName: z.string().trim().max(160).default(''), itemDescription: z.string().trim().min(1).max(300), expectedAt: z.string().date().nullable().refine((date) => !date || date >= indiaDate(), { message: 'Expected delivery date must be today or later.' }).default(null), estimatedCostPaise: z.number().int().min(0).max(100_000_000).default(0) }).optional()
});

function replay<T>(db: ClinicDatabase, requestId: string, operation: string): T | undefined {
  const previous = db.prepare('SELECT operation, result_json FROM operation_requests WHERE request_id = ?').get(requestId) as { operation: string; result_json: string } | undefined;
  if (!previous) return undefined;
  if (previous.operation !== operation) throw new Error('Request identifier was already used for another operation.');
  return JSON.parse(previous.result_json) as T;
}

function remember(db: ClinicDatabase, requestId: string, operation: string, result: unknown): void {
  db.prepare('INSERT INTO operation_requests(request_id, operation, result_json, created_at) VALUES (?, ?, ?, ?)')
    .run(requestId, operation, JSON.stringify(result), nowIso());
}

function addAudit(db: ClinicDatabase, eventType: string, recordType: string, recordId: string, summary: string): void {
  db.prepare('INSERT INTO audit_log(id, event_type, record_type, record_id, summary, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(randomUUID(), eventType, recordType, recordId, summary, nowIso());
}

function addLabOrder(db: ClinicDatabase, patientId: string, visitId: string, input: { labName: string; itemDescription: string; expectedAt: string | null; estimatedCostPaise: number }): string {
  const orderId = randomUUID();
  const timestamp = nowIso();
  db.prepare(`INSERT INTO lab_orders(id, patient_id, visit_id, lab_name, item_description, ordered_at, expected_at,
    estimated_cost_paise, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ordered', ?, ?)`)
    .run(orderId, patientId, visitId, input.labName, input.itemDescription, indiaDate(), input.expectedAt, input.estimatedCostPaise, timestamp, timestamp);
  addAudit(db, 'lab_order.created', 'lab_order', orderId, `Lab order linked to ${patientId}.`);
  return orderId;
}

function patientBalance(db: ClinicDatabase, patientId: string): number {
  const row = db.prepare(`SELECT
    COALESCE((SELECT SUM(fee_paise) FROM visits WHERE patient_id = ?), 0) -
    COALESCE((SELECT SUM(amount_paise) FROM payments WHERE patient_id = ?), 0) AS balance`).get(patientId, patientId) as { balance: number };
  return row.balance;
}

function saveBillSnapshot(db: ClinicDatabase, patientId: string, visitId: string, visitNumber: number, billNumber: string, visitDate: string, treatment: string, feePaise: number, paidPaise: number, balancePaise: number, timestamp: string): void {
  const patient = db.prepare('SELECT full_name, age_at_registration, gender, phone FROM patients WHERE id = ?').get(patientId) as { full_name: string; age_at_registration: number | null; gender: string; phone: string };
  const clinic = db.prepare('SELECT clinic_name, doctor_name, doctor_qualifications, address, phone FROM clinic_settings WHERE id = 1').get() as { clinic_name: string; doctor_name: string; doctor_qualifications: string; address: string; phone: string };
  db.prepare(`INSERT INTO bill_snapshots(bill_number, clinic_name, doctor_name, doctor_qualifications, clinic_address, clinic_phone, patient_id,
    patient_name, patient_age, patient_phone, patient_gender, visit_id, visit_number, visit_date, treatment, fee_paise, paid_paise, balance_paise, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(billNumber, clinic.clinic_name, clinic.doctor_name, clinic.doctor_qualifications, clinic.address, clinic.phone, patientId, patient.full_name,
      patient.age_at_registration, patient.phone, patient.gender, visitId, visitNumber, visitDate, treatment, feePaise, paidPaise, balancePaise, timestamp);
}

export function initializeClinic(db: ClinicDatabase, input: SetupInput, passwordHash: string, backupSalt: string): void {
  const values = setupSchema.parse(input);
  const transaction = db.transaction(() => {
    if (db.prepare('SELECT 1 FROM doctor_account WHERE id = 1').get()) throw new Error('Clinic setup is already complete.');
    const timestamp = nowIso();
    db.prepare(`INSERT INTO clinic_settings(id, clinic_name, doctor_name, doctor_qualifications, address, phone, updated_at)
      VALUES(1, ?, ?, ?, ?, ?, ?)`).run(values.clinicName, values.doctorName, values.doctorQualifications, values.address, values.phone, timestamp);
    db.prepare(`INSERT INTO doctor_account(id, email, password_hash, created_at, password_changed_at)
      VALUES(1, ?, ?, ?, ?)`).run(values.email.toLowerCase(), passwordHash, timestamp, timestamp);
    db.prepare('INSERT OR REPLACE INTO app_state(key, value, updated_at) VALUES (?, ?, ?)')
      .run('backup.salt', backupSalt, timestamp);
    addAudit(db, 'clinic.setup', 'clinic', '1', 'Initial clinic setup completed.');
  });
  transaction.immediate();
}

export function getSetupState(db: ClinicDatabase): { configured: boolean; clinicName: string } {
  const row = db.prepare(`SELECT a.id, s.clinic_name AS clinicName FROM doctor_account a LEFT JOIN clinic_settings s ON s.id = 1 WHERE a.id = 1`).get() as { id: number; clinicName: string } | undefined;
  return { configured: Boolean(row), clinicName: row?.clinicName ?? '' };
}

export function getClinicSettings(db: ClinicDatabase): { clinicName: string; doctorName: string; doctorQualifications: string; address: string; phone: string; timezone: string; email: string } {
  const row = db.prepare(`SELECT s.clinic_name AS clinicName, s.doctor_name AS doctorName, s.doctor_qualifications AS doctorQualifications, s.address, s.phone, s.timezone,
    a.email FROM clinic_settings s CROSS JOIN doctor_account a WHERE s.id = 1 AND a.id = 1`).get() as { clinicName: string; doctorName: string; doctorQualifications: string; address: string; phone: string; timezone: string; email: string } | undefined;
  if (!row) throw new Error('Clinic setup is not complete.');
  return row;
}

export function updateClinicSettings(db: ClinicDatabase, input: { clinicName: string; doctorName: string; doctorQualifications?: string; address: string; phone: string }): void {
  const parsed = z.object({ clinicName: z.string().trim().min(1).max(120), doctorName: z.string().trim().min(1).max(120), doctorQualifications: z.string().trim().max(300).default(''), address: z.string().trim().max(500), phone: z.string().trim().max(30) }).parse(input);
  db.prepare(`UPDATE clinic_settings SET clinic_name = ?, doctor_name = ?, doctor_qualifications = ?, address = ?, phone = ?, updated_at = ? WHERE id = 1`)
    .run(parsed.clinicName, parsed.doctorName, parsed.doctorQualifications, parsed.address, parsed.phone, nowIso());
  addAudit(db, 'clinic.settings_updated', 'clinic', '1', 'Clinic details were updated.');
}

export function updateDoctorPasswordHash(db: ClinicDatabase, passwordHash: string): void {
  db.prepare('UPDATE doctor_account SET password_hash = ?, password_changed_at = ? WHERE id = 1').run(passwordHash, nowIso());
  addAudit(db, 'doctor.password_changed', 'doctor', '1', 'Doctor password was changed.');
}

export function getAccountForLogin(db: ClinicDatabase, email: string): { email: string; passwordHash: string } | undefined {
  const normalized = z.string().trim().email().max(254).parse(email).toLowerCase();
  return db.prepare('SELECT email, password_hash AS passwordHash FROM doctor_account WHERE email = ? COLLATE NOCASE')
    .get(normalized) as { email: string; passwordHash: string } | undefined;
}

export function createPatient(db: ClinicDatabase, rawInput: NewPatientInput): { patientId: string; visitId: string; billNumber: string; balancePaise: number; replayed?: boolean } {
  const input = newPatientSchema.parse(rawInput);
  const transaction = db.transaction(() => {
    const prior = replay<{ patientId: string; visitId: string; billNumber: string; balancePaise: number }>(db, input.requestId, 'patient.create');
    if (prior) return { ...prior, replayed: true };
    const timestamp = nowIso();
    const date = indiaDate();
    const year = Number(date.slice(0, 4));
    const counter = db.prepare(`INSERT INTO patient_year_counters(year, last_number) VALUES (?, 1)
      ON CONFLICT(year) DO UPDATE SET last_number = last_number + 1 WHERE last_number < 9999 RETURNING last_number`).get(year) as { last_number: number } | undefined;
    if (!counter) throw new Error('The yearly patient ID limit of 9,999 has been reached.');
    const patientId = `MCR${String(year).slice(-2)}${String(counter.last_number).padStart(4, '0')}`;
    const visitId = randomUUID();
    const billNumber = `B-${patientId}-01`;
    db.prepare(`INSERT INTO patients(id, registration_year, sequence_number, full_name, age_at_registration, age_recorded_on,
      gender, phone, additional_phone, medical_history, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(patientId, year, counter.last_number, input.name, input.age, date, input.gender, input.phone, input.additionalPhone, input.medicalHistory, timestamp, timestamp);
    db.prepare(`INSERT INTO visits(id, patient_id, visit_number, visit_date, treatment, fee_paise, bill_number, created_at, updated_at)
      VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?)`)
      .run(visitId, patientId, date, input.treatment, input.feePaise, billNumber, timestamp, timestamp);
    if (input.paidPaise > 0) {
      db.prepare(`INSERT INTO payments(id, patient_id, visit_id, amount_paise, payment_date, method, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`).run(randomUUID(), patientId, visitId, input.paidPaise, date, input.paymentMethod, timestamp);
    }
    saveBillSnapshot(db, patientId, visitId, 1, billNumber, date, input.treatment, input.feePaise, input.paidPaise, input.feePaise - input.paidPaise, timestamp);
    if (input.labOrder) addLabOrder(db, patientId, visitId, input.labOrder);
    addAudit(db, 'patient.created', 'patient', patientId, `Patient registered with visit 1 and bill ${billNumber}.`);
    const result = { patientId, visitId, billNumber, balancePaise: patientBalance(db, patientId) };
    remember(db, input.requestId, 'patient.create', result);
    return result;
  });
  return transaction.immediate();
}

export function recordVisit(db: ClinicDatabase, rawInput: z.input<typeof visitSchema>): { visitId: string; billNumber: string; visitNumber: number; balancePaise: number; replayed?: boolean } {
  const input = visitSchema.parse(rawInput);
  const transaction = db.transaction(() => {
    const prior = replay<{ visitId: string; billNumber: string; visitNumber: number; balancePaise: number }>(db, input.requestId, 'visit.create');
    if (prior) return { ...prior, replayed: true };
    if (!db.prepare('SELECT 1 FROM patients WHERE id = ? AND archived_at IS NULL').get(input.patientId)) throw new Error('Patient was not found or is archived.');
    const previousBalance = patientBalance(db, input.patientId);
    if (previousBalance + input.feePaise < input.paidPaise) throw new Error('Payment cannot exceed the outstanding balance and new fee.');
    const last = db.prepare('SELECT COALESCE(MAX(visit_number), 0) AS visit_number FROM visits WHERE patient_id = ?').get(input.patientId) as { visit_number: number };
    const visitNumber = last.visit_number + 1;
    const visitId = randomUUID();
    const billNumber = `B-${input.patientId}-${String(visitNumber).padStart(2, '0')}`;
    const timestamp = nowIso();
    const date = indiaDate();
    db.prepare(`INSERT INTO visits(id, patient_id, visit_number, visit_date, treatment, clinical_notes, fee_paise, bill_number, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(visitId, input.patientId, visitNumber, date, input.treatment, input.clinicalNotes, input.feePaise, billNumber, timestamp, timestamp);
    if (input.paidPaise > 0) db.prepare(`INSERT INTO payments(id, patient_id, visit_id, amount_paise, payment_date, method, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(randomUUID(), input.patientId, visitId, input.paidPaise, date, input.paymentMethod, timestamp);
    saveBillSnapshot(db, input.patientId, visitId, visitNumber, billNumber, date, input.treatment, input.feePaise, input.paidPaise, previousBalance + input.feePaise - input.paidPaise, timestamp);
    if (input.labOrder) addLabOrder(db, input.patientId, visitId, input.labOrder);
    addAudit(db, 'visit.created', 'visit', visitId, `Visit ${visitNumber} recorded for ${input.patientId}.`);
    const result = { visitId, billNumber, visitNumber, balancePaise: patientBalance(db, input.patientId) };
    remember(db, input.requestId, 'visit.create', result);
    return result;
  });
  return transaction.immediate();
}

export function recordPatientPayment(db: ClinicDatabase, input: { requestId: string; patientId: string; amountPaise: number; method: 'cash' | 'upi' | 'card' | 'bank' | 'other'; note?: string }): { paymentId: string; balancePaise: number; replayed?: boolean } {
  const parsed = z.object({ requestId: z.string().uuid(), patientId: z.string().regex(/^MCR\d{6}$/), amountPaise: z.number().int().positive().max(100_000_000), method: z.enum(['cash', 'upi', 'card', 'bank', 'other']), note: z.string().max(500).default('') }).parse(input);
  const transaction = db.transaction(() => {
    const prior = replay<{ paymentId: string; balancePaise: number }>(db, parsed.requestId, 'payment.create');
    if (prior) return { ...prior, replayed: true };
    const balance = patientBalance(db, parsed.patientId);
    if (balance <= 0) throw new Error('This patient has no outstanding balance.');
    if (parsed.amountPaise > balance) throw new Error('Payment cannot exceed the outstanding balance.');
    const patient = db.prepare('SELECT 1 FROM patients WHERE id = ? AND archived_at IS NULL').get(parsed.patientId);
    if (!patient) throw new Error('Patient was not found or is archived.');
    const paymentId = randomUUID();
    db.prepare(`INSERT INTO payments(id, patient_id, amount_paise, payment_date, method, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(paymentId, parsed.patientId, parsed.amountPaise, indiaDate(), parsed.method, parsed.note, nowIso());
    addAudit(db, 'payment.received', 'payment', paymentId, `Payment recorded for ${parsed.patientId}.`);
    const result = { paymentId, balancePaise: patientBalance(db, parsed.patientId) };
    remember(db, parsed.requestId, 'payment.create', result);
    return result;
  });
  return transaction.immediate();
}

export function searchPatients(db: ClinicDatabase, searchTerm: string): Array<{ id: string; name: string; age: number | null; gender: string; phone: string; balancePaise: number }> {
  const term = z.string().trim().max(160).parse(searchTerm);
  const pattern = `%${term}%`;
  return db.prepare(`SELECT p.id, p.full_name AS name, p.age_at_registration AS age, p.gender, p.phone,
    COALESCE((SELECT SUM(v.fee_paise) FROM visits v WHERE v.patient_id = p.id), 0) -
    COALESCE((SELECT SUM(pm.amount_paise) FROM payments pm WHERE pm.patient_id = p.id), 0) AS balancePaise
    FROM patients p WHERE p.archived_at IS NULL AND (? = '' OR p.id LIKE ? OR p.full_name LIKE ? OR p.phone LIKE ?)
    ORDER BY p.created_at DESC LIMIT 100`).all(term, pattern, pattern, pattern) as Array<{ id: string; name: string; age: number | null; gender: string; phone: string; balancePaise: number }>;
}

export function getPatientHistory(db: ClinicDatabase, patientId: string): { patient: Record<string, unknown>; visits: Array<Record<string, unknown>>; payments: Array<Record<string, unknown>> } | undefined {
  const id = z.string().regex(/^MCR\d{6}$/).parse(patientId);
  const patient = db.prepare(`SELECT id, full_name AS name, age_at_registration AS age, age_recorded_on AS ageRecordedOn,
    gender, phone, medical_history AS medicalHistory, created_at AS createdAt FROM patients WHERE id = ? AND archived_at IS NULL`).get(id) as Record<string, unknown> | undefined;
  if (!patient) return undefined;
  const visits = db.prepare(`SELECT id, visit_number AS visitNumber, visit_date AS date, treatment, clinical_notes AS clinicalNotes,
    fee_paise AS feePaise, bill_number AS billNumber FROM visits WHERE patient_id = ? ORDER BY visit_number`).all(id) as Array<Record<string, unknown>>;
  const payments = db.prepare(`SELECT id, visit_id AS visitId, amount_paise AS amountPaise, payment_date AS date, method, note
    FROM payments WHERE patient_id = ? ORDER BY payment_date, created_at`).all(id) as Array<Record<string, unknown>>;
  return { patient: { ...patient, balancePaise: patientBalance(db, id) }, visits, payments };
}

export function getSavedBill(db: ClinicDatabase, billNumber: string): Record<string, unknown> | undefined {
  const number = z.string().trim().min(1).max(40).parse(billNumber);
  return db.prepare(`SELECT bill_number AS billNumber, clinic_name AS clinicName, doctor_name AS doctorName,
    doctor_qualifications AS doctorQualifications, clinic_address AS clinicAddress, clinic_phone AS clinicPhone, patient_id AS patientId, patient_name AS patientName,
    patient_age AS patientAge, patient_phone AS patientPhone, patient_gender AS patientGender, visit_number AS visitNumber, visit_date AS visitDate,
    treatment, fee_paise AS feePaise, paid_paise AS paidPaise, balance_paise AS balancePaise
    FROM bill_snapshots WHERE bill_number = ?`).get(number) as Record<string, unknown> | undefined;
}

export function listLabOrders(db: ClinicDatabase, filter: 'all' | 'pending' | 'delivered' | 'overdue' = 'all'): Array<Record<string, unknown>> {
  const validFilter = z.enum(['all', 'pending', 'delivered', 'overdue']).parse(filter);
  const today = indiaDate();
  return db.prepare(`SELECT o.id, o.patient_id AS patientId, p.full_name AS patientName, o.visit_id AS visitId,
    o.lab_name AS labName, o.item_description AS itemDescription, o.ordered_at AS orderedAt, o.expected_at AS expectedAt,
    o.delivered_at AS deliveredAt, o.estimated_cost_paise AS estimatedCostPaise, o.actual_cost_paise AS actualCostPaise,
    o.status, COALESCE((SELECT SUM(e.amount_paise) FROM expenses e WHERE e.lab_order_id = o.id), 0) AS paidPaise
    FROM lab_orders o JOIN patients p ON p.id = o.patient_id
    WHERE (? = 'all' OR (? = 'pending' AND o.status IN ('ordered','in_progress','ready')) OR (? = 'delivered' AND o.status = 'delivered') OR (? = 'overdue' AND o.status IN ('ordered','in_progress','ready') AND o.expected_at < ?))
    ORDER BY CASE WHEN o.expected_at IS NULL THEN 1 ELSE 0 END, o.expected_at, o.ordered_at DESC LIMIT 500`).all(validFilter, validFilter, validFilter, validFilter, today) as Array<Record<string, unknown>>;
}

export function updateLabOrder(db: ClinicDatabase, input: { id: string; status: 'ordered' | 'in_progress' | 'ready' | 'delivered' | 'cancelled'; labName?: string; expectedAt?: string | null; actualCostPaise?: number | null }): void {
  const parsed = z.object({ id: z.string().uuid(), status: z.enum(['ordered', 'in_progress', 'ready', 'delivered', 'cancelled']), labName: z.string().trim().max(160).optional(), expectedAt: z.string().date().nullable().refine((date) => !date || date >= indiaDate(), { message: 'Expected delivery date must be today or later.' }).optional(), actualCostPaise: z.number().int().min(0).max(100_000_000).nullable().optional() }).parse(input);
  const transaction = db.transaction(() => {
    const order = db.prepare('SELECT id, status FROM lab_orders WHERE id = ?').get(parsed.id) as { id: string; status: string } | undefined;
    if (!order) throw new Error('Lab order was not found.');
    const deliveredAt = parsed.status === 'delivered' ? indiaDate() : null;
    db.prepare(`UPDATE lab_orders SET status = ?, lab_name = COALESCE(?, lab_name), expected_at = COALESCE(?, expected_at), delivered_at = ?,
      actual_cost_paise = COALESCE(?, actual_cost_paise), updated_at = ? WHERE id = ?`)
      .run(parsed.status, parsed.labName ?? null, parsed.expectedAt ?? null, deliveredAt, parsed.actualCostPaise ?? null, nowIso(), parsed.id);
    addAudit(db, 'lab_order.updated', 'lab_order', parsed.id, `Lab order status updated to ${parsed.status}.`);
  });
  transaction.immediate();
}

export function recordLabPayment(db: ClinicDatabase, input: { requestId: string; orderId: string; amountPaise: number; note?: string }): { expenseId: string; paidPaise: number; replayed?: boolean } {
  const parsed = z.object({ requestId: z.string().uuid(), orderId: z.string().uuid(), amountPaise: z.number().int().positive().max(100_000_000), note: z.string().max(500).default('') }).parse(input);
  const transaction = db.transaction(() => {
    const prior = replay<{ expenseId: string; paidPaise: number }>(db, parsed.requestId, 'lab.payment');
    if (prior) return { ...prior, replayed: true };
    const order = db.prepare(`SELECT actual_cost_paise AS actualCost, estimated_cost_paise AS estimate,
      COALESCE((SELECT SUM(amount_paise) FROM expenses WHERE lab_order_id = ?), 0) AS paid FROM lab_orders WHERE id = ?`)
      .get(parsed.orderId, parsed.orderId) as { actualCost: number | null; estimate: number | null; paid: number } | undefined;
    if (!order) throw new Error('Lab order was not found.');
    const limit = order.actualCost ?? order.estimate;
    if (limit !== null && limit > 0 && order.paid + parsed.amountPaise > limit) throw new Error('Lab payment would exceed the recorded order cost. Update the final cost first if it changed.');
    const expenseId = randomUUID();
    db.prepare(`INSERT INTO expenses(id, category, amount_paise, expense_date, description, lab_order_id, created_at)
      VALUES (?, 'lab', ?, ?, ?, ?, ?)`).run(expenseId, parsed.amountPaise, indiaDate(), parsed.note || 'Lab payment', parsed.orderId, nowIso());
    addAudit(db, 'lab.payment', 'expense', expenseId, `Lab payment recorded for order ${parsed.orderId}.`);
    const result = { expenseId, paidPaise: order.paid + parsed.amountPaise };
    remember(db, parsed.requestId, 'lab.payment', result);
    return result;
  });
  return transaction.immediate();
}

const inventoryItemInput = z.object({ name: z.string().trim().min(1).max(160), category: z.string().trim().max(120).default(''), unit: z.string().trim().min(1).max(40).default('unit'), threshold: z.number().int().min(0).max(1_000_000).default(0) });
const batchInput = z.object({ quantity: z.number().int().positive().max(1_000_000), unitCostPaise: z.number().int().min(0).max(100_000_000), amountPaidPaise: z.number().int().min(0).max(100_000_000), batchCode: z.string().trim().max(100).default(''), expiresOn: z.string().date().nullable().refine((date) => !date || date >= indiaDate(), { message: 'Expiry date must be today or later.' }).default(null), purchaseDate: z.string().date().default(indiaDate()) });

function insertPurchase(db: ClinicDatabase, itemId: string, batch: z.infer<typeof batchInput>, reason: string): string {
  const timestamp = nowIso();
  const batchId = randomUUID();
  const movementId = randomUUID();
  db.prepare(`INSERT INTO inventory_batches(id, item_id, batch_code, expires_on, received_on, quantity_received, quantity_remaining, unit_cost_paise, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(batchId, itemId, batch.batchCode, batch.expiresOn, batch.purchaseDate, batch.quantity, batch.quantity, batch.unitCostPaise, timestamp);
  db.prepare(`INSERT INTO inventory_movements(id, item_id, batch_id, movement_type, quantity_delta, movement_date, unit_cost_paise, reason, created_at)
    VALUES (?, ?, ?, 'purchase', ?, ?, ?, ?, ?)`).run(movementId, itemId, batchId, batch.quantity, batch.purchaseDate, batch.unitCostPaise, reason, timestamp);
  if (batch.amountPaidPaise > 0) {
    const expenseId = randomUUID();
    db.prepare(`INSERT INTO expenses(id, category, amount_paise, expense_date, description, inventory_movement_id, created_at)
      VALUES (?, 'inventory', ?, ?, ?, ?, ?)`).run(expenseId, batch.amountPaidPaise, batch.purchaseDate, `Inventory purchase: ${reason}`, movementId, timestamp);
    db.prepare('UPDATE inventory_movements SET expense_id = ? WHERE id = ?').run(expenseId, movementId);
  }
  addAudit(db, 'inventory.purchased', 'inventory_item', itemId, `Received ${batch.quantity} unit(s); paid ${batch.amountPaidPaise} paise.`);
  return batchId;
}

export function createInventoryItem(db: ClinicDatabase, input: { name: string; category?: string; unit?: string; threshold?: number; initialBatch?: z.input<typeof batchInput> }): { itemId: string; batchId?: string } {
  const item = inventoryItemInput.parse(input);
  const initialBatch = input.initialBatch ? batchInput.parse(input.initialBatch) : undefined;
  const transaction = db.transaction(() => {
    const itemId = randomUUID();
    const timestamp = nowIso();
    db.prepare(`INSERT INTO inventory_items(id, name, category, unit, low_stock_threshold, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(itemId, item.name, item.category, item.unit, item.threshold, timestamp, timestamp);
    const batchId = initialBatch ? insertPurchase(db, itemId, initialBatch, `Initial stock for ${item.name}`) : undefined;
    addAudit(db, 'inventory.created', 'inventory_item', itemId, `Inventory item ${item.name} created.`);
    return { itemId, batchId };
  });
  return transaction.immediate();
}

export function restockInventory(db: ClinicDatabase, input: { itemId: string; batch: z.input<typeof batchInput> }): { batchId: string } {
  const parsed = z.object({ itemId: z.string().uuid(), batch: batchInput }).parse(input);
  const transaction = db.transaction(() => {
    const item = db.prepare('SELECT name FROM inventory_items WHERE id = ? AND archived_at IS NULL').get(parsed.itemId) as { name: string } | undefined;
    if (!item) throw new Error('Inventory item was not found.');
    const batchId = insertPurchase(db, parsed.itemId, parsed.batch, `Restock: ${item.name}`);
    db.prepare('UPDATE inventory_items SET updated_at = ? WHERE id = ?').run(nowIso(), parsed.itemId);
    return { batchId };
  });
  return transaction.immediate();
}

export function replaceExpiredInventory(db: ClinicDatabase, input: { batchId: string; batch: z.input<typeof batchInput> }): { batchId: string; clearedQuantity: number } {
  const parsed = z.object({ batchId: z.string().uuid(), batch: batchInput.refine((batch) => Boolean(batch.expiresOn) && (batch.expiresOn ?? '') > indiaDate(), { message: 'Replacement stock needs an expiry date after today.' }) }).parse(input);
  const transaction = db.transaction(() => {
    const oldBatch = db.prepare(`SELECT b.id, b.item_id AS itemId, b.quantity_remaining AS remaining, b.expires_on AS expiresOn,
      i.name AS itemName FROM inventory_batches b JOIN inventory_items i ON i.id = b.item_id
      WHERE b.id = ? AND i.archived_at IS NULL`).get(parsed.batchId) as { id: string; itemId: string; remaining: number; expiresOn: string | null; itemName: string } | undefined;
    if (!oldBatch || !oldBatch.expiresOn || oldBatch.expiresOn > indiaDate()) throw new Error('Only a batch expiring today or already expired can be replaced.');
    if (oldBatch.remaining <= 0) throw new Error('This expired batch is already cleared. Refresh inventory to continue.');
    const replacement = { ...parsed.batch, batchCode: parsed.batch.batchCode || `REPL-${randomUUID().slice(0, 8)}` };
    const replacementBatchId = insertPurchase(db, oldBatch.itemId, replacement, `Replacement for expired batch: ${oldBatch.itemName}`);
    const timestamp = nowIso();
    db.prepare('UPDATE inventory_batches SET quantity_remaining = 0 WHERE id = ?').run(oldBatch.id);
    db.prepare(`INSERT INTO inventory_movements(id, item_id, batch_id, movement_type, quantity_delta, movement_date, unit_cost_paise, reason, created_at)
      VALUES (?, ?, ?, 'replacement', ?, ?, ?, ?, ?)`).run(randomUUID(), oldBatch.itemId, oldBatch.id, -oldBatch.remaining, indiaDate(), 0, `Replaced with batch ${replacement.batchCode}`, timestamp);
    db.prepare('UPDATE inventory_items SET updated_at = ? WHERE id = ?').run(timestamp, oldBatch.itemId);
    addAudit(db, 'inventory.expired_replaced', 'inventory_batch', oldBatch.id, `Cleared ${oldBatch.remaining} expired unit(s) of ${oldBatch.itemName}; replacement batch received with ${parsed.batch.quantity} unit(s).`);
    return { batchId: replacementBatchId, clearedQuantity: oldBatch.remaining };
  });
  return transaction.immediate();
}

export function updateInventoryItem(db: ClinicDatabase, input: { itemId: string; name: string; category: string; unit: string; threshold: number }): void {
  const parsed = z.object({ itemId: z.string().uuid(), ...inventoryItemInput.shape }).parse(input);
  const result = db.prepare(`UPDATE inventory_items SET name = ?, category = ?, unit = ?, low_stock_threshold = ?, updated_at = ?
    WHERE id = ? AND archived_at IS NULL`).run(parsed.name, parsed.category, parsed.unit, parsed.threshold, nowIso(), parsed.itemId);
  if (result.changes !== 1) throw new Error('Inventory item was not found.');
  addAudit(db, 'inventory.item_updated', 'inventory_item', parsed.itemId, `Inventory item ${parsed.name} updated.`);
}

function removeFromBatches(db: ClinicDatabase, itemId: string, amount: number, movementType: 'use' | 'adjustment' | 'expired', reason: string): void {
  const today = indiaDate();
  const batches = db.prepare(`SELECT id, quantity_remaining AS quantity, unit_cost_paise AS unitCost FROM inventory_batches
    WHERE item_id = ? AND quantity_remaining > 0 AND (expires_on IS NULL OR expires_on >= ?)
    ORDER BY CASE WHEN expires_on IS NULL THEN 1 ELSE 0 END, expires_on, received_on, created_at`).all(itemId, today) as Array<{ id: string; quantity: number; unitCost: number }>;
  const total = batches.reduce((sum, batch) => sum + batch.quantity, 0);
  if (total < amount) throw new Error(`Only ${total} usable unit(s) are available; stock cannot go below zero.`);
  let remaining = amount;
  for (const batch of batches) {
    if (remaining === 0) break;
    const used = Math.min(remaining, batch.quantity);
    db.prepare('UPDATE inventory_batches SET quantity_remaining = quantity_remaining - ? WHERE id = ?').run(used, batch.id);
    db.prepare(`INSERT INTO inventory_movements(id, item_id, batch_id, movement_type, quantity_delta, movement_date, unit_cost_paise, reason, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(randomUUID(), itemId, batch.id, movementType, -used, today, batch.unitCost, reason, nowIso());
    remaining -= used;
  }
}

export function useInventory(db: ClinicDatabase, input: { itemId: string; quantity: number; reason: string }): { remaining: number } {
  const parsed = z.object({ itemId: z.string().uuid(), quantity: z.number().int().positive().max(1_000_000), reason: z.string().trim().min(1).max(300) }).parse(input);
  const transaction = db.transaction(() => {
    const item = db.prepare('SELECT 1 FROM inventory_items WHERE id = ? AND archived_at IS NULL').get(parsed.itemId);
    if (!item) throw new Error('Inventory item was not found.');
    removeFromBatches(db, parsed.itemId, parsed.quantity, 'use', parsed.reason);
    addAudit(db, 'inventory.used', 'inventory_item', parsed.itemId, `Used ${parsed.quantity} unit(s): ${parsed.reason}`);
    const row = db.prepare(`SELECT COALESCE(SUM(CASE WHEN expires_on IS NULL OR expires_on >= ? THEN quantity_remaining ELSE 0 END), 0) AS remaining FROM inventory_batches WHERE item_id = ?`).get(indiaDate(), parsed.itemId) as { remaining: number };
    return { remaining: row.remaining };
  });
  return transaction.immediate();
}

export function adjustInventory(db: ClinicDatabase, input: { itemId: string; delta: number; reason: string }): { remaining: number } {
  const parsed = z.object({ itemId: z.string().uuid(), delta: z.number().int().min(-1_000_000).max(1_000_000).refine((value) => value !== 0), reason: z.string().trim().min(3).max(300) }).parse(input);
  const transaction = db.transaction(() => {
    const item = db.prepare('SELECT name FROM inventory_items WHERE id = ? AND archived_at IS NULL').get(parsed.itemId) as { name: string } | undefined;
    if (!item) throw new Error('Inventory item was not found.');
    if (parsed.delta < 0) removeFromBatches(db, parsed.itemId, -parsed.delta, 'adjustment', parsed.reason);
    else {
      const batchId = randomUUID();
      db.prepare(`INSERT INTO inventory_batches(id, item_id, batch_code, received_on, quantity_received, quantity_remaining, unit_cost_paise, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 0, ?)`).run(batchId, parsed.itemId, `ADJ-${randomUUID().slice(0, 8)}`, indiaDate(), parsed.delta, parsed.delta, nowIso());
      db.prepare(`INSERT INTO inventory_movements(id, item_id, batch_id, movement_type, quantity_delta, movement_date, reason, created_at)
        VALUES (?, ?, ?, 'adjustment', ?, ?, ?, ?)`).run(randomUUID(), parsed.itemId, batchId, parsed.delta, indiaDate(), parsed.reason, nowIso());
    }
    addAudit(db, 'inventory.adjusted', 'inventory_item', parsed.itemId, `Stock adjusted by ${parsed.delta}: ${parsed.reason}`);
    const row = db.prepare(`SELECT COALESCE(SUM(CASE WHEN expires_on IS NULL OR expires_on >= ? THEN quantity_remaining ELSE 0 END), 0) AS remaining FROM inventory_batches WHERE item_id = ?`).get(indiaDate(), parsed.itemId) as { remaining: number };
    return { remaining: row.remaining };
  });
  return transaction.immediate();
}

export function disposeExpiredInventory(db: ClinicDatabase, input: { batchId: string; quantity: number; reason: string }): { remaining: number } {
  const parsed = z.object({ batchId: z.string().uuid(), quantity: z.number().int().positive().max(1_000_000), reason: z.string().trim().min(3).max(300) }).parse(input);
  const transaction = db.transaction(() => {
    const batch = db.prepare(`SELECT id, item_id AS itemId, quantity_remaining AS remaining, expires_on AS expiresOn,
      unit_cost_paise AS unitCost FROM inventory_batches WHERE id = ?`).get(parsed.batchId) as { id: string; itemId: string; remaining: number; expiresOn: string | null; unitCost: number } | undefined;
    if (!batch || !batch.expiresOn || batch.expiresOn >= indiaDate()) throw new Error('Only expired batches can be disposed here.');
    if (batch.remaining <= 0) throw new Error('This expired batch is already cleared.');
    const removed = batch.remaining;
    db.prepare('UPDATE inventory_batches SET quantity_remaining = 0 WHERE id = ?').run(parsed.batchId);
    db.prepare(`INSERT INTO inventory_movements(id, item_id, batch_id, movement_type, quantity_delta, movement_date, unit_cost_paise, reason, created_at)
      VALUES (?, ?, ?, 'expired', ?, ?, ?, ?, ?)`).run(randomUUID(), batch.itemId, batch.id, -removed, indiaDate(), batch.unitCost, parsed.reason, nowIso());
    addAudit(db, 'inventory.expired_disposed', 'inventory_batch', batch.id, `Removed all ${removed} expired unit(s): ${parsed.reason}`);
    return { remaining: 0 };
  });
  return transaction.immediate();
}

export function listInventory(db: ClinicDatabase): Array<Record<string, unknown>> {
  const today = indiaDate();
  return db.prepare(`SELECT i.id, i.name, i.category, i.unit, i.low_stock_threshold AS threshold,
    COALESCE(SUM(CASE WHEN b.expires_on IS NULL OR b.expires_on >= ? THEN b.quantity_remaining ELSE 0 END), 0) AS usableQuantity,
    COALESCE(SUM(CASE WHEN b.expires_on IS NOT NULL AND b.expires_on < ? THEN b.quantity_remaining ELSE 0 END), 0) AS expiredQuantity,
    MIN(CASE WHEN b.quantity_remaining > 0 AND b.expires_on >= ? THEN b.expires_on END) AS nextExpiry
    FROM inventory_items i LEFT JOIN inventory_batches b ON b.item_id = i.id
    WHERE i.archived_at IS NULL GROUP BY i.id ORDER BY i.name COLLATE NOCASE`).all(today, today, today) as Array<Record<string, unknown>>;
}

export function inventoryAlerts(db: ClinicDatabase): Array<Record<string, unknown>> {
  const today = indiaDate();
  const cutoff = new Date(Date.now() + 30 * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  return db.prepare(`SELECT i.id AS itemId, i.name AS itemName, b.id AS batchId, b.batch_code AS batchCode,
    b.expires_on AS expiresOn, b.quantity_remaining AS quantity, i.low_stock_threshold AS threshold,
    CASE WHEN b.expires_on < ? THEN 'expired' WHEN b.expires_on <= ? THEN 'expiring' END AS alertType
    FROM inventory_items i JOIN inventory_batches b ON b.item_id = i.id
    WHERE i.archived_at IS NULL AND b.quantity_remaining > 0 AND b.expires_on IS NOT NULL AND b.expires_on <= ?
    UNION ALL
    SELECT i.id, i.name, NULL, '', NULL, COALESCE(SUM(CASE WHEN b.expires_on IS NULL OR b.expires_on >= ? THEN b.quantity_remaining ELSE 0 END), 0), i.low_stock_threshold, 'low_stock'
    FROM inventory_items i LEFT JOIN inventory_batches b ON b.item_id = i.id
    WHERE i.archived_at IS NULL GROUP BY i.id HAVING i.low_stock_threshold > 0 AND COALESCE(SUM(CASE WHEN b.expires_on IS NULL OR b.expires_on >= ? THEN b.quantity_remaining ELSE 0 END), 0) <= i.low_stock_threshold`)
    .all(today, cutoff, cutoff, today, today) as Array<Record<string, unknown>>;
}

export function inventoryMovements(db: ClinicDatabase, itemId: string): Array<Record<string, unknown>> {
  const id = z.string().uuid().parse(itemId);
  return db.prepare(`SELECT m.id, m.movement_type AS type, m.quantity_delta AS quantityDelta, m.movement_date AS date,
    m.reason, m.unit_cost_paise AS unitCostPaise, b.batch_code AS batchCode, b.expires_on AS expiresOn
    FROM inventory_movements m LEFT JOIN inventory_batches b ON b.id = m.batch_id WHERE m.item_id = ?
    ORDER BY m.created_at DESC LIMIT 300`).all(id) as Array<Record<string, unknown>>;
}

export function inventoryPurchases(db: ClinicDatabase): Array<Record<string, unknown>> {
  return db.prepare(`SELECT e.expense_date AS date, i.name AS item, m.quantity_delta AS quantity,
    m.unit_cost_paise AS unitCostPaise, e.amount_paise AS amountPaise, b.batch_code AS batch
    FROM expenses e JOIN inventory_movements m ON m.id = e.inventory_movement_id
    JOIN inventory_items i ON i.id = m.item_id LEFT JOIN inventory_batches b ON b.id = m.batch_id
    WHERE e.category = 'inventory' ORDER BY e.expense_date DESC, e.created_at DESC LIMIT 1000`).all() as Array<Record<string, unknown>>;
}

export function addClinicExpense(db: ClinicDatabase, input: { requestId: string; category: 'utilities' | 'rent' | 'other'; amountPaise: number; expenseDate: string; description: string }): { expenseId: string; replayed?: boolean } {
  const parsed = z.object({ requestId: z.string().uuid(), category: z.enum(['utilities', 'rent', 'other']), amountPaise: z.number().int().positive().max(100_000_000), expenseDate: z.string().date(), description: z.string().trim().min(1).max(300) }).parse(input);
  const transaction = db.transaction(() => {
    const prior = replay<{ expenseId: string }>(db, parsed.requestId, 'expense.create');
    if (prior) return { ...prior, replayed: true };
    const expenseId = randomUUID();
    db.prepare(`INSERT INTO expenses(id, category, amount_paise, expense_date, description, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(expenseId, parsed.category, parsed.amountPaise, parsed.expenseDate, parsed.description, nowIso());
    addAudit(db, 'expense.created', 'expense', expenseId, `Clinic expense recorded in category ${parsed.category}.`);
    const result = { expenseId };
    remember(db, parsed.requestId, 'expense.create', result);
    return result;
  });
  return transaction.immediate();
}

export function correctExpense(db: ClinicDatabase, input: { expenseId: string; amountPaise: number | null; reason: string }): { replacementId?: string } {
  const parsed = z.object({ expenseId: z.string().uuid(), amountPaise: z.number().int().positive().max(100_000_000).nullable(), reason: z.string().trim().min(3).max(300) }).parse(input);
  const transaction = db.transaction(() => {
    const original = db.prepare(`SELECT category, expense_date AS date, description, lab_order_id AS labOrderId,
      inventory_movement_id AS movementId, voided_at AS voidedAt FROM expenses WHERE id = ?`).get(parsed.expenseId) as { category: string; date: string; description: string; labOrderId: string | null; movementId: string | null; voidedAt: string | null } | undefined;
    if (!original || original.voidedAt) throw new Error('Expense was not found or has already been corrected.');
    db.prepare('UPDATE expenses SET voided_at = ?, correction_reason = ? WHERE id = ?').run(nowIso(), parsed.reason, parsed.expenseId);
    let replacementId: string | undefined;
    if (parsed.amountPaise !== null) {
      replacementId = randomUUID();
      db.prepare(`INSERT INTO expenses(id, category, amount_paise, expense_date, description, lab_order_id, inventory_movement_id,
        correction_of, correction_reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(replacementId, original.category, parsed.amountPaise, original.date, original.description, original.labOrderId, original.movementId, parsed.expenseId, parsed.reason, nowIso());
    }
    addAudit(db, 'expense.corrected', 'expense', parsed.expenseId, `Expense correction: ${parsed.reason}`);
    return { replacementId };
  });
  return transaction.immediate();
}

export function listExpenses(db: ClinicDatabase, from: string, through: string): Array<Record<string, unknown>> {
  const range = z.object({ from: z.string().date(), through: z.string().date() }).parse({ from, through });
  if (range.from > range.through) throw new Error('Expense date range is invalid.');
  return db.prepare(`SELECT e.id, e.category, e.amount_paise AS amountPaise, e.expense_date AS date, e.description,
    e.lab_order_id AS labOrderId, e.correction_of AS correctionOf, e.correction_reason AS correctionReason,
    e.voided_at AS voidedAt FROM expenses e WHERE e.expense_date BETWEEN ? AND ? ORDER BY e.expense_date DESC, e.created_at DESC LIMIT 1000`)
    .all(range.from, range.through) as Array<Record<string, unknown>>;
}

function financialRows(db: ClinicDatabase, from: string, through: string): Array<{ date: string; collections: number; lab: number; inventory: number; other: number }> {
  const collected = db.prepare(`SELECT payment_date AS date, SUM(amount_paise) AS total FROM payments WHERE payment_date BETWEEN ? AND ? GROUP BY payment_date`).all(from, through) as Array<{ date: string; total: number }>;
  const spent = db.prepare(`SELECT expense_date AS date, category, SUM(amount_paise) AS total FROM expenses
    WHERE expense_date BETWEEN ? AND ? AND voided_at IS NULL GROUP BY expense_date, category`).all(from, through) as Array<{ date: string; category: string; total: number }>;
  const daily = new Map<string, { date: string; collections: number; lab: number; inventory: number; other: number }>();
  for (const entry of collected) daily.set(entry.date, { date: entry.date, collections: entry.total, lab: 0, inventory: 0, other: 0 });
  for (const entry of spent) {
    const row = daily.get(entry.date) ?? { date: entry.date, collections: 0, lab: 0, inventory: 0, other: 0 };
    if (entry.category === 'lab') row.lab = entry.total;
    else if (entry.category === 'inventory') row.inventory = entry.total;
    else row.other += entry.total;
    daily.set(entry.date, row);
  }
  return [...daily.values()].sort((a, b) => b.date.localeCompare(a.date));
}

export function revenueSummary(db: ClinicDatabase, date = indiaDate()): Record<string, number | string> {
  const day = z.string().date().parse(date);
  const month = day.slice(0, 7);
  const monthRows = financialRows(db, `${month}-01`, `${month}-31`);
  const today = monthRows.find((row) => row.date === day) ?? { date: day, collections: 0, lab: 0, inventory: 0, other: 0 };
  const sum = (key: 'collections' | 'lab' | 'inventory' | 'other') => monthRows.reduce((total, row) => total + row[key], 0);
  const dailyExpenses = today.lab + today.inventory + today.other;
  const monthlyLab = sum('lab'); const monthlyInventory = sum('inventory'); const monthlyOther = sum('other');
  return {
    date: day, dailyCollectionsPaise: today.collections, dailyLabPaise: today.lab, dailyInventoryPaise: today.inventory,
    dailyOtherExpensesPaise: today.other, dailyExpensesPaise: dailyExpenses, dailyNetPaise: today.collections - dailyExpenses,
    monthlyCollectionsPaise: sum('collections'), monthlyLabPaise: monthlyLab, monthlyInventoryPaise: monthlyInventory,
    monthlyOtherExpensesPaise: monthlyOther, monthlyExpensesPaise: monthlyLab + monthlyInventory + monthlyOther,
    monthlyNetPaise: sum('collections') - monthlyLab - monthlyInventory - monthlyOther
  };
}

export function clinicDashboard(db: ClinicDatabase): { date: string; patientCount: number; patientsToday: number; collectionsTodayPaise: number; openOrders: number; recentVisits: Array<Record<string, unknown>> } {
  const date = indiaDate();
  const patientCount = (db.prepare('SELECT COUNT(*) AS count FROM patients WHERE archived_at IS NULL').get() as { count: number }).count;
  const patientsToday = (db.prepare('SELECT COUNT(*) AS count FROM visits WHERE visit_date = ?').get(date) as { count: number }).count;
  const collectionsTodayPaise = (db.prepare('SELECT COALESCE(SUM(amount_paise), 0) AS total FROM payments WHERE payment_date = ?').get(date) as { total: number }).total;
  const openOrders = (db.prepare("SELECT COUNT(*) AS count FROM lab_orders WHERE status IN ('ordered','in_progress','ready')").get() as { count: number }).count;
  const recentVisits = db.prepare(`SELECT p.id AS patientId, p.full_name AS patientName, v.visit_date AS visitDate,
    v.visit_number AS visitNumber, v.treatment, v.bill_number AS billNumber, v.fee_paise AS feePaise,
    COALESCE((SELECT SUM(pm.amount_paise) FROM payments pm WHERE pm.visit_id = v.id), 0) AS paidPaise
    FROM visits v JOIN patients p ON p.id = v.patient_id WHERE p.archived_at IS NULL
    ORDER BY v.created_at DESC LIMIT 8`).all() as Array<Record<string, unknown>>;
  return { date, patientCount, patientsToday, collectionsTodayPaise, openOrders, recentVisits };
}

export function revenueHistory(db: ClinicDatabase, from: string, through: string): Array<Record<string, number | string>> {
  const range = z.object({ from: z.string().date(), through: z.string().date() }).parse({ from, through });
  if (range.from > range.through) throw new Error('Revenue date range is invalid.');
  const first = new Date(`${range.from}T00:00:00+05:30`).getTime();
  const last = new Date(`${range.through}T00:00:00+05:30`).getTime();
  if (last - first > 366 * 86_400_000) throw new Error('Revenue history is limited to 367 days per query.');
  const map = new Map(financialRows(db, range.from, range.through).map((row) => [row.date, row]));
  const days: Array<Record<string, number | string>> = [];
  for (let time = first; time <= last; time += 86_400_000) {
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(time));
    const row = map.get(date) ?? { date, collections: 0, lab: 0, inventory: 0, other: 0 };
    const expenses = row.lab + row.inventory + row.other;
    days.push({ date, collectionsPaise: row.collections, labExpensePaise: row.lab, inventoryExpensePaise: row.inventory, otherExpensePaise: row.other, expensesPaise: expenses, netPaise: row.collections - expenses });
  }
  return days.reverse();
}
