import { afterEach, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openEncryptedDatabase, type ClinicDatabase } from '../electron/database/connection.js';
import { addClinicExpense, adjustInventory, correctExpense, createInventoryItem, createPatient, disposeExpiredInventory, getPatientHistory, getSavedBill, getSetupState, initializeClinic, inventoryAlerts, inventoryMovements, inventoryPurchases, listInventory, listLabOrders, recordLabPayment, recordPatientPayment, recordVisit, revenueHistory, revenueSummary, searchPatients, updateLabOrder, useInventory } from '../electron/services/clinic.js';

const openDatabases: ClinicDatabase[] = [];
const temporaryDirectories: string[] = [];
afterEach(() => {
  for (const database of openDatabases.splice(0)) database.close();
  for (const directory of temporaryDirectories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

function makeClinic(): ClinicDatabase {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mcr-clinic-test-'));
  temporaryDirectories.push(directory);
  const database = openEncryptedDatabase(path.join(directory, 'clinic.mcrdb'), randomBytes(32));
  openDatabases.push(database);
  initializeClinic(database, { clinicName: 'Fictional Test Dental', doctorName: 'Dr Test', address: '', phone: '', email: 'doctor@example.test', password: 'not-a-real-clinic-password-123', backupPassphrase: 'fictional-recovery-test-phrase' }, 'argon2id-test-hash', 'test-salt');
  return database;
}

function newPatient(db: ClinicDatabase, requestId = randomUUID()) {
  return createPatient(db, {
    requestId, name: 'Asha Testpatient', age: 27, gender: 'female', phone: '0000000000',
    medicalHistory: 'Fictional test record', treatment: 'Fictional filling', feePaise: 10_000,
    paidPaise: 4_000, paymentMethod: 'cash'
  });
}

describe('clinic setup and patient ledger', () => {
  it('creates the doctor account only once', () => {
    const db = makeClinic();
    expect(getSetupState(db)).toEqual({ configured: true, clinicName: 'Fictional Test Dental' });
    expect(() => initializeClinic(db, { clinicName: 'Second clinic', doctorName: 'Doctor', email: 'doctor2@example.test', password: 'another-long-password', backupPassphrase: 'another-long-recovery-phrase', address: '', phone: '' }, 'test', 'other-salt'))
      .toThrow('Clinic setup is already complete.');
  });

  it('assigns a patient ID transactionally and makes duplicate saves idempotent', () => {
    const db = makeClinic();
    const requestId = randomUUID();
    const result = newPatient(db, requestId);
    expect(result.patientId).toMatch(/^MCR\d{6}$/);
    expect(result.balancePaise).toBe(6_000);
    expect(newPatient(db, requestId)).toMatchObject({ patientId: result.patientId, replayed: true });
    expect((db.prepare('SELECT count(*) AS count FROM patients').get() as { count: number }).count).toBe(1);
    expect((db.prepare('SELECT count(*) AS count FROM payments').get() as { count: number }).count).toBe(1);
  });

  it('calculates visits and payment-only records from the ledger', () => {
    const db = makeClinic();
    const first = newPatient(db);
    const visit = recordVisit(db, {
      requestId: randomUUID(), patientId: first.patientId, treatment: 'Fictional crown follow-up', clinicalNotes: '',
      feePaise: 5_000, paidPaise: 7_000, paymentMethod: 'upi'
    });
    expect(visit.balancePaise).toBe(4_000);
    const payment = recordPatientPayment(db, { requestId: randomUUID(), patientId: first.patientId, amountPaise: 2_500, method: 'cash' });
    expect(payment.balancePaise).toBe(1_500);
    expect(() => recordPatientPayment(db, { requestId: randomUUID(), patientId: first.patientId, amountPaise: 1_501, method: 'cash' })).toThrow('Payment cannot exceed the outstanding balance.');
    const history = getPatientHistory(db, first.patientId);
    expect(history?.visits).toHaveLength(2);
    expect(history?.payments).toHaveLength(3);
    expect(history?.patient.balancePaise).toBe(1_500);
    expect(searchPatients(db, 'Asha Test')).toHaveLength(1);
    expect(getSavedBill(db, visit.billNumber)).toMatchObject({ feePaise: 5_000, paidPaise: 7_000, balancePaise: 4_000 });
    expect(getSavedBill(db, first.billNumber)).toMatchObject({ balancePaise: 6_000 });
  });

  it('rejects an overpayment before any registration writes', () => {
    const db = makeClinic();
    expect(() => createPatient(db, {
      requestId: randomUUID(), name: 'Fictional Person', age: 35, gender: 'other', phone: '', medicalHistory: '', treatment: '', feePaise: 100, paidPaise: 101, paymentMethod: 'cash'
    })).toThrow();
    expect((db.prepare('SELECT count(*) AS count FROM patients').get() as { count: number }).count).toBe(0);
  });

  it('creates linked lab orders, flags overdue work and records actual cash expenses once', () => {
    const db = makeClinic();
    const patient = createPatient(db, {
      requestId: randomUUID(), name: 'Asha Lab Test', age: 29, gender: 'female', phone: '', medicalHistory: '', treatment: 'Fictional crown',
      feePaise: 0, paidPaise: 0, paymentMethod: 'cash',
      labOrder: { labName: 'Fictional Lab', itemDescription: 'Porcelain crown', expectedAt: '2020-01-01', estimatedCostPaise: 5_000 }
    });
    const overdue = listLabOrders(db, 'overdue');
    expect(overdue).toHaveLength(1);
    expect(overdue[0]).toMatchObject({ patientId: patient.patientId, itemDescription: 'Porcelain crown', paidPaise: 0 });
    const orderId = String(overdue[0].id);
    recordLabPayment(db, { requestId: randomUUID(), orderId, amountPaise: 2_000 });
    expect(() => recordLabPayment(db, { requestId: randomUUID(), orderId, amountPaise: 3_001 })).toThrow('Lab payment would exceed the recorded order cost.');
    updateLabOrder(db, { id: orderId, status: 'delivered', actualCostPaise: 6_000 });
    recordLabPayment(db, { requestId: randomUUID(), orderId, amountPaise: 3_000 });
    expect(listLabOrders(db, 'delivered')[0]).toMatchObject({ status: 'delivered', paidPaise: 5_000, actualCostPaise: 6_000 });
    expect((db.prepare("SELECT SUM(amount_paise) AS amount FROM expenses WHERE category = 'lab'").get() as { amount: number }).amount).toBe(5_000);
  });

  it('tracks stock batches, expiry, stock usage and corrections with a movement history', () => {
    const db = makeClinic();
    const item = createInventoryItem(db, {
      name: 'Fictional dental gloves', category: 'PPE', unit: 'box', threshold: 5,
      initialBatch: { quantity: 10, unitCostPaise: 100, amountPaidPaise: 1_000, batchCode: 'OLD', expiresOn: '2020-01-01', purchaseDate: '2020-01-01' }
    });
    const inventoryItem = String(item.itemId);
    expect(listInventory(db)[0]).toMatchObject({ usableQuantity: 0, expiredQuantity: 10, threshold: 5 });
    expect(inventoryAlerts(db).map((alert) => alert.alertType)).toContain('expired');
    disposeExpiredInventory(db, { batchId: String(item.batchId), quantity: 3, reason: 'Expired stock disposal test' });
    expect(listInventory(db)[0]).toMatchObject({ expiredQuantity: 7 });
    adjustInventory(db, { itemId: inventoryItem, delta: 2, reason: 'Fictional count correction' });
    expect(listInventory(db)[0]).toMatchObject({ usableQuantity: 2 });
    useInventory(db, { itemId: inventoryItem, quantity: 1, reason: 'Fictional procedure use' });
    expect(listInventory(db)[0]).toMatchObject({ usableQuantity: 1 });
    expect(inventoryMovements(db, inventoryItem).length).toBe(4);
    expect(inventoryPurchases(db)).toHaveLength(1);
  });

  it('computes daily and monthly cash movement and preserves corrected expense history', () => {
    const db = makeClinic();
    const patient = newPatient(db);
    const expenses = listLabOrders(db);
    expect(expenses).toHaveLength(0);
    const created = addClinicExpense(db, { requestId: randomUUID(), category: 'utilities', amountPaise: 2_000, expenseDate: '2026-12-26', description: 'Fictional utility bill' });
    const corrected = correctExpense(db, { expenseId: created.expenseId, amountPaise: 1_500, reason: 'Corrected fictional amount' });
    expect(corrected.replacementId).toBeTruthy();
    const summary = revenueSummary(db, '2026-12-26');
    expect(summary).toMatchObject({ dailyCollectionsPaise: 4_000, dailyExpensesPaise: 1_500, dailyNetPaise: 2_500, monthlyCollectionsPaise: 4_000 });
    expect(revenueHistory(db, '2026-12-25', '2026-12-26')).toMatchObject([
      { date: '2026-12-26', collectionsPaise: 4_000, otherExpensePaise: 1_500, netPaise: 2_500 },
      { date: '2026-12-25', collectionsPaise: 0, netPaise: 0 }
    ]);
    expect(getPatientHistory(db, patient.patientId)?.patient.balancePaise).toBe(6_000);
  });
});
