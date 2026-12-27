import fs from 'node:fs';
import path from 'node:path';
import type { ClinicDatabase } from './connection.js';

export function createEncryptedSnapshot(database: ClinicDatabase, destinationPath: string): void {
  const checkpoint = database.pragma('wal_checkpoint(TRUNCATE)') as Array<{ busy: number }>;
  if (checkpoint.some((row) => row.busy !== 0)) throw new Error('Database checkpoint is busy; backup was not created.');
  fs.mkdirSync(path.dirname(destinationPath), { recursive: true });
  const temporaryPath = `${destinationPath}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.copyFileSync(database.name, temporaryPath, fs.constants.COPYFILE_EXCL);
    const descriptor = fs.openSync(temporaryPath, 'r+');
    try { fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
    fs.renameSync(temporaryPath, destinationPath);
  } catch (error) {
    try { fs.rmSync(temporaryPath, { force: true }); } catch { /* best effort cleanup of incomplete copy */ }
    throw error;
  }
}
