import { app, BrowserWindow, dialog, ipcMain, safeStorage, shell } from 'electron';
import { randomBytes } from 'node:crypto';
import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { scrypt as scryptCallback } from 'node:crypto';
import { CodeChallengeMethod, OAuth2Client, type Credentials } from 'google-auth-library';
import { google } from 'googleapis';
import { SCHEMA_VERSION } from './database/schema.js';
import { createEncryptedSnapshot } from './database/snapshot.js';
import { decryptBackupWithRecoveryKey, decryptBackupWithKey, encryptBackupWithKey, type BackupPayload } from './backup/format.js';
import fs from 'node:fs';
import path from 'node:path';
import argon2 from 'argon2';
import { z } from 'zod';
import { createDatabaseKey, openEncryptedDatabase, type ClinicDatabase } from './database/connection.js';
import { addClinicExpense, adjustInventory, clinicDashboard, correctExpense, createInventoryItem, createPatient, disposeExpiredInventory, getAccountForLogin, getClinicSettings, getPatientHistory, getSavedBill, getSetupState, initializeClinic, inventoryAlerts, inventoryMovements, inventoryPurchases, listExpenses, listInventory, listLabOrders, recordLabPayment, recordPatientPayment, recordVisit, replaceExpiredInventory, restockInventory, revenueHistory, revenueSummary, searchPatients, setupSchema, updateClinicSettings, updateDoctorPasswordHash, updateInventoryItem, updateLabOrder, useInventory } from './services/clinic.js';

app.setName('HarshaForge System');
// Keep the database directory used by installed MCR System versions. Renaming
// the visible app must not make the existing encrypted clinic database vanish.
app.setPath('userData', path.join(app.getPath('appData'), 'MCR System'));

let mainWindow: BrowserWindow | null = null;
let database: ClinicDatabase | null = null;
let databaseKey: Buffer | null = null;
let backupKeySalt: Buffer | null = null;
let databaseReady = false;
let activeSession: { token: string; lastActivity: number } | null = null;
let loginFailures = 0;
let blockedUntil = 0;
let lastBackupFailure = '';
let automaticBackupTimer: NodeJS.Timeout | null = null;
let driveOAuthClient: OAuth2Client | null = null;
let driveBusy = false;
const passwordResetChallenges = new Map<string, { digest: Buffer; expiresAt: number; resendAfter: number; attempts: number }>();
const sessionTimeoutMs = 10 * 60 * 1000;

type DriveOAuthConfig = { clientId: string; clientSecret: string };
type DriveTokens = Credentials;

function loadDriveOAuthConfig(): DriveOAuthConfig {
  const override = process.env.MCR_GOOGLE_OAUTH_FILE;
  const directory = path.join(app.getPath('home'), 'AppData', 'Local', 'MCR Dev Credentials');
  const candidates = override ? [override] : fs.readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.json'))
    .map((entry) => path.join(directory, entry.name));
  if (candidates.length !== 1) throw new Error('Place one Google OAuth desktop JSON file in the MCR Dev Credentials folder, or set MCR_GOOGLE_OAUTH_FILE.');
  const raw = JSON.parse(fs.readFileSync(candidates[0], 'utf8')) as { installed?: { client_id?: string; client_secret?: string } };
  const credentials = raw.installed;
  if (!credentials?.client_id || !credentials.client_secret) throw new Error('The Google OAuth file must contain installed desktop credentials.');
  return { clientId: credentials.client_id, clientSecret: credentials.client_secret };
}

function createDriveOAuthClient(redirectUri: string): OAuth2Client {
  const config = loadDriveOAuthConfig();
  return new OAuth2Client(config.clientId, config.clientSecret, redirectUri);
}

async function getDriveClient(): Promise<OAuth2Client> {
  if (driveOAuthClient) return driveOAuthClient;
  const client = createDriveOAuthClient('http://127.0.0.1');
  const token = JSON.parse(await loadProtectedText('google-drive-tokens.dpapi')) as DriveTokens;
  client.setCredentials(token);
  client.on('tokens', (next) => {
    const combined = { ...client.credentials, ...next };
    void persistProtectedText('google-drive-tokens.dpapi', JSON.stringify(combined));
  });
  driveOAuthClient = client;
  return client;
}

async function connectGoogleDrive(): Promise<{ connected: boolean; account: string }> {
  if (driveBusy) throw new Error('A Google Drive operation is already running.');
  driveBusy = true;
  const server = createServer();
  try {
    const config = loadDriveOAuthConfig();
    const redirectUri = await new Promise<string>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        if (!address || typeof address === 'string') return reject(new Error('Could not open a local OAuth callback port.'));
        resolve(`http://127.0.0.1:${address.port}/oauth2callback`);
      });
    });
    const client = new OAuth2Client(config.clientId, config.clientSecret, redirectUri);
    const pkce = await client.generateCodeVerifierAsync();
    const state = randomBytes(24).toString('base64url');
    const authorizationUrl = client.generateAuthUrl({ access_type: 'offline', prompt: 'consent', scope: ['https://www.googleapis.com/auth/drive.file', 'https://www.googleapis.com/auth/gmail.send'], state, code_challenge: pkce.codeChallenge, code_challenge_method: CodeChallengeMethod.S256 });
    const callback = new Promise<{ code: string; state: string }>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Google Drive authorization timed out.')), 5 * 60_000);
      server.on('request', (request, response) => {
        const url = new URL(request.url ?? '/', redirectUri);
        const code = url.searchParams.get('code');
        const returnedState = url.searchParams.get('state');
        const oauthError = url.searchParams.get('error');
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        response.end('<!doctype html><meta charset="utf-8"><title>MCR System</title><p>Google Drive authorization received. You can return to MCR System.</p>');
        clearTimeout(timeout);
        if (oauthError) reject(new Error('Google blocked authorization. Add this account as a test user in Google Cloud under Google Auth Platform → Audience, then reconnect.'));
        else if (!code || !returnedState) reject(new Error('Google returned an incomplete authorization response.'));
        else {
          const actual = Buffer.from(returnedState);
          const expected = Buffer.from(state);
          if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) reject(new Error('Google authorization state did not match.'));
          else resolve({ code, state: returnedState });
        }
      });
    });
    await shell.openExternal(authorizationUrl);
    const result = await callback;
    const tokens = (await client.getToken({ code: result.code, codeVerifier: pkce.codeVerifier })).tokens;
    if (!tokens.refresh_token) throw new Error('Google did not return a refresh token. Disconnect the app in your Google account and try connecting again.');
    client.setCredentials(tokens);
    await persistProtectedText('google-drive-tokens.dpapi', JSON.stringify(tokens));
    driveOAuthClient = client;
    const drive = google.drive({ version: 'v3', auth: client as never });
    const response = await drive.about.get({ fields: 'user(emailAddress)' });
    return { connected: true, account: response.data.user?.emailAddress ?? 'Google account' };
  } finally {
    await new Promise<void>((resolve) => { if (server.listening) server.close(() => resolve()); else resolve(); });
    driveBusy = false;
  }
}

