import { contextBridge, ipcRenderer } from 'electron';

type ClinicSetup = { clinicName: string; doctorName: string; doctorQualifications: string; address: string; phone: string; email: string; password: string; backupPassphrase: string };
type PatientSummary = { id: string; name: string; age: number | null; gender: string; phone: string; balancePaise: number };
type LabDetails = { labName: string; itemDescription: string; expectedAt: string | null; estimatedCostPaise: number };
type NewPatient = { requestId: string; name: string; age: number; gender: 'male' | 'female' | 'other'; phone: string; additionalPhone?: string; medicalHistory: string; treatment: string; feePaise: number; paidPaise: number; paymentMethod: 'cash' | 'upi' | 'card' | 'bank' | 'other'; labOrder?: LabDetails };
type NewVisit = { requestId: string; patientId: string; treatment: string; clinicalNotes: string; feePaise: number; paidPaise: number; paymentMethod: 'cash' | 'upi' | 'card' | 'bank' | 'other'; labOrder?: LabDetails };
type LabOrder = { id: string; patientId: string; patientName: string; labName: string; itemDescription: string; orderedAt: string; expectedAt: string | null; deliveredAt: string | null; estimatedCostPaise: number | null; actualCostPaise: number | null; status: string; paidPaise: number };
type InventoryItem = { id: string; name: string; category: string; unit: string; threshold: number; usableQuantity: number; expiredQuantity: number; nextExpiry: string | null };
type InventoryAlert = { itemId: string; itemName: string; batchId: string | null; batchCode: string; expiresOn: string | null; quantity: number; threshold: number; alertType: 'expired' | 'expiring' | 'low_stock' };

