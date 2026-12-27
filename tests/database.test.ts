import { afterEach, describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ClinicDatabase } from '../electron/database/connection.js';
import { openEncryptedDatabase } from '../electron/database/connection.js';
import { createEncryptedSnapshot } from '../electron/database/snapshot.js';
import { decryptBackup, encryptBackup } from '../electron/backup/format.js';

const temporaryDirectories: string[] = [];
const openDatabases: ClinicDatabase[] = [];

afterEach(() => {
  for (const database of openDatabases.splice(0)) database.close();
  for (const directory of temporaryDirectories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

function temporaryDatabasePath(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mcr-encryption-test-'));
  temporaryDirectories.push(directory);
  return path.join(directory, 'clinic.mcrdb');
}

describe('encrypted SQLCipher database', () => {
  it('creates an encrypted database and reopens it with the same key', () => {
    const databasePath = temporaryDatabasePath();
    const key = randomBytes(32);
    const first = openEncryptedDatabase(databasePath, key);
    first.prepare("INSERT INTO clinic_settings(id, clinic_name, updated_at) VALUES (1, ?, ?)")
      .run('Fictional MCR Test Clinic', '2026-12-26T00:00:00.000Z');
    first.close();

    const bytes = fs.readFileSync(databasePath);
    expect(bytes.subarray(0, 16).toString('utf8')).not.toBe('SQLite format 3\u0000');

    const reopened = openEncryptedDatabase(databasePath, key);
    openDatabases.push(reopened);
    expect(reopened.prepare('SELECT clinic_name FROM clinic_settings WHERE id = 1').get())
      .toEqual({ clinic_name: 'Fictional MCR Test Clinic' });
  });

  it('rejects an incorrect key without deleting the database', () => {
    const databasePath = temporaryDatabasePath();
    const database = openEncryptedDatabase(databasePath, randomBytes(32));
    database.close();
    const originalLength = fs.statSync(databasePath).size;

    expect(() => openEncryptedDatabase(databasePath, randomBytes(32))).toThrow();
    expect(fs.statSync(databasePath).size).toBe(originalLength);
  });

  it('rejects a malformed key before opening the database', () => {
    expect(() => openEncryptedDatabase(temporaryDatabasePath(), randomBytes(16)))
      .toThrow('Database key must be exactly 32 bytes.');
  });

  it('creates a SQLCipher-readable online backup snapshot', async () => {
    const databasePath = temporaryDatabasePath();
    const key = randomBytes(32);
    const database = openEncryptedDatabase(databasePath, key);
    openDatabases.push(database);
    database.prepare("INSERT INTO clinic_settings(id, clinic_name, updated_at) VALUES (1, 'Snapshot Clinic', ?)")
      .run('2026-12-26T00:00:00.000Z');
    const snapshotPath = path.join(path.dirname(databasePath), 'snapshot.mcrdb');
    createEncryptedSnapshot(database, snapshotPath);
    const snapshot = openEncryptedDatabase(snapshotPath, key);
    openDatabases.push(snapshot);
    expect(snapshot.prepare('SELECT clinic_name FROM clinic_settings WHERE id = 1').get())
      .toEqual({ clinic_name: 'Snapshot Clinic' });
  });

  it('encrypts a portable backup and rejects wrong passphrases and tampering', async () => {
    const databasePath = temporaryDatabasePath();
    const databaseKey = randomBytes(32);
    const database = openEncryptedDatabase(databasePath, databaseKey);
    openDatabases.push(database);
    const payload = { createdAt: '2026-12-26T00:00:00.000Z', schemaVersion: 1, databaseKeyHex: databaseKey.toString('hex'), databaseBase64: fs.readFileSync(databasePath).toString('base64') };
    const backup = await encryptBackup(payload, 'fictional recovery passphrase 456');
    expect((await decryptBackup(backup, 'fictional recovery passphrase 456')).databaseKeyHex).toBe(databaseKey.toString('hex'));
    await expect(decryptBackup(backup, 'incorrect fictional passphrase')).rejects.toThrow('Backup could not be authenticated.');
    const tampered = Buffer.from(backup);
    tampered[tampered.byteLength - 1] ^= 0xff;
    await expect(decryptBackup(tampered, 'fictional recovery passphrase 456')).rejects.toThrow('Backup could not be authenticated.');
  }, 30_000);
});