async function sendPasswordResetCode(email: string): Promise<{ ok: boolean }> {
  const address = z.string().trim().email().max(254).parse(email).toLowerCase();
  const account = getAccountForLogin(database!, address);
  if (!account) return { ok: true };
  const previous = passwordResetChallenges.get(address);
  if (previous && Date.now() < previous.resendAfter) throw new Error('Wait a minute before requesting another code.');
  let client: OAuth2Client;
  try {
    client = await getDriveClient();
    if (!String(client.credentials.scope ?? '').includes('gmail.send')) client = await connectGoogleDrive().then(() => driveOAuthClient!);
  } catch {
    client = await connectGoogleDrive().then(() => driveOAuthClient!);
  }
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const digest = createHash('sha256').update(`${address}:${code}`).digest();
  passwordResetChallenges.set(address, { digest, expiresAt: Date.now() + 10 * 60_000, resendAfter: Date.now() + 60_000, attempts: 0 });
  const raw = [
    `To: ${address}`, 'Subject: HarshaForge System password reset code', 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8',
    '', `Your HarshaForge System password reset code is ${code}. It expires in 10 minutes. If you did not request this, ignore this email.`
  ].join('\r\n');
  try {
    const gmail = google.gmail({ version: 'v1', auth: client as never });
    await gmail.users.messages.send({ userId: 'me', requestBody: { raw: Buffer.from(raw).toString('base64url') } });
    return { ok: true };
  } catch {
    passwordResetChallenges.delete(address);
    throw new Error('Could not send the code. Check that your Google account is an approved tester and reconnect Google in Settings.');
  }
}

async function completePasswordReset(input: { email: string; code: string; newPassword: string }): Promise<{ ok: boolean }> {
  const values = z.object({ email: z.string().trim().email().max(254), code: z.string().regex(/^\d{6}$/), newPassword: z.string().min(12).max(256) }).parse(input);
  const address = values.email.toLowerCase();
  const challenge = passwordResetChallenges.get(address);
  const provided = createHash('sha256').update(`${address}:${values.code}`).digest();
  if (!challenge || Date.now() > challenge.expiresAt || challenge.attempts >= 5 || !timingSafeEqual(challenge.digest, provided)) {
    if (challenge) { challenge.attempts += 1; if (challenge.attempts >= 5 || Date.now() > challenge.expiresAt) passwordResetChallenges.delete(address); }
    throw new Error('The code is invalid or expired. Request a new code and try again.');
  }
  const passwordHash = await argon2.hash(values.newPassword, { type: argon2.argon2id, memoryCost: 65536, timeCost: 3, parallelism: 1 });
  const account = getAccountForLogin(database!, address);
  if (!account) throw new Error('The code is invalid or expired. Request a new code and try again.');
  updateDoctorPasswordHash(database!, passwordHash);
  passwordResetChallenges.delete(address);
  loginFailures = 0; blockedUntil = 0;
  return { ok: true };
}

function driveFolderId(): string | null {
  const row = database!.prepare("SELECT value FROM app_state WHERE key = 'drive.folder_id'").get() as { value: string } | undefined;
  return row?.value ?? null;
}

function driveFolderName(): string {
  const row = database!.prepare("SELECT value FROM app_state WHERE key = 'drive.folder_name'").get() as { value: string } | undefined;
  return row?.value || 'HarshaForge Clinic Backups';
}

