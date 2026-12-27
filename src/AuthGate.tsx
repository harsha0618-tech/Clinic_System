import { useState, type FormEvent } from 'react';
import { LockKeyhole, ShieldCheck } from 'lucide-react';

const harshaForgeLogo = './harshaforge-logo.svg';
type RecoveryDrive = { connected: boolean; account: string; folderName: string; location: string; backups: Array<{ id: string; fileName: string; createdAt: string; sizeBytes: number }> };

export default function AuthGate({ configured, clinicName, onLogin }: { configured: boolean; clinicName: string; onLogin: (token: string) => void }) {
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [message, setMessage] = useState('');
  const [clinic, setClinic] = useState(''); const [doctor, setDoctor] = useState(''); const [qualifications, setQualifications] = useState('');
  const [address, setAddress] = useState(''); const [phone, setPhone] = useState(''); const [email, setEmail] = useState('');
  const [password, setPassword] = useState(''); const [confirm, setConfirm] = useState('');
  const [backupPassphrase, setBackupPassphrase] = useState(''); const [confirmBackup, setConfirmBackup] = useState('');
  const [recoveryOpen, setRecoveryOpen] = useState(false); const [recoveryStep, setRecoveryStep] = useState<'email' | 'code'>('email');
  const [recoveryCode, setRecoveryCode] = useState(''); const [newPassword, setNewPassword] = useState(''); const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [backupRecoveryOpen, setBackupRecoveryOpen] = useState(false); const [restorePassphrase, setRestorePassphrase] = useState(''); const [driveState, setDriveState] = useState<RecoveryDrive | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(''); setMessage('');
    try {
      if (!window.mcr) throw new Error('Open HarshaForge System as a desktop application to continue.');
      if (!configured) {
        if (password !== confirm) throw new Error('The passwords do not match.');
        if (backupPassphrase !== confirmBackup) throw new Error('The backup recovery passphrases do not match.');
        const result = await window.mcr.setup({ clinicName: clinic, doctorName: doctor, doctorQualifications: qualifications, address, phone, email, password, backupPassphrase });
        onLogin(result.sessionToken);
      } else onLogin((await window.mcr.login({ email, password })).sessionToken);
    } catch (caught) {
      const detail = caught instanceof Error ? caught.message : '';
      setError(configured && !detail.includes('temporarily paused') ? 'Incorrect email or password.' : detail || 'Could not complete sign in.');
    } finally { setBusy(false); }
  }

  async function sendCode() {
    if (!window.mcr) return;
    setBusy(true); setError(''); setMessage('');
    try { await window.mcr.requestPasswordReset(email); setRecoveryStep('code'); setMessage('If this is the doctor account email, a six-digit code has been sent.'); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not send a recovery code.'); }
    finally { setBusy(false); }
  }

  async function resetPassword() {
    if (!window.mcr) return;
    setBusy(true); setError(''); setMessage('');
    try {
      if (newPassword !== confirmNewPassword) throw new Error('The new passwords do not match.');
      await window.mcr.resetPassword({ email, code: recoveryCode, newPassword });
      setRecoveryOpen(false); setRecoveryStep('email'); setRecoveryCode(''); setPassword(''); setNewPassword(''); setConfirmNewPassword('');
      setMessage('Password changed. Sign in with your new password.');
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not reset the password.'); }
    finally { setBusy(false); }
  }

  async function openBackupRecovery() {
    setBackupRecoveryOpen(true); setError(''); setMessage(''); setDriveState(null);
    if (!window.mcr) return;
    try { setDriveState(await window.mcr.recoveryDriveStatus()); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not check Google Drive.'); }
  }

  async function connectRecoveryDrive() {
    if (!window.mcr) return;
    setBusy(true); setError(''); setMessage('');
    try { const result = await window.mcr.recoveryConnectDrive(); setDriveState(result.state); setMessage(`Google Drive connected as ${result.account}.`); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not connect Google Drive.'); }
    finally { setBusy(false); }
  }

  async function restoreLocalBeforeSetup() {
    if (!window.mcr) return;
    if (restorePassphrase.length < 12) { setError('Enter the backup recovery passphrase first.'); return; }
    setBusy(true); setError(''); setMessage('');
    try { const result = await window.mcr.restoreBackupBeforeSetup(restorePassphrase); setMessage(`Restored ${result.fileName}. The app will restart for sign in.`); window.setTimeout(() => window.location.reload(), 1400); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not restore the backup file.'); }
    finally { setBusy(false); }
  }

  async function restoreDriveBeforeSetup(fileId: string) {
    if (!window.mcr) return;
    if (restorePassphrase.length < 12) { setError('Enter the backup recovery passphrase first.'); return; }
    setBusy(true); setError(''); setMessage('');
    try { const result = await window.mcr.recoveryRestoreDriveBackup({ fileId, recoveryPassphrase: restorePassphrase }); setMessage(`Restored ${result.fileName}. The app will restart for sign in.`); window.setTimeout(() => window.location.reload(), 1400); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not restore the Google Drive backup.'); }
    finally { setBusy(false); }
  }

  return <main className="auth-screen"><section className="auth-card">
    <div className="auth-brand"><img className="auth-logo-image" src={harshaForgeLogo} alt="HarshaForge Digital Solutions" /><div><strong>HarshaForge System</strong><span>PRIVATE CLINIC WORKSPACE</span></div></div>
    <div className="auth-heading"><div className="auth-kicker"><ShieldCheck size={14} /> LOCAL & PROTECTED</div><h1>{backupRecoveryOpen ? 'Restore clinic backup' : recoveryOpen ? 'Recover doctor account' : configured ? 'Welcome back' : 'Set up your clinic'}</h1><p>{backupRecoveryOpen ? 'Restore an existing encrypted clinic before creating a new workspace.' : recoveryOpen ? 'Verify the doctor email before changing the password.' : configured ? `Sign in to ${clinicName || 'your clinic workspace'}.` : 'Create the doctor account for this clinic. Setup can only be completed once.'}</p></div>
    {backupRecoveryOpen ? <div className="auth-form">
      <label>Backup recovery passphrase<input type="password" value={restorePassphrase} onChange={(event) => setRestorePassphrase(event.target.value)} autoComplete="off" required minLength={12} maxLength={256} /></label>
      <button className="auth-submit" type="button" onClick={() => void restoreLocalBeforeSetup()} disabled={busy}>Restore from backup file</button>
      <div className="restore-form"><strong>Google Drive backups</strong><p>{driveState?.connected ? `Connected as ${driveState.account} · ${driveState.location}` : 'Connect the Google account that holds this clinic backup.'}</p>
        {!driveState?.connected ? <button className="auth-submit" type="button" onClick={() => void connectRecoveryDrive()} disabled={busy}>Connect Google Drive</button> : <>{driveState.backups.map((backup) => <div className="backup-list-row" key={backup.id}><div><strong>{backup.fileName}</strong><span>{new Date(backup.createdAt).toLocaleString()} · {(backup.sizeBytes / 1024 / 1024).toFixed(2)} MB</span></div><button className="secondary-button" type="button" onClick={() => void restoreDriveBeforeSetup(backup.id)} disabled={busy}>Restore this backup</button></div>)}{driveState.backups.length === 0 && <p>No MCR backups were found in this Drive folder.</p>}</>}
      </div>
      {error && <div className="auth-error" role="alert">{error}</div>}{message && <div className="inline-success" role="status">{message}</div>}
      <button className="auth-link" type="button" onClick={() => { setBackupRecoveryOpen(false); setError(''); setMessage(''); }}>Return to clinic setup</button>
    </div> : <form className="auth-form" onSubmit={(event) => void submit(event)}>
      {!configured && !recoveryOpen && <><label>Clinic name<input value={clinic} onChange={(event) => setClinic(event.target.value)} autoComplete="organization" required maxLength={120} /></label><label>Doctor name<input value={doctor} onChange={(event) => setDoctor(event.target.value)} autoComplete="name" required maxLength={120} /></label><label>Doctor qualifications<input value={qualifications} onChange={(event) => setQualifications(event.target.value)} maxLength={300} placeholder="For example, BDS, MDS" /></label><div className="form-pair"><label>Clinic phone<input value={phone} onChange={(event) => setPhone(event.target.value)} autoComplete="tel" maxLength={30} /></label><label>Address<input value={address} onChange={(event) => setAddress(event.target.value)} autoComplete="street-address" maxLength={500} /></label></div></>}
      <label>Doctor email<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="username" required maxLength={254} /></label>
      {!recoveryOpen && <label>Password<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete={configured ? 'current-password' : 'new-password'} required minLength={configured ? 1 : 12} maxLength={256} />{configured && <button className="auth-link" type="button" onClick={() => { setRecoveryOpen(true); setError(''); setMessage(''); }}>Forgot password?</button>}</label>}
      {!configured && !recoveryOpen && <><label>Confirm password<input type="password" value={confirm} onChange={(event) => setConfirm(event.target.value)} autoComplete="new-password" required minLength={12} maxLength={256} /></label><label>Backup recovery passphrase<input type="password" value={backupPassphrase} onChange={(event) => setBackupPassphrase(event.target.value)} autoComplete="new-password" required minLength={12} maxLength={256} /><small className="field-help">Keep this safe. It is needed to restore an encrypted backup on another laptop.</small></label><label>Confirm recovery passphrase<input type="password" value={confirmBackup} onChange={(event) => setConfirmBackup(event.target.value)} autoComplete="new-password" required minLength={12} maxLength={256} /></label></>}
      {recoveryOpen && recoveryStep === 'code' && <><label>Six-digit email code<input inputMode="numeric" autoComplete="one-time-code" value={recoveryCode} onChange={(event) => setRecoveryCode(event.target.value.replace(/\D/g, '').slice(0, 6))} required minLength={6} maxLength={6} /></label><label>New password<input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} minLength={12} maxLength={256} required autoComplete="new-password" /></label><label>Confirm new password<input type="password" value={confirmNewPassword} onChange={(event) => setConfirmNewPassword(event.target.value)} minLength={12} maxLength={256} required autoComplete="new-password" /></label></>}
      {error && <div className="auth-error" role="alert">{error}</div>}{message && <div className="inline-success" role="status">{message}</div>}
      {!recoveryOpen ? <button className="auth-submit" type="submit" disabled={busy}>{busy ? 'Please wait…' : configured ? 'Sign in securely' : 'Create clinic workspace'}<LockKeyhole size={15} /></button> : recoveryStep === 'email' ? <button className="auth-submit" type="button" disabled={busy || !email} onClick={() => void sendCode()}>{busy ? 'Sending code…' : 'Send one-time code'}</button> : <button className="auth-submit" type="button" disabled={busy || recoveryCode.length !== 6} onClick={() => void resetPassword()}>{busy ? 'Saving…' : 'Set new password'}</button>}
      {!configured && <button className="auth-link" type="button" onClick={() => void openBackupRecovery()}>Already have a clinic? Restore a backup</button>}
      {recoveryOpen && <button className="auth-link" type="button" onClick={() => { setRecoveryOpen(false); setError(''); setMessage(''); }}>Return to sign in</button>}
    </form>}
    <div className="auth-foot"><ShieldCheck size={14} /><span>Clinic data stays on this Windows account and is encrypted at rest.</span></div>
  </section><footer className="auth-note">HarshaForge System <i /> Offline-ready <i /> Doctor account only</footer></main>;
}
