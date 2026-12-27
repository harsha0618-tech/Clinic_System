export const SCHEMA_VERSION = 3;

export const schemaSql = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS clinic_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1), clinic_name TEXT NOT NULL DEFAULT '', doctor_name TEXT NOT NULL DEFAULT '',
  doctor_qualifications TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  currency TEXT NOT NULL DEFAULT 'INR', bill_prefix TEXT NOT NULL DEFAULT 'MCR', updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS doctor_account (
  id INTEGER PRIMARY KEY CHECK (id = 1), email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL, created_at TEXT NOT NULL, password_changed_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS patient_year_counters (
  year INTEGER PRIMARY KEY, last_number INTEGER NOT NULL CHECK(last_number BETWEEN 0 AND 9999)
);
CREATE TABLE IF NOT EXISTS patients (
  id TEXT PRIMARY KEY, registration_year INTEGER NOT NULL, sequence_number INTEGER NOT NULL,
  full_name TEXT NOT NULL, age_at_registration INTEGER CHECK(age_at_registration BETWEEN 0 AND 125),
  age_recorded_on TEXT NOT NULL, gender TEXT NOT NULL CHECK(gender IN ('male','female','other')),
  phone TEXT NOT NULL DEFAULT '', additional_phone TEXT NOT NULL DEFAULT '', medical_history TEXT NOT NULL DEFAULT '', archived_at TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(registration_year, sequence_number)
);
CREATE INDEX IF NOT EXISTS idx_patients_name ON patients(full_name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_patients_phone ON patients(phone);
CREATE TABLE IF NOT EXISTS visits (
  id TEXT PRIMARY KEY, patient_id TEXT NOT NULL REFERENCES patients(id), visit_number INTEGER NOT NULL CHECK(visit_number > 0),
  visit_date TEXT NOT NULL, treatment TEXT NOT NULL DEFAULT '', clinical_notes TEXT NOT NULL DEFAULT '',
  fee_paise INTEGER NOT NULL DEFAULT 0 CHECK(fee_paise >= 0), bill_number TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(patient_id, visit_number)
);
CREATE INDEX IF NOT EXISTS idx_visits_date ON visits(visit_date);
CREATE INDEX IF NOT EXISTS idx_visits_patient ON visits(patient_id, visit_number);
CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY, patient_id TEXT NOT NULL REFERENCES patients(id), visit_id TEXT REFERENCES visits(id),
  amount_paise INTEGER NOT NULL CHECK(amount_paise > 0), payment_date TEXT NOT NULL,
  method TEXT NOT NULL DEFAULT 'cash' CHECK(method IN ('cash','upi','card','bank','other')),
  reference TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payments_date ON payments(payment_date);
CREATE INDEX IF NOT EXISTS idx_payments_patient ON payments(patient_id, payment_date);
CREATE TABLE IF NOT EXISTS bill_snapshots (
  bill_number TEXT PRIMARY KEY, clinic_name TEXT NOT NULL, doctor_name TEXT NOT NULL, doctor_qualifications TEXT NOT NULL DEFAULT '', clinic_address TEXT NOT NULL,
  clinic_phone TEXT NOT NULL, patient_id TEXT NOT NULL, patient_name TEXT NOT NULL, patient_age INTEGER, patient_phone TEXT NOT NULL DEFAULT '',
  patient_gender TEXT NOT NULL, visit_id TEXT NOT NULL REFERENCES visits(id), visit_number INTEGER NOT NULL,
  visit_date TEXT NOT NULL, treatment TEXT NOT NULL, fee_paise INTEGER NOT NULL, paid_paise INTEGER NOT NULL,
  balance_paise INTEGER NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS lab_orders (
  id TEXT PRIMARY KEY, patient_id TEXT NOT NULL REFERENCES patients(id), visit_id TEXT REFERENCES visits(id),
  lab_name TEXT NOT NULL, item_description TEXT NOT NULL, ordered_at TEXT NOT NULL,
  expected_at TEXT, delivered_at TEXT, estimated_cost_paise INTEGER CHECK(estimated_cost_paise >= 0),
  actual_cost_paise INTEGER CHECK(actual_cost_paise >= 0), status TEXT NOT NULL DEFAULT 'ordered'
    CHECK(status IN ('ordered','in_progress','ready','delivered','cancelled')),
  notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lab_orders_status_due ON lab_orders(status, expected_at);
CREATE TABLE IF NOT EXISTS inventory_items (
  id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE, category TEXT NOT NULL DEFAULT '',
  unit TEXT NOT NULL DEFAULT 'unit', low_stock_threshold INTEGER NOT NULL DEFAULT 0 CHECK(low_stock_threshold >= 0),
  archived_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS inventory_batches (
  id TEXT PRIMARY KEY, item_id TEXT NOT NULL REFERENCES inventory_items(id), batch_code TEXT NOT NULL DEFAULT '',
  expires_on TEXT, received_on TEXT NOT NULL, quantity_received INTEGER NOT NULL CHECK(quantity_received > 0),
  quantity_remaining INTEGER NOT NULL CHECK(quantity_remaining >= 0), unit_cost_paise INTEGER NOT NULL DEFAULT 0 CHECK(unit_cost_paise >= 0),
  created_at TEXT NOT NULL, UNIQUE(item_id, batch_code, received_on)
);
CREATE INDEX IF NOT EXISTS idx_inventory_batches_item_expiry ON inventory_batches(item_id, expires_on);
CREATE TABLE IF NOT EXISTS inventory_movements (
  id TEXT PRIMARY KEY, item_id TEXT NOT NULL REFERENCES inventory_items(id), batch_id TEXT REFERENCES inventory_batches(id),
  movement_type TEXT NOT NULL CHECK(movement_type IN ('purchase','use','adjustment','expired','replacement')),
  quantity_delta INTEGER NOT NULL CHECK(quantity_delta <> 0), movement_date TEXT NOT NULL,
  unit_cost_paise INTEGER NOT NULL DEFAULT 0 CHECK(unit_cost_paise >= 0), expense_id TEXT,
  reason TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_inventory_movements_date ON inventory_movements(movement_date);
CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY, category TEXT NOT NULL CHECK(category IN ('lab','inventory','utilities','rent','other')),
  amount_paise INTEGER NOT NULL CHECK(amount_paise > 0), expense_date TEXT NOT NULL,
  description TEXT NOT NULL, lab_order_id TEXT REFERENCES lab_orders(id), inventory_movement_id TEXT REFERENCES inventory_movements(id),
  correction_of TEXT REFERENCES expenses(id), correction_reason TEXT NOT NULL DEFAULT '', voided_at TEXT, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date);
CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY, event_type TEXT NOT NULL, record_type TEXT NOT NULL, record_id TEXT NOT NULL,
  summary TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at);
CREATE TABLE IF NOT EXISTS app_state (
  key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS operation_requests (
  request_id TEXT PRIMARY KEY, operation TEXT NOT NULL, result_json TEXT NOT NULL, created_at TEXT NOT NULL
);
`;
