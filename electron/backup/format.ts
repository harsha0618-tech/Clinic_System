import { createCipheriv, createDecipheriv, randomBytes, scrypt as scryptCallback } from 'node:crypto';

const MAGIC = Buffer.from('MCRBAK01', 'ascii');
const HEADER_VERSION = 1;
const KDF_N = 1 << 17;
const KDF_R = 8;
const KDF_P = 1;
const MAX_BACKUP_BYTES = 1024 * 1024 * 1024;

export type BackupPayload = { createdAt: string; schemaVersion: number; databaseKeyHex: string; databaseBase64: string };
type Header = { version: number; createdAt: string; salt: string; iv: string; kdf: 'scrypt'; n: number; r: number; p: number };

function derive(passphrase: string, salt: Buffer): Promise<Buffer> {
  if (passphrase.length < 12 || passphrase.length > 256) return Promise.reject(new Error('Recovery passphrase length is invalid.'));
  return new Promise((resolve, reject) => {
    scryptCallback(passphrase, salt, 32, { N: KDF_N, r: KDF_R, p: KDF_P, maxmem: 256 * 1024 * 1024 }, (error, key) => {
      if (error) reject(error); else resolve(key);
    });
  });
}

function makeEnvelope(payload: BackupPayload, key: Buffer, salt: Buffer): Buffer {
  if (key.byteLength !== 32 || salt.byteLength !== 16) throw new Error('Backup key material is invalid.');
  const iv = randomBytes(12);
  const header: Header = { version: HEADER_VERSION, createdAt: payload.createdAt, salt: salt.toString('base64'), iv: iv.toString('base64'), kdf: 'scrypt', n: KDF_N, r: KDF_R, p: KDF_P };
  const headerBytes = Buffer.from(JSON.stringify(header), 'utf8');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(headerBytes.byteLength);
  const aad = Buffer.concat([MAGIC, length, headerBytes]);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([aad, cipher.getAuthTag(), ciphertext]);
}

export async function encryptBackup(payload: BackupPayload, recoveryPassphrase: string): Promise<Buffer> {
  const salt = randomBytes(16);
  const key = await derive(recoveryPassphrase, salt);
  try { return makeEnvelope(payload, key, salt); }
  finally { key.fill(0); }
}

export async function encryptBackupWithKey(payload: BackupPayload, backupKey: Buffer, salt: Buffer): Promise<Buffer> {
  return makeEnvelope(payload, backupKey, salt);
}

function parseEnvelope(bytes: Buffer): { header: Header; headerBytes: Buffer; aad: Buffer; tag: Buffer; ciphertext: Buffer } {
  if (bytes.byteLength < 8 + 4 + 16 + 1 || bytes.byteLength > MAX_BACKUP_BYTES) throw new Error('Backup file size is invalid.');
  if (!bytes.subarray(0, 8).equals(MAGIC)) throw new Error('This is not a supported MCR encrypted backup.');
  const headerLength = bytes.readUInt32BE(8);
  if (headerLength < 32 || headerLength > 4096 || bytes.byteLength < 12 + headerLength + 16) throw new Error('Backup header is invalid.');
  const headerBytes = bytes.subarray(12, 12 + headerLength);
  let header: Header;
  try { header = JSON.parse(headerBytes.toString('utf8')) as Header; }
  catch { throw new Error('Backup header is damaged.'); }
  if (header.version !== HEADER_VERSION || header.kdf !== 'scrypt' || header.n !== KDF_N || header.r !== KDF_R || header.p !== KDF_P || typeof header.createdAt !== 'string') throw new Error('Backup format version or key settings are not supported.');
  const salt = Buffer.from(header.salt, 'base64');
  const iv = Buffer.from(header.iv, 'base64');
  if (salt.byteLength !== 16 || iv.byteLength !== 12) throw new Error('Backup key metadata is invalid.');
  return { header, headerBytes, aad: bytes.subarray(0, 12 + headerLength), tag: bytes.subarray(12 + headerLength, 28 + headerLength), ciphertext: bytes.subarray(28 + headerLength) };
}

function decodePayload(plaintext: Buffer): BackupPayload {
  let payload: BackupPayload;
  try { payload = JSON.parse(plaintext.toString('utf8')) as BackupPayload; }
  catch { throw new Error('Backup data is damaged.'); }
  if (!payload || typeof payload.createdAt !== 'string' || !Number.isInteger(payload.schemaVersion) || !/^[0-9a-f]{64}$/i.test(payload.databaseKeyHex) || typeof payload.databaseBase64 !== 'string') throw new Error('Backup data is incomplete.');
  const databaseBytes = Buffer.from(payload.databaseBase64, 'base64');
  if (databaseBytes.byteLength < 100 || databaseBytes.toString('utf8', 0, 16) === 'SQLite format 3\u0000') throw new Error('Backup database is missing or not encrypted.');
  return payload;
}

function decryptEnvelope(bytes: Buffer, key: Buffer): BackupPayload {
  const envelope = parseEnvelope(bytes);
  const iv = Buffer.from(envelope.header.iv, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(envelope.aad);
  decipher.setAuthTag(envelope.tag);
  try { return decodePayload(Buffer.concat([decipher.update(envelope.ciphertext), decipher.final()])); }
  catch { throw new Error('Backup could not be authenticated. Check the recovery passphrase or file integrity.'); }
}

export async function decryptBackup(bytes: Buffer, recoveryPassphrase: string): Promise<BackupPayload> {
  const material = await decryptBackupWithRecoveryKey(bytes, recoveryPassphrase);
  try { return material.payload; }
  finally { material.backupKey.fill(0); }
}

export async function decryptBackupWithRecoveryKey(bytes: Buffer, recoveryPassphrase: string): Promise<{ payload: BackupPayload; backupKey: Buffer; salt: Buffer }> {
  const envelope = parseEnvelope(bytes);
  const salt = Buffer.from(envelope.header.salt, 'base64');
  const backupKey = await derive(recoveryPassphrase, salt);
  try { return { payload: decryptEnvelope(bytes, backupKey), backupKey, salt }; }
  catch (error) { backupKey.fill(0); throw error; }
}

export function decryptBackupWithKey(bytes: Buffer, backupKey: Buffer): BackupPayload {
  if (backupKey.byteLength !== 32) throw new Error('Protected backup key is invalid.');
  return decryptEnvelope(bytes, backupKey);
}