contextBridge.exposeInMainWorld('mcr', {
  getStatus: () => ipcRenderer.invoke('app:status') as Promise<{
    appName: string;
    version: string;
    database: string;
    localEncryptionAvailable: boolean;
    phase: string;
    lastBackupFailure: string;
  }>,
  authState: () => ipcRenderer.invoke('auth:state') as Promise<{ configured: boolean; clinicName: string }>,
  dashboard: (token: string) => ipcRenderer.invoke('dashboard:get', token) as Promise<{ date: string; patientCount: number; patientsToday: number; collectionsTodayPaise: number; openOrders: number; recentVisits: Array<Record<string, unknown>> }>,
  setup: (input: ClinicSetup) => ipcRenderer.invoke('auth:setup', input) as Promise<{ sessionToken: string }>,
  login: (input: { email: string; password: string }) => ipcRenderer.invoke('auth:login', input) as Promise<{ sessionToken: string }>,
  requestPasswordReset: (email: string) => ipcRenderer.invoke('auth:request-password-reset', email) as Promise<{ ok: boolean }>,
  resetPassword: (input: { email: string; code: string; newPassword: string }) => ipcRenderer.invoke('auth:reset-password', input) as Promise<{ ok: boolean }>,
  logout: (token: string) => ipcRenderer.invoke('auth:logout', token) as Promise<{ ok: boolean }>,
  validateSession: (token: string) => ipcRenderer.invoke('auth:validate', token) as Promise<{ ok: boolean }>,
  touchSession: (token: string) => ipcRenderer.invoke('auth:touch', token) as Promise<{ ok: boolean }>,
  createPatient: (token: string, input: NewPatient) => ipcRenderer.invoke('patient:create', token, input) as Promise<{ patientId: string; visitId: string; billNumber: string; balancePaise: number; replayed?: boolean }>,
  searchPatients: (token: string, search: string) => ipcRenderer.invoke('patient:search', token, search) as Promise<PatientSummary[]>,
  getPatientHistory: (token: string, patientId: string) => ipcRenderer.invoke('patient:history', token, patientId) as Promise<{ patient: Record<string, unknown>; visits: Array<Record<string, unknown>>; payments: Array<Record<string, unknown>> } | undefined>,
  createVisit: (token: string, input: NewVisit) => ipcRenderer.invoke('patient:visit', token, input) as Promise<{ visitId: string; billNumber: string; visitNumber: number; balancePaise: number; replayed?: boolean }>,
  recordPayment: (token: string, input: { requestId: string; patientId: string; amountPaise: number; method: 'cash' | 'upi' | 'card' | 'bank' | 'other'; note?: string }) => ipcRenderer.invoke('patient:payment', token, input) as Promise<{ paymentId: string; balancePaise: number; replayed?: boolean }>,
  printBill: (token: string, billNumber: string) => ipcRenderer.invoke('print:bill', token, billNumber) as Promise<{ ok: boolean }>,
  printPatientReport: (token: string, patientId: string) => ipcRenderer.invoke('print:patient-report', token, patientId) as Promise<{ ok: boolean }>,
  listOrders: (token: string, filter: 'all' | 'pending' | 'delivered' | 'overdue') => ipcRenderer.invoke('orders:list', token, filter) as Promise<Array<Omit<LabOrder, 'status'> & { status: 'ordered' | 'in_progress' | 'ready' | 'delivered' | 'cancelled' }>>,
  updateOrder: (token: string, input: { id: string; status: 'ordered' | 'in_progress' | 'ready' | 'delivered' | 'cancelled'; labName?: string; expectedAt?: string | null; actualCostPaise?: number | null }) => ipcRenderer.invoke('orders:update', token, input) as Promise<{ ok: boolean }>,
  payLabOrder: (token: string, input: { requestId: string; orderId: string; amountPaise: number; note?: string }) => ipcRenderer.invoke('orders:payment', token, input) as Promise<{ expenseId: string; paidPaise: number; replayed?: boolean }>,
  listInventory: (token: string) => ipcRenderer.invoke('inventory:list', token) as Promise<InventoryItem[]>,
  inventoryAlerts: (token: string) => ipcRenderer.invoke('inventory:alerts', token) as Promise<InventoryAlert[]>,
  createInventoryItem: (token: string, input: { name: string; category: string; unit: string; threshold: number; initialBatch?: { quantity: number; unitCostPaise: number; amountPaidPaise: number; batchCode: string; expiresOn: string | null; purchaseDate: string } }) => ipcRenderer.invoke('inventory:create', token, input) as Promise<{ itemId: string; batchId?: string }>,
  updateInventoryItem: (token: string, input: { itemId: string; name: string; category: string; unit: string; threshold: number }) => ipcRenderer.invoke('inventory:update', token, input) as Promise<{ ok: boolean }>,
  restockInventory: (token: string, input: { itemId: string; batch: { quantity: number; unitCostPaise: number; amountPaidPaise: number; batchCode: string; expiresOn: string | null; purchaseDate: string } }) => ipcRenderer.invoke('inventory:restock', token, input) as Promise<{ batchId: string }>,
  replaceExpiredInventory: (token: string, input: { batchId: string; batch: { quantity: number; unitCostPaise: number; amountPaidPaise: number; batchCode: string; expiresOn: string; purchaseDate: string } }) => ipcRenderer.invoke('inventory:replace-expired', token, input) as Promise<{ batchId: string; clearedQuantity: number }>,
  useInventory: (token: string, input: { itemId: string; quantity: number; reason: string }) => ipcRenderer.invoke('inventory:use', token, input) as Promise<{ remaining: number }>,
  adjustInventory: (token: string, input: { itemId: string; delta: number; reason: string }) => ipcRenderer.invoke('inventory:adjust', token, input) as Promise<{ remaining: number }>,
  disposeExpiredInventory: (token: string, input: { batchId: string; quantity: number; reason: string }) => ipcRenderer.invoke('inventory:dispose', token, input) as Promise<{ remaining: number }>,
  inventoryMovements: (token: string, itemId: string) => ipcRenderer.invoke('inventory:movements', token, itemId) as Promise<Array<Record<string, unknown>>>,
  inventoryPurchases: (token: string) => ipcRenderer.invoke('inventory:purchases', token) as Promise<Array<Record<string, unknown>>>,
  revenueSummary: (token: string, date?: string) => ipcRenderer.invoke('revenue:summary', token, date) as Promise<Record<string, number | string>>,
  revenueHistory: (token: string, from: string, through: string) => ipcRenderer.invoke('revenue:history', token, from, through) as Promise<Array<Record<string, number | string>>>,
  listExpenses: (token: string, from: string, through: string) => ipcRenderer.invoke('expenses:list', token, from, through) as Promise<Array<Record<string, unknown>>>,
  createExpense: (token: string, input: { requestId: string; category: 'utilities' | 'rent' | 'other'; amountPaise: number; expenseDate: string; description: string }) => ipcRenderer.invoke('expenses:create', token, input) as Promise<{ expenseId: string; replayed?: boolean }>,
  correctExpense: (token: string, input: { expenseId: string; amountPaise: number | null; reason: string }) => ipcRenderer.invoke('expenses:correct', token, input) as Promise<{ replacementId?: string }>,
  listBackups: (token: string) => ipcRenderer.invoke('backup:list', token) as Promise<{ backups: Array<{ fileName: string; createdAt: string; sizeBytes: number }>; lastFailure: string }>,
  createBackup: (token: string) => ipcRenderer.invoke('backup:create', token) as Promise<{ fileName: string; createdAt: string; sizeBytes: number }>,
  restoreBackup: (token: string, recoveryPassphrase: string) => ipcRenderer.invoke('backup:restore', token, recoveryPassphrase) as Promise<{ ok: boolean; fileName: string }>,
  restoreBackupBeforeSetup: (recoveryPassphrase: string) => ipcRenderer.invoke('backup:restore-before-setup', recoveryPassphrase) as Promise<{ ok: boolean; fileName: string }>,
  recoveryConnectDrive: () => ipcRenderer.invoke('drive:recovery-connect') as Promise<{ connected: boolean; account: string; state: { connected: boolean; account: string; folderName: string; location: string; backups: Array<{ id: string; fileName: string; createdAt: string; sizeBytes: number }> } }>,
  recoveryDriveStatus: () => ipcRenderer.invoke('drive:recovery-status') as Promise<{ connected: boolean; account: string; folderName: string; location: string; backups: Array<{ id: string; fileName: string; createdAt: string; sizeBytes: number }> }>,
  recoveryRestoreDriveBackup: (input: { fileId: string; recoveryPassphrase: string }) => ipcRenderer.invoke('drive:recovery-restore', input) as Promise<{ ok: boolean; fileName: string }>,
  driveStatus: (token: string) => ipcRenderer.invoke('drive:status', token) as Promise<{ connected: boolean; account: string; folderName: string; location: string; backups: Array<{ id: string; fileName: string; createdAt: string; sizeBytes: number }> }>,
  saveDriveFolderName: (token: string, name: string) => ipcRenderer.invoke('drive:set-folder-name', token, name) as Promise<{ folderName: string }>,
  connectDrive: (token: string) => ipcRenderer.invoke('drive:connect', token) as Promise<{ connected: boolean; account: string }>,
  disconnectDrive: (token: string) => ipcRenderer.invoke('drive:disconnect', token) as Promise<{ ok: boolean }>,
  uploadDriveBackup: (token: string) => ipcRenderer.invoke('drive:upload-backup', token) as Promise<{ fileName: string; sizeBytes: number }>,
  restoreDriveBackup: (token: string, input: { fileId: string; recoveryPassphrase: string }) => ipcRenderer.invoke('drive:restore', token, input) as Promise<{ ok: boolean; fileName: string }>,
  getClinicSettings: (token: string) => ipcRenderer.invoke('settings:get', token) as Promise<{ clinicName: string; doctorName: string; doctorQualifications: string; address: string; phone: string; timezone: string; email: string }>,
  updateClinicSettings: (token: string, input: { clinicName: string; doctorName: string; doctorQualifications: string; address: string; phone: string }) => ipcRenderer.invoke('settings:update', token, input) as Promise<{ ok: boolean }>,
  changePassword: (token: string, input: { currentPassword: string; newPassword: string }) => ipcRenderer.invoke('auth:change-password', token, input) as Promise<{ ok: boolean }>
});
