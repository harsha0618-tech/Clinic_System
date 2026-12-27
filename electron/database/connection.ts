import Database from 'better-sqlite3-multiple-ciphers';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { schemaSql, SCHEMA_VERSION } from './schema.js';

export type ClinicDatabase = InstanceType<typeof Database>;

function configureSqlCipher(db: ClinicDatabase): void {
  db.pragma("cipher = 'sqlcipher'");
  db.pragma('legacy = 4');
}

export function openEncryptedDatabase(databasePath: string, key: Buffer): ClinicDatabase {
  if (key.byteLength !== 32) throw new Error('Database key must be exactly 32 bytes.');
  fs.mkdirSync(path.dirname(databasePath), { recursive: true });
  const isNew = !fs.existsSync(databasePath) || fs.statSync(databasePath).size === 0;
  const db = new Database(databasePath);
  try {
    configureSqlCipher(db);
    if (isNew) {
      const hexKey = key.toString('hex');
      db.pragma(`rekey = "x'${hexKey}'"`);
    } else {
      const hexKey = key.toString('hex');
      db.pragma(`key = "x'${hexKey}'"`);
      db.prepare('SELECT count(*) AS count FROM sqlite_master').get();
    }
    db.pragma('foreign_keys = ON');
    db.pragma('busy_timeout = 5000');
    db.pragma('journal_mode = WAL');
    db.exec(schemaSql);
    const clinicColumns = db.pragma('table_info(clinic_settings)') as Array<{ name: string }>;
    if (!clinicColumns.some((column) => column.name === 'doctor_qualifications')) {
      db.exec("ALTER TABLE clinic_settings ADD COLUMN doctor_qualifications TEXT NOT NULL DEFAULT ''");
    }
    const billColumns = db.pragma('table_info(bill_snapshots)') as Array<{ name: string }>;
    if (!billColumns.some((column) => column.name === 'doctor_qualifications')) db.exec("ALTER TABLE bill_snapshots ADD COLUMN doctor_qualifications TEXT NOT NULL DEFAULT ''");
    if (!billColumns.some((column) => column.name === 'patient_phone')) db.exec("ALTER TABLE bill_snapshots ADD COLUMN patient_phone TEXT NOT NULL DEFAULT ''");
    const patientColumns = db.pragma('table_info(patients)') as Array<{ name: string }>;
    if (!patientColumns.some((column) => column.name === 'additional_phone')) db.exec("ALTER TABLE patients ADD COLUMN additional_phone TEXT NOT NULL DEFAULT ''");
    db.prepare('INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (?, ?)')
      .run(SCHEMA_VERSION, new Date().toISOString());
    return db;
  } catch (error) {
    db.close();
    if (isNew) {
      for (const suffix of ['', '-wal', '-shm']) {
        try { fs.rmSync(databasePath + suffix, { force: true }); } catch { /* best effort cleanup of failed first-run files */ }
      }
    }
    throw error;
  }
}

export function createDatabaseKey(): Buffer {
  return randomBytes(32);
}