function saveDriveFolderName(token: string, rawName: string): { folderName: string } {
  requireSession(token);
  const name = z.string().trim().min(1).max(100).parse(rawName);
  const id = driveFolderId();
  database!.prepare("INSERT INTO app_state(key, value, updated_at) VALUES ('drive.folder_name', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(name, new Date().toISOString());
  if (id && driveOAuthClient) {
    const drive = google.drive({ version: 'v3', auth: driveOAuthClient as never });
    void drive.files.update({ fileId: id, requestBody: { name }, fields: 'id,name' }).catch(() => undefined);
  }
  return { folderName: name };
}

async function ensureDriveFolder(client: OAuth2Client): Promise<string> {
  const drive = google.drive({ version: 'v3', auth: client as never });
  const cached = driveFolderId();
  if (cached) {
    try {
      await drive.files.get({ fileId: cached, fields: 'id,mimeType,trashed' });
      await drive.files.update({ fileId: cached, requestBody: { name: driveFolderName() }, fields: 'id,name' });
      return cached;
    } catch { /* recreate a missing/revoked app folder */ }
  }
  const name = driveFolderName().replaceAll("'", "\\'");
  const found = await drive.files.list({ q: `name = '${name}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`, spaces: 'drive', fields: 'files(id,name)', pageSize: 10 });
  let folderId = found.data.files?.[0]?.id;
  if (!folderId) {
    const created = await drive.files.create({ requestBody: { name: driveFolderName(), mimeType: 'application/vnd.google-apps.folder' }, fields: 'id' });
    folderId = created.data.id ?? undefined;
  }
  if (!folderId) throw new Error('Google Drive did not create a backup folder.');
  database!.prepare("INSERT INTO app_state(key, value, updated_at) VALUES ('drive.folder_id', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(folderId, new Date().toISOString());
  return folderId;
}

async function driveStatus(): Promise<{ connected: boolean; account: string; folderName: string; location: string; backups: Array<{ id: string; fileName: string; createdAt: string; sizeBytes: number }> }> {
  try {
    const client = await getDriveClient();
    const drive = google.drive({ version: 'v3', auth: client as never });
    const about = await drive.about.get({ fields: 'user(emailAddress)' });
    const folderId = driveFolderId();
    if (!folderId) return { connected: true, account: about.data.user?.emailAddress ?? 'Google account', folderName: driveFolderName(), location: `My Drive / ${driveFolderName()}`, backups: [] };
    const response = await drive.files.list({ q: `'${folderId}' in parents and trashed = false`, orderBy: 'createdTime desc', pageSize: 100, fields: 'files(id,name,mimeType,size,createdTime)' });
    const backups = (response.data.files ?? []).filter((file) => file.id && file.name?.endsWith('.mcrbak')).map((file) => ({ id: file.id!, fileName: file.name!, createdAt: file.createdTime ?? '', sizeBytes: Number(file.size ?? 0) }));
    return { connected: true, account: about.data.user?.emailAddress ?? 'Google account', folderName: driveFolderName(), location: `My Drive / ${driveFolderName()}`, backups };
  } catch { return { connected: false, account: '', folderName: driveFolderName(), location: `My Drive / ${driveFolderName()}`, backups: [] }; }
}

async function uploadDriveBackup(token?: string, existing?: { fileName: string; createdAt: string; sizeBytes: number }): Promise<{ fileName: string; sizeBytes: number }> {
  if (token) requireSession(token);
  const local = existing ?? await createLocalBackup();
  const client = await getDriveClient();
  const folderId = await ensureDriveFolder(client);
  const drive = google.drive({ version: 'v3', auth: client as never });
  const filePath = path.join(backupsDirectory(), local.fileName);
  const response = await drive.files.create({ requestBody: { name: local.fileName, parents: [folderId], mimeType: 'application/octet-stream' }, media: { mimeType: 'application/octet-stream', body: fs.createReadStream(filePath) }, fields: 'id,name,size,md5Checksum' });
  if (!response.data.id || Number(response.data.size ?? 0) !== local.sizeBytes) throw new Error('Google Drive upload size verification failed.');
  if (response.data.md5Checksum) {
    const expected = createHash('md5').update(fs.readFileSync(filePath)).digest('hex');
    if (response.data.md5Checksum !== expected) throw new Error('Google Drive checksum verification failed.');
  }
  if (response.data.id) database!.prepare("INSERT INTO app_state(key, value, updated_at) VALUES ('drive.last_upload_id', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(response.data.id, new Date().toISOString());
  return { fileName: local.fileName, sizeBytes: local.sizeBytes };
}

async function downloadDriveBackup(token: string | undefined, fileId: string, recoveryPassphrase: string): Promise<{ ok: boolean; fileName: string }> {
  if (getSetupState(database!).configured) {
    if (!token) throw new Error('Sign in before restoring a clinic backup.');
    requireSession(token);
  }
  const safeId = z.string().min(5).max(256).parse(fileId);
  const client = await getDriveClient();
  const drive = google.drive({ version: 'v3', auth: client as never });
  const metadata = await drive.files.get({ fileId: safeId, fields: 'id,name,mimeType,size,parents' });
  if (!metadata.data.name?.endsWith('.mcrbak') || !metadata.data.parents?.includes(driveFolderId() ?? '')) throw new Error('Selected file is not an MCR backup in the configured Drive folder.');
  const response = await drive.files.get({ fileId: safeId, alt: 'media' }, { responseType: 'arraybuffer' });
  const bytes = Buffer.isBuffer(response.data) ? response.data : Buffer.from(response.data as ArrayBuffer);
  if (Number(metadata.data.size ?? -1) !== bytes.byteLength) throw new Error('Downloaded backup size verification failed.');
  const checked = await decryptBackupWithRecoveryKey(bytes, z.string().min(12).max(256).parse(recoveryPassphrase));
  checked.backupKey.fill(0);
  const localPath = path.join(backupsDirectory(), path.basename(metadata.data.name ?? 'MCR-Drive.mcrbak'));
  atomicWrite(localPath, bytes);
  return restoreBackup(token, recoveryPassphrase, localPath);
}

async function disconnectGoogleDrive(token: string): Promise<{ ok: boolean }> {
  requireSession(token);
  driveOAuthClient = null;
  fs.rmSync(protectedSecretPath('google-drive-tokens.dpapi'), { force: true });
  database!.prepare("DELETE FROM app_state WHERE key IN ('drive.folder_id', 'drive.last_upload_id')").run();
  return { ok: true };
}

async function deriveBackupKey(passphrase: string, salt: Buffer): Promise<Buffer> {
  return await new Promise<Buffer>((resolve, reject) => {
    scryptCallback(passphrase, salt, 32, { N: 1 << 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 }, (error, key) => {
      if (error) reject(error); else resolve(key);
    });
  });
}

function protectedSecretPath(name: string): string {
  return path.join(app.getPath('userData'), name);
}

async function persistProtectedSecret(name: string, secret: Buffer): Promise<void> {
  const destination = protectedSecretPath(name);
  const temporary = `${destination}.${randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(temporary, await safeStorage.encryptStringAsync(secret.toString('hex')), { flag: 'wx' });
  fs.renameSync(temporary, destination);
}

async function loadProtectedSecret(name: string): Promise<Buffer> {
  const encrypted = fs.readFileSync(protectedSecretPath(name));
  const decoded = await safeStorage.decryptStringAsync(encrypted);
  const key = Buffer.from(decoded.result, 'hex');
  if (key.byteLength !== 32) { key.fill(0); throw new Error('Protected key data is invalid.'); }
  if (decoded.shouldReEncrypt) await persistProtectedSecret(name, key);
  return key;
}

async function persistProtectedText(name: string, value: string): Promise<void> {
  const destination = protectedSecretPath(name);
  const temporary = `${destination}.${randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(temporary, await safeStorage.encryptStringAsync(value), { flag: 'wx' });
  fs.renameSync(temporary, destination);
}

async function loadProtectedText(name: string): Promise<string> {
  const encrypted = fs.readFileSync(protectedSecretPath(name));
  const decoded = await safeStorage.decryptStringAsync(encrypted);
  if (decoded.shouldReEncrypt) await persistProtectedText(name, decoded.result);
  return decoded.result;
}

function backupsDirectory(): string {
  return path.join(app.getPath('userData'), 'backups');
}

function localBusinessDate(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

function atomicWrite(destination: string, bytes: Buffer): void {
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  const temporary = `${destination}.${randomBytes(5).toString('hex')}.tmp`;
  try {
    const descriptor = fs.openSync(temporary, 'wx');
    try { fs.writeFileSync(descriptor, bytes); fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
    fs.renameSync(temporary, destination);
  } catch (error) {
    try { fs.rmSync(temporary, { force: true }); } catch { /* best effort cleanup of an incomplete backup */ }
    throw error;
  }
}

function removeOldBackups(): void {
  const files = fs.readdirSync(backupsDirectory(), { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.mcrbak'))
    .map((entry) => ({ name: entry.name, created: fs.statSync(path.join(backupsDirectory(), entry.name)).mtimeMs }))
    .sort((a, b) => b.created - a.created);
  for (const file of files.slice(30)) fs.rmSync(path.join(backupsDirectory(), file.name), { force: true });
}

function startAutomaticBackups(): void {
  if (automaticBackupTimer) clearInterval(automaticBackupTimer);
  if (getSetupState(database!).configured) {
    void runAutomaticBackup();
  }
  automaticBackupTimer = setInterval(() => {
    if (!database || !getSetupState(database).configured) return;
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
    const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? '0');
    const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? '0');
    if (hour < 22 || minute > 1) return;
    void runAutomaticBackup();
  }, 60_000);
}

async function runAutomaticBackup(): Promise<void> {
  try {
    const local = await createLocalBackup({ automatic: true });
    if (fs.existsSync(protectedSecretPath('google-drive-tokens.dpapi'))) await uploadDriveBackup(undefined, local);
    lastBackupFailure = '';
  } catch { lastBackupFailure = 'The automatic backup could not be verified or uploaded. Local clinic data remains available.'; }
}

function readBackupSalt(): Buffer {
  if (backupKeySalt?.byteLength === 16) return backupKeySalt;
  const row = database!.prepare("SELECT value FROM app_state WHERE key = 'backup.salt'").get() as { value: string } | undefined;
  if (!row) throw new Error('Backup recovery is not configured.');
  const salt = Buffer.from(row.value, 'base64');
  if (salt.byteLength !== 16) throw new Error('Backup recovery settings are damaged.');
  backupKeySalt = salt;
  return salt;
}

async function createLocalBackup(options: { automatic?: boolean } = {}): Promise<{ fileName: string; createdAt: string; sizeBytes: number }> {
  if (!database || !databaseKey || !getSetupState(database).configured) throw new Error('Complete doctor setup before creating a clinic backup.');
  fs.mkdirSync(backupsDirectory(), { recursive: true });
  const day = localBusinessDate();
  if (options.automatic) {
    const existing = fs.readdirSync(backupsDirectory()).find((name) => name === `MCR-${day}.mcrbak`);
    if (existing) {
      let checkKey: Buffer | null = null;
      let checkPath = '';
      try {
        checkKey = await loadProtectedSecret('backup-key.dpapi');
        const checked = decryptBackupWithKey(fs.readFileSync(path.join(backupsDirectory(), existing)), checkKey);
        if (checked.schemaVersion !== SCHEMA_VERSION || checked.databaseKeyHex !== databaseKey.toString('hex')) throw new Error('Daily backup does not match this clinic database.');
        checkPath = path.join(backupsDirectory(), `.verify-${randomBytes(8).toString('hex')}.mcrdb`);
        fs.writeFileSync(checkPath, Buffer.from(checked.databaseBase64, 'base64'), { flag: 'wx' });
        const verifiedDb = await validateRestoreDatabase(checkPath, databaseKey);
        verifiedDb.close();
        const stat = fs.statSync(path.join(backupsDirectory(), existing));
        return { fileName: existing, createdAt: stat.mtime.toISOString(), sizeBytes: stat.size };
      } catch {
        fs.renameSync(path.join(backupsDirectory(), existing), path.join(backupsDirectory(), `${existing}.invalid-${Date.now()}`));
      } finally {
        checkKey?.fill(0);
        if (checkPath) fs.rmSync(checkPath, { force: true });
      }
    }
  }
  const createdAt = new Date().toISOString();
  const fileName = options.automatic ? `MCR-${day}.mcrbak` : `MCR-${day}-${createdAt.slice(11, 19).replaceAll(':', '')}.mcrbak`;
  const destination = path.join(backupsDirectory(), fileName);
  const snapshotPath = path.join(backupsDirectory(), `.snapshot-${randomBytes(8).toString('hex')}.mcrdb`);
  let key: Buffer | null = null;
  try {
    createEncryptedSnapshot(database, snapshotPath);
    key = await loadProtectedSecret('backup-key.dpapi');
    const payload: BackupPayload = {
      createdAt,
      schemaVersion: SCHEMA_VERSION,
      databaseKeyHex: databaseKey.toString('hex'),
      databaseBase64: fs.readFileSync(snapshotPath).toString('base64')
    };
    const bytes = await encryptBackupWithKey(payload, key, readBackupSalt());
    const checkPath = path.join(backupsDirectory(), `.verify-${randomBytes(8).toString('hex')}.mcrdb`);
    try {
      fs.writeFileSync(checkPath, Buffer.from(payload.databaseBase64, 'base64'), { flag: 'wx' });
      const verifiedDb = await validateRestoreDatabase(checkPath, databaseKey);
      verifiedDb.close();
    } finally { fs.rmSync(checkPath, { force: true }); }
    atomicWrite(destination, bytes);
    const verified = decryptBackupWithKey(fs.readFileSync(destination), key);
    if (verified.databaseKeyHex !== payload.databaseKeyHex || verified.schemaVersion !== SCHEMA_VERSION) throw new Error('Backup verification failed.');
    database.prepare(`INSERT INTO app_state(key, value, updated_at) VALUES ('backup.last_verified', ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).run(createdAt, createdAt);
    removeOldBackups();
    return { fileName, createdAt, sizeBytes: bytes.byteLength };
  } finally {
    key?.fill(0);
    try { fs.rmSync(snapshotPath, { force: true }); } catch { /* snapshot is SQLCipher-encrypted and cleanup is best effort */ }
  }
}

function listLocalBackups(): Array<{ fileName: string; createdAt: string; sizeBytes: number }> {
  if (!fs.existsSync(backupsDirectory())) return [];
  return fs.readdirSync(backupsDirectory(), { withFileTypes: true }).filter((entry) => entry.isFile() && entry.name.endsWith('.mcrbak'))
    .map((entry) => {
      const info = fs.statSync(path.join(backupsDirectory(), entry.name));
      return { fileName: entry.name, createdAt: info.mtime.toISOString(), sizeBytes: info.size };
    }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

async function validateRestoreDatabase(temporaryPath: string, key: Buffer): Promise<ClinicDatabase> {
  const candidate = openEncryptedDatabase(temporaryPath, key);
  try {
    const integrity = candidate.pragma('integrity_check') as Array<{ integrity_check: string }>;
    if (integrity.length !== 1 || integrity[0].integrity_check !== 'ok') throw new Error('Restored database integrity check failed.');
    const foreignKeys = candidate.pragma('foreign_key_check') as Array<unknown>;
    if (foreignKeys.length > 0) throw new Error('Restored database has broken record links.');
    return candidate;
  } catch (error) {
    candidate.close();
    throw error;
  }
}

async function restoreBackup(token: string | undefined, recoveryPassphrase: string, selectedPath?: string): Promise<{ ok: boolean; fileName: string }> {
  if (getSetupState(database!).configured) {
    if (!token) throw new Error('Sign in before restoring a clinic backup.');
    requireSession(token);
  }
  let sourcePath = selectedPath;
  if (!sourcePath) {
    const picked = await dialog.showOpenDialog(mainWindow!, { title: 'Restore encrypted clinic backup', properties: ['openFile'], filters: [{ name: 'MCR encrypted backup', extensions: ['mcrbak'] }] });
    if (picked.canceled || !picked.filePaths[0]) throw new Error('Restore was cancelled.');
    sourcePath = picked.filePaths[0];
  }
  const bytes = fs.readFileSync(sourcePath);
  const restored = await decryptBackupWithRecoveryKey(bytes, recoveryPassphrase);
  const nextKey = Buffer.from(restored.payload.databaseKeyHex, 'hex');
  if (![1, 2, SCHEMA_VERSION].includes(restored.payload.schemaVersion)) { nextKey.fill(0); restored.backupKey.fill(0); throw new Error('This backup uses a database version that this application cannot restore.'); }
  const dataDirectory = app.getPath('userData');
  const databasePath = path.join(dataDirectory, 'clinic.mcrdb');
  const stagingPath = path.join(dataDirectory, `clinic.restore.${randomBytes(5).toString('hex')}.mcrdb`);
  const stagedCurrentPath = `${databasePath}.restore-next`;
  const priorPath = path.join(backupsDirectory(), `pre-restore-${Date.now()}.mcrdb`);
  const databaseKeyPath = protectedSecretPath('database-key.dpapi');
  const backupKeyPath = protectedSecretPath('backup-key.dpapi');
  const previousDatabaseKeyFile = fs.existsSync(databaseKeyPath) ? fs.readFileSync(databaseKeyPath) : null;
  const previousBackupKeyFile = fs.existsSync(backupKeyPath) ? fs.readFileSync(backupKeyPath) : null;
  const previousDatabaseKey = databaseKey ? Buffer.from(databaseKey) : null;
  let candidate: ClinicDatabase | null = null;
  let databaseFileReplaced = false;
  try {
    fs.writeFileSync(stagingPath, Buffer.from(restored.payload.databaseBase64, 'base64'), { flag: 'wx' });
    candidate = await validateRestoreDatabase(stagingPath, nextKey);
    candidate.prepare(`INSERT INTO app_state(key, value, updated_at) VALUES ('backup.salt', ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).run(restored.salt.toString('base64'), new Date().toISOString());
    candidate.close(); candidate = null;

    if (database) {
      createEncryptedSnapshot(database, priorPath);
      database.close();
      database = null;
    }
    for (const suffix of ['-wal', '-shm']) fs.rmSync(databasePath + suffix, { force: true });
    try {
      fs.copyFileSync(stagingPath, stagedCurrentPath, fs.constants.COPYFILE_EXCL);
      fs.renameSync(stagedCurrentPath, databasePath);
      databaseFileReplaced = true;
      await persistProtectedSecret('database-key.dpapi', nextKey);
      await persistProtectedSecret('backup-key.dpapi', restored.backupKey);
      database = openEncryptedDatabase(databasePath, nextKey);
      backupKeySalt = Buffer.from(restored.salt);
      databaseKey?.fill(0);
      databaseKey = Buffer.from(nextKey);
      databaseReady = true;
      activeSession = null;
    } catch (error) {
      database?.close();
      database = null;
      if (databaseFileReplaced) {
        fs.rmSync(databasePath, { force: true });
        const rollbackPath = `${databasePath}.rollback`;
        fs.copyFileSync(priorPath, rollbackPath);
        fs.renameSync(rollbackPath, databasePath);
      }
      if (previousDatabaseKeyFile) atomicWrite(databaseKeyPath, previousDatabaseKeyFile);
      if (previousBackupKeyFile) atomicWrite(backupKeyPath, previousBackupKeyFile);
      if (previousDatabaseKey) { databaseKey?.fill(0); databaseKey = Buffer.from(previousDatabaseKey); }
      if (databaseKey) database = openEncryptedDatabase(databasePath, databaseKey);
      throw error;
    }
    return { ok: true, fileName: path.basename(sourcePath) };
  } finally {
    candidate?.close();
    nextKey.fill(0);
    previousDatabaseKey?.fill(0);
    restored.backupKey.fill(0);
    fs.rmSync(stagingPath, { force: true });
    fs.rmSync(stagedCurrentPath, { force: true });
  }
}

function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);
}

function moneyHtml(paise: unknown): string {
  const amount = Number(paise);
  if (!Number.isSafeInteger(amount)) throw new Error('Saved bill amount is invalid.');
  return String.fromCharCode(0x20b9) + (amount / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `₹${(amount / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

async function printHtml(html: string): Promise<{ ok: boolean }> {
  const printWindow = new BrowserWindow({
    show: true, width: 900, height: 1100, title: 'HarshaForge System - Print preview', backgroundColor: '#e9ecef',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  printWindow.webContents.on('before-input-event', (event, input) => {
    if ((input.control || input.meta) && input.key.toLowerCase() === 'p') {
      event.preventDefault();
      printWindow.webContents.print({ silent: false, printBackground: true }, (_success, failureReason) => {
        if (failureReason && !printWindow.isDestroyed()) void dialog.showMessageBox(printWindow, { type: 'error', message: 'Could not open the printer dialog.' });
      });
    }
  });
  printWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const target = new URL(url);
      if (target.protocol === 'https:' && target.hostname === 'wa.me') void shell.openExternal(target.toString());
    } catch { /* deny malformed external links */ }
    return { action: 'deny' };
  });
  await printWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  return { ok: true };
}

function billHtml(bill: Record<string, unknown>): string {
  return formattedBillHtml(bill);
}

function whatsappPatientNumber(raw: unknown): string | null {
  const input = String(raw ?? '').trim();
  let digits = input.replace(/\D/g, '');
  if (input.startsWith('+') && digits.length >= 8 && digits.length <= 15) return digits;
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `91${digits.slice(1)}`;
  if (digits.length === 12 && digits.startsWith('91')) return digits;
  return null;
}

function brandLogoDataUri(): string {
  const candidates = [path.join(app.getAppPath(), 'dist', 'harshaforge-logo.svg'), path.join(app.getAppPath(), 'public', 'harshaforge-logo.svg')];
  const logoPath = candidates.find((candidate) => fs.existsSync(candidate));
  if (!logoPath) throw new Error('The HarshaForge logo asset is missing from this installation.');
  return `data:image/svg+xml;base64,${fs.readFileSync(logoPath).toString('base64')}`;
}

function formattedBillHtml(bill: Record<string, unknown>): string {
  const whatsAppNumber = whatsappPatientNumber(bill.patientPhone);
  const whatsAppMessage = [
    `Bill from ${String(bill.clinicName ?? '')}`,
    `Patient: ${String(bill.patientName ?? '')}`,
    `Bill number: ${String(bill.billNumber ?? '')}`,
    `Date: ${String(bill.visitDate ?? '')}`,
    `Treatment: ${String(bill.treatment || 'Dental consultation')}`,
    `Total: ${moneyHtml(bill.feePaise)}`,
    `Paid: ${moneyHtml(bill.paidPaise)}`,
    `Balance due: ${moneyHtml(bill.balancePaise)}`,
    'Thank you.'
  ].join('\n');
  const whatsAppUrl = whatsAppNumber ? `https://wa.me/${whatsAppNumber}?text=${encodeURIComponent(whatsAppMessage)}` : '';
  const logoDataUri = brandLogoDataUri();
  return `<!doctype html><html><head><meta charset="utf-8"><title>Bill ${escapeHtml(bill.billNumber)}</title><style>
    @page{size:A4;margin:10mm}*{box-sizing:border-box}body{font:13px Arial,sans-serif;color:#111;margin:0;background:#e9ecef}.toolbar{position:sticky;top:0;padding:12px 20px;background:#172033;color:white;display:flex;justify-content:space-between;align-items:center}.toolbar-actions{display:flex;align-items:center;gap:9px}.toolbar button,.toolbar .whatsapp-button{padding:9px 17px;border:0;border-radius:5px;background:#fff;color:#172033;font-weight:700;text-decoration:none;font-size:13px}.toolbar .whatsapp-button{background:#d9f4e5;color:#145b39}.whatsapp-unavailable{color:#d5d9e0;font-size:11px}.sheet{width:190mm;min-height:277mm;margin:18px auto;padding:9mm 9mm 0;background:#fff;border:1px solid #222;display:flex;flex-direction:column}.header{display:grid;grid-template-columns:130px 1fr 170px;gap:12px;align-items:center;border-bottom:1px solid #111;padding-bottom:10px}.logo{width:118px;height:78px;object-fit:contain;display:block}.hospital{text-align:center}.hospital h1{font:bold 21px Georgia,serif;color:#647386;margin:0 0 3px}.hospital h2{font:bold 17px Georgia,serif;color:#647386;margin:0 0 5px}.hospital .tagline{font-size:9px;letter-spacing:1.4px}.doctor{font-size:10px;line-height:1.45}.doctor strong{font-size:11px}.details{padding:13px 0 4px}.detail-row{display:grid;grid-template-columns:1fr 1fr;padding:8px 0;min-height:28px;font-size:11px}.detail-row b{font-size:11px}.section-title{font-size:11px;font-weight:bold;margin:15px 0 8px}.charge-heading,.charge-row,.total-row{display:grid;grid-template-columns:1fr 1fr;padding:7px 0;font-size:11px}.charge-heading{border-bottom:1px solid #aaa;font-weight:bold}.total-row{font-weight:bold;border-top:1px solid #111}.signature{margin:auto auto 27px;width:145px;padding-top:7px;border-top:1px solid #111;text-align:center;font-size:10px}.thanks{text-align:center;font:12px Georgia,serif;margin:0 0 5px}.motto{text-align:center;font-size:9px;margin-bottom:18px}.address-footer{margin:0 -9mm;padding:8px 5mm;border-top:1px solid #222;text-align:center;font-size:10px;line-height:1.5}@media print{body{background:white}.toolbar{display:none}.sheet{margin:0 auto;width:190mm;min-height:277mm;border:1px solid #111}.address-footer{break-inside:avoid}}</style></head><body>
    <div class="toolbar"><strong>HarshaForge System · Bill ${escapeHtml(bill.billNumber)}</strong><div class="toolbar-actions">${whatsAppUrl ? `<a class="whatsapp-button" href="${escapeHtml(whatsAppUrl)}" target="_blank" rel="noreferrer">Review &amp; send with WhatsApp</a>` : '<span class="whatsapp-unavailable">Patient phone is missing or invalid.</span>'}<button onclick="window.print()">Print · Ctrl+P</button></div></div><main class="sheet"><header class="header"><img class="logo" src="${logoDataUri}" alt="HarshaForge Digital Solutions logo"><div class="hospital"><h1>${escapeHtml(bill.clinicName)}</h1><h2>Dental Hospital</h2><div class="tagline">COMPLETE DENTAL &amp; MULTISPECIALITY</div></div><div class="doctor"><strong>${escapeHtml(bill.doctorName)}</strong><br>${escapeHtml(bill.doctorQualifications)}<br>${escapeHtml(bill.clinicPhone)}</div></header>
    <div class="details"><div class="detail-row"><span>DATE</span><b>${escapeHtml(bill.visitDate)}</b></div><div class="detail-row"><span>PATIENT ID</span><b>${escapeHtml(bill.patientId)}</b></div><div class="detail-row"><span>NAME</span><b>${escapeHtml(bill.patientName)}</b></div><div class="detail-row"><span>AGE</span><b>${escapeHtml(bill.patientAge)}</b></div><div class="detail-row"><span>PHONE</span><b>${escapeHtml(bill.patientPhone)}</b></div></div>
    <div class="section-title">TREATMENT DONE</div><div class="detail-row"><span>DESCRIPTION</span><b>${escapeHtml(bill.treatment || 'Dental consultation')}</b></div><div class="charge-heading"><span>DESCRIPTION</span><span>AMOUNT (&#8377;)</span></div><div class="charge-row"><span>CONSULTATION / TREATMENT FEE</span><b>${moneyHtml(bill.feePaise)}</b></div><div class="charge-row"><span>AMOUNT PAID</span><b>${moneyHtml(bill.paidPaise)}</b></div><div class="total-row"><span>BALANCE DUE</span><b>${moneyHtml(bill.balancePaise)}</b></div>
    <div class="signature">Signature</div><p class="thanks">Thank You for Visiting ${escapeHtml(bill.clinicName)}</p><p class="motto">A healthy smile is the first step to a healthy life</p><footer class="address-footer">${escapeHtml(bill.clinicName)} · ${escapeHtml(bill.clinicAddress)} · Phone: ${escapeHtml(bill.clinicPhone)}</footer></main></body></html>`;
}

function reportHtml(history: NonNullable<ReturnType<typeof getPatientHistory>>): string {
  const patient = history.patient;
  const visits = history.visits.map((visit) => `<tr><td>${escapeHtml(visit.visitNumber)}</td><td>${escapeHtml(visit.date)}</td><td>${escapeHtml(visit.treatment)}</td><td>${moneyHtml(visit.feePaise)}</td></tr>`).join('');
  const payments = history.payments.map((payment) => `<tr><td>${escapeHtml(payment.date)}</td><td>${escapeHtml(payment.method)}</td><td>${moneyHtml(payment.amountPaise)}</td></tr>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Patient report ${escapeHtml(patient.id)}</title><style>body{font:13px Arial,sans-serif;color:#243447;margin:35px}h1{font-size:21px}h2{margin-top:26px;font-size:15px}table{width:100%;border-collapse:collapse}td,th{padding:8px;border-bottom:1px solid #dfe5e9;text-align:left}th{background:#f3f6f8}</style></head><body><h1>Patient report</h1><p><b>${escapeHtml(patient.name)}</b> · ${escapeHtml(patient.id)}</p><p>Age: ${escapeHtml(patient.age)} · Gender: ${escapeHtml(patient.gender)} · Phone: ${escapeHtml(patient.phone)}</p><p>Medical / dental history: ${escapeHtml(patient.medicalHistory)}</p><h2>Visits</h2><table><tr><th>Visit</th><th>Date</th><th>Treatment</th><th>Fee</th></tr>${visits}</table><h2>Payments</h2><table><tr><th>Date</th><th>Method</th><th>Amount</th></tr>${payments}</table><h2>Current outstanding: ${moneyHtml(patient.balancePaise)}</h2></body></html>`;
}

function requireSession(token: string, touch = true): void {
  if (!activeSession || activeSession.token !== token) throw new Error('Session locked. Sign in to continue.');
  if (Date.now() - activeSession.lastActivity > sessionTimeoutMs) {
    activeSession = null;
    throw new Error('Session locked after inactivity. Sign in to continue.');
  }
  if (touch) activeSession.lastActivity = Date.now();
}

function createSession(): string {
  const token = randomBytes(32).toString('hex');
  activeSession = { token, lastActivity: Date.now() };
  return token;
}

async function initializeDatabase(): Promise<void> {
  if (!(await safeStorage.isAsyncEncryptionAvailable())) {
    throw new Error('Windows protected key storage is unavailable. MCR System will not create an unprotected clinic database.');
  }
  const dataDirectory = app.getPath('userData');
  const databasePath = path.join(dataDirectory, 'clinic.mcrdb');
  const keyPath = path.join(dataDirectory, 'database-key.dpapi');
  let key: Buffer;
  if (fs.existsSync(keyPath)) {
    const encryptedKey = fs.readFileSync(keyPath);
    const decrypted = await safeStorage.decryptStringAsync(encryptedKey);
    const decoded = decrypted.result;
    key = Buffer.from(decoded, 'hex');
    if (key.byteLength !== 32) throw new Error('The protected database key is invalid.');
    if (decrypted.shouldReEncrypt) {
      const rotated = await safeStorage.encryptStringAsync(key.toString('hex'));
      const temporaryKeyPath = `${keyPath}.${randomBytes(4).toString('hex')}.tmp`;
      fs.writeFileSync(temporaryKeyPath, rotated, { flag: 'wx' });
      fs.renameSync(temporaryKeyPath, keyPath);
    }
  } else {
    if (fs.existsSync(databasePath) && fs.statSync(databasePath).size > 0) {
      throw new Error('A database exists without its protected key. Use restore instead of opening it as a new clinic.');
    }
    key = createDatabaseKey();
    const protectedKey = await safeStorage.encryptStringAsync(key.toString('hex'));
    fs.mkdirSync(dataDirectory, { recursive: true });
    const temporaryKeyPath = `${keyPath}.${randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(temporaryKeyPath, protectedKey, { flag: 'wx' });
    fs.renameSync(temporaryKeyPath, keyPath);
  }
  database = openEncryptedDatabase(databasePath, key);
  databaseKey?.fill(0);
  databaseKey = key;
  databaseReady = true;
}

function registerIpc(): void {
  ipcMain.handle('app:status', () => ({
    appName: 'HarshaForge System',
    version: app.getVersion(),
    database: databaseReady ? 'encrypted SQLCipher database ready' : 'not initialized',
    localEncryptionAvailable: true,
    lastBackupFailure,
    phase: databaseReady ? 'encrypted-database' : 'desktop-foundation'
  }));
  ipcMain.handle('auth:state', () => getSetupState(database!));
  ipcMain.handle('auth:request-password-reset', async (_event, email: string) => sendPasswordResetCode(email));
  ipcMain.handle('auth:reset-password', async (_event, input: { email: string; code: string; newPassword: string }) => completePasswordReset(input));
  ipcMain.handle('dashboard:get', (_event, token: string) => { requireSession(token); return clinicDashboard(database!); });
  ipcMain.handle('auth:setup', async (_event, input: Parameters<typeof initializeClinic>[1]) => {
    if (getSetupState(database!).configured) throw new Error('Clinic setup has already been completed.');
    const parsed = setupSchema.parse(input);
    const passwordHash = await argon2.hash(parsed.password, { type: argon2.argon2id, memoryCost: 65536, timeCost: 3, parallelism: 1 });
    const backupSalt = randomBytes(16);
    const backupKey = await deriveBackupKey(parsed.backupPassphrase, backupSalt);
    await persistProtectedSecret('backup-key.dpapi', backupKey);
    backupKey.fill(0);
    initializeClinic(database!, parsed, passwordHash, backupSalt.toString('base64'));
    backupKeySalt = Buffer.from(backupSalt);
    startAutomaticBackups();
    return { sessionToken: createSession() };
  });
  ipcMain.handle('auth:login', async (_event, input: { email: string; password: string }) => {
    let credentials: { email: string; password: string };
    try { credentials = z.object({ email: z.string().trim().email().max(254), password: z.string().min(1).max(256) }).parse(input); }
    catch { throw new Error('Email or password is incorrect.'); }
    if (Date.now() < blockedUntil) throw new Error('Sign in is temporarily paused after repeated attempts. Try again later.');
    const account = getAccountForLogin(database!, credentials.email);
    const matches = account ? await argon2.verify(account.passwordHash, credentials.password) : false;
    if (!matches) {
      loginFailures += 1;
      if (loginFailures >= 5) blockedUntil = Date.now() + Math.min(30 * 60_000, 30_000 * 2 ** (loginFailures - 5));
      throw new Error('Email or password is incorrect.');
    }
    loginFailures = 0;
    blockedUntil = 0;
    return { sessionToken: createSession() };
  });
  ipcMain.handle('auth:logout', (_event, token: string) => {
    if (activeSession?.token === token) activeSession = null;
    return { ok: true };
  });
  ipcMain.handle('auth:validate', (_event, token: string) => {
    requireSession(token, false);
    return { ok: true };
  });
  ipcMain.handle('auth:touch', (_event, token: string) => {
    requireSession(token);
    return { ok: true };
  });
  ipcMain.handle('patient:create', (_event, token: string, input: Parameters<typeof createPatient>[1]) => {
    requireSession(token);
    return createPatient(database!, input);
  });
  ipcMain.handle('patient:search', (_event, token: string, term: string) => {
    requireSession(token);
    return searchPatients(database!, term);
  });
  ipcMain.handle('patient:history', (_event, token: string, patientId: string) => {
    requireSession(token);
    return getPatientHistory(database!, patientId);
  });
  ipcMain.handle('patient:visit', (_event, token: string, input: Parameters<typeof recordVisit>[1]) => {
    requireSession(token);
    return recordVisit(database!, input);
  });
  ipcMain.handle('patient:payment', (_event, token: string, input: Parameters<typeof recordPatientPayment>[1]) => {
    requireSession(token);
    return recordPatientPayment(database!, input);
  });
  ipcMain.handle('print:bill', async (_event, token: string, billNumber: string) => {
    requireSession(token);
    const bill = getSavedBill(database!, billNumber);
    if (!bill) throw new Error('The saved bill was not found.');
    return printHtml(billHtml(bill));
  });
  ipcMain.handle('print:patient-report', async (_event, token: string, patientId: string) => {
    requireSession(token);
    const history = getPatientHistory(database!, patientId);
    if (!history) throw new Error('Patient was not found.');
    return printHtml(reportHtml(history));
  });
  ipcMain.handle('orders:list', (_event, token: string, filter: 'all' | 'pending' | 'delivered' | 'overdue') => {
    requireSession(token);
    return listLabOrders(database!, filter);
  });
  ipcMain.handle('orders:update', (_event, token: string, input: Parameters<typeof updateLabOrder>[1]) => {
    requireSession(token);
    updateLabOrder(database!, input);
    return { ok: true };
  });
  ipcMain.handle('orders:payment', (_event, token: string, input: Parameters<typeof recordLabPayment>[1]) => {
    requireSession(token);
    return recordLabPayment(database!, input);
  });
  ipcMain.handle('inventory:list', (_event, token: string) => { requireSession(token); return listInventory(database!); });
  ipcMain.handle('inventory:alerts', (_event, token: string) => { requireSession(token); return inventoryAlerts(database!); });
  ipcMain.handle('inventory:create', (_event, token: string, input: Parameters<typeof createInventoryItem>[1]) => { requireSession(token); return createInventoryItem(database!, input); });
  ipcMain.handle('inventory:update', (_event, token: string, input: Parameters<typeof updateInventoryItem>[1]) => { requireSession(token); updateInventoryItem(database!, input); return { ok: true }; });
  ipcMain.handle('inventory:restock', (_event, token: string, input: Parameters<typeof restockInventory>[1]) => { requireSession(token); return restockInventory(database!, input); });
  ipcMain.handle('inventory:replace-expired', (_event, token: string, input: Parameters<typeof replaceExpiredInventory>[1]) => { requireSession(token); return replaceExpiredInventory(database!, input); });
  ipcMain.handle('inventory:use', (_event, token: string, input: Parameters<typeof useInventory>[1]) => { requireSession(token); return useInventory(database!, input); });
  ipcMain.handle('inventory:adjust', (_event, token: string, input: Parameters<typeof adjustInventory>[1]) => { requireSession(token); return adjustInventory(database!, input); });
  ipcMain.handle('inventory:dispose', (_event, token: string, input: Parameters<typeof disposeExpiredInventory>[1]) => { requireSession(token); return disposeExpiredInventory(database!, input); });
  ipcMain.handle('inventory:movements', (_event, token: string, itemId: string) => { requireSession(token); return inventoryMovements(database!, itemId); });
  ipcMain.handle('inventory:purchases', (_event, token: string) => { requireSession(token); return inventoryPurchases(database!); });
  ipcMain.handle('revenue:summary', (_event, token: string, date?: string) => { requireSession(token); return revenueSummary(database!, date); });
  ipcMain.handle('revenue:history', (_event, token: string, from: string, through: string) => { requireSession(token); return revenueHistory(database!, from, through); });
  ipcMain.handle('expenses:list', (_event, token: string, from: string, through: string) => { requireSession(token); return listExpenses(database!, from, through); });
  ipcMain.handle('expenses:create', (_event, token: string, input: Parameters<typeof addClinicExpense>[1]) => { requireSession(token); return addClinicExpense(database!, input); });
  ipcMain.handle('expenses:correct', (_event, token: string, input: Parameters<typeof correctExpense>[1]) => { requireSession(token); return correctExpense(database!, input); });
  ipcMain.handle('backup:list', (_event, token: string) => { requireSession(token); return { backups: listLocalBackups(), lastFailure: lastBackupFailure }; });
  ipcMain.handle('backup:create', async (_event, token: string) => {
    requireSession(token);
    const backup = await createLocalBackup();
    lastBackupFailure = '';
    return backup;
  });
  ipcMain.handle('backup:restore', async (_event, token: string, recoveryPassphrase: string) => {
    const passphrase = z.string().min(12).max(256).parse(recoveryPassphrase);
    return restoreBackup(token, passphrase);
  });
  ipcMain.handle('backup:restore-before-setup', async (_event, recoveryPassphrase: string) => {
    if (getSetupState(database!).configured) throw new Error('Sign in and use Settings to restore this clinic.');
    const passphrase = z.string().min(12).max(256).parse(recoveryPassphrase);
    return restoreBackup(undefined, passphrase);
  });
  ipcMain.handle('drive:recovery-connect', async () => {
    if (getSetupState(database!).configured) throw new Error('Sign in and use Settings to manage Google Drive.');
    const connected = await connectGoogleDrive();
    await ensureDriveFolder(driveOAuthClient!);
    return { ...connected, state: await driveStatus() };
  });
  ipcMain.handle('drive:recovery-status', async () => {
    if (getSetupState(database!).configured) throw new Error('Sign in and use Settings to view Google Drive backups.');
    return driveStatus();
  });
  ipcMain.handle('drive:recovery-restore', async (_event, input: { fileId: string; recoveryPassphrase: string }) => {
    if (getSetupState(database!).configured) throw new Error('Sign in and use Settings to restore this clinic.');
    const values = z.object({ fileId: z.string().min(5).max(256), recoveryPassphrase: z.string().min(12).max(256) }).parse(input);
    if (driveBusy) throw new Error('A Google Drive operation is already running.');
    driveBusy = true;
    try { return await downloadDriveBackup(undefined, values.fileId, values.recoveryPassphrase); } finally { driveBusy = false; }
  });
  ipcMain.handle('drive:status', async (_event, token: string) => { requireSession(token); return driveStatus(); });
  ipcMain.handle('drive:set-folder-name', (_event, token: string, name: string) => saveDriveFolderName(token, name));
  ipcMain.handle('drive:connect', async (_event, token: string) => { requireSession(token); const connected = await connectGoogleDrive(); await uploadDriveBackup(token); return connected; });
  ipcMain.handle('drive:disconnect', async (_event, token: string) => disconnectGoogleDrive(token));
  ipcMain.handle('drive:upload-backup', async (_event, token: string) => {
    if (driveBusy) throw new Error('A Google Drive operation is already running.');
    driveBusy = true;
    try { return await uploadDriveBackup(token); } finally { driveBusy = false; }
  });
  ipcMain.handle('drive:restore', async (_event, token: string, input: { fileId: string; recoveryPassphrase: string }) => {
    requireSession(token);
    const values = z.object({ fileId: z.string().min(5).max(256), recoveryPassphrase: z.string().min(12).max(256) }).parse(input);
    if (driveBusy) throw new Error('A Google Drive operation is already running.');
    driveBusy = true;
    try { return await downloadDriveBackup(token, values.fileId, values.recoveryPassphrase); } finally { driveBusy = false; }
  });
  ipcMain.handle('settings:get', (_event, token: string) => { requireSession(token); return getClinicSettings(database!); });
  ipcMain.handle('settings:update', (_event, token: string, input: Parameters<typeof updateClinicSettings>[1]) => { requireSession(token); updateClinicSettings(database!, input); return { ok: true }; });
  ipcMain.handle('auth:change-password', async (_event, token: string, input: { currentPassword: string; newPassword: string }) => {
    requireSession(token);
    const values = z.object({ currentPassword: z.string().min(1).max(256), newPassword: z.string().min(12).max(256) }).parse(input);
    const account = getAccountForLogin(database!, (getClinicSettings(database!)).email);
    if (!account || !(await argon2.verify(account.passwordHash, values.currentPassword))) throw new Error('Current password is incorrect.');
    const passwordHash = await argon2.hash(values.newPassword, { type: argon2.argon2id, memoryCost: 65536, timeCost: 3, parallelism: 1 });
    updateDoctorPasswordHash(database!, passwordHash);
    return { ok: true };
  });
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1120,
    minHeight: 720,
    backgroundColor: '#f5f7f8',
    title: 'HarshaForge System',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    void mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }
}

app.whenReady().then(() => {
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
  return initializeDatabase().then(() => {
    registerIpc();
    createWindow();
    startAutomaticBackups();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  }).catch((error: unknown) => {
    console.error('MCR startup failed:', error instanceof Error ? error.message : 'Unknown startup error');
    app.quit();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  database?.close();
  database = null;
});
