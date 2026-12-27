/// <reference types="vite/client" />

interface Window {
  mcr?: {
    getStatus: () => Promise<{
      appName: string;
      version: string;
      database: string;
      localEncryptionAvailable: boolean;
      phase: string;
      lastBackupFailure: string;
    }>;
    authState: () => Promise<{ configured: boolean; clinicName: string }>;
    dashboard: (token: string) => Promise<{ date: string; patientCount: number; patientsToday: number; collectionsTodayPaise: number; openOrders: number; recentVisits: Array<Record<string, unknown>> }>;
    setup: (input: { clinicName: string; doctorName: string; doctorQualifications: string; address: string; phone: string; email: string; password: string; backupPassphrase: string }) => Promise<{ sessionToken: string }>;
    login: (input: { email: string; password: string }) => Promise<{ sessionToken: string }>;
    requestPasswordReset: (email: string) => Promise<{ ok: boolean }>;
    resetPassword: (input: { email: string; code: string; newPassword: string }) => Promise<{ ok: boolean }>;
    logout: (token: string) => Promise<{ ok: boolean }>;
    validateSession: (token: string) => Promise<{ ok: boolean }>;
    touchSession: (token: string) => Promise<{ ok: boolean }>;
  createPatient: (token: string, input: { requestId: string; name: string; age: number; gender: 'male' | 'female' | 'other'; phone: string; additionalPhone?: string; medicalHistory: string; treatment: string; feePaise: number; paidPaise: number; paymentMethod: 'cash' | 'upi' | 'card' | 'bank' | 'other'; labOrder?: { labName: string; itemDescription: string; expectedAt: string | null; estimatedCostPaise: number } }) => Promise<{ patientId: string; visitId: string; billNumber: string; balancePaise: number; replayed?: boolean }>;
    searchPatients: (token: string, search: string) => Promise<Array<{ id: string; name: string; age: number | null; gender: string; phone: string; balancePaise: number }>>;
    getPatientHistory: (token: string, patientId: string) => Promise<{ patient: Record<string, unknown>; visits: Array<Record<string, unknown>>; payments: Array<Record<string, unknown>> } | undefined>;
    createVisit: (token: string, input: { requestId: string; patientId: string; treatment: string; clinicalNotes: string; feePaise: number; paidPaise: number; paymentMethod: 'cash' | 'upi' | 'card' | 'bank' | 'other'; labOrder?: { labName: string; itemDescription: string; expectedAt: string | null; estimatedCostPaise: number } }) => Promise<{ visitId: string; billNumber: string; visitNumber: number; balancePaise: number; replayed?: boolean }>;
    recordPayment: (token: string, input: { requestId: string; patientId: string; amountPaise: number; method: 'cash' | 'upi' | 'card' | 'bank' | 'other'; note?: string }) => Promise<{ paymentId: string; balancePaise: number; replayed?: boolean }>;
    printBill: (token: string, billNumber: string) => Promise<{ ok: boolean }>;
    printPatientReport: (token: string, patientId: string) => Promise<{ ok: boolean }>;
    listOrders: (token: string, filter: 'all' | 'pending' | 'delivered' | 'overdue') => Promise<Array<{ id: string; patientId: string; patientName: string; labName: string; itemDescription: string; orderedAt: string; expectedAt: string | null; deliveredAt: string | null; estimatedCostPaise: number | null; actualCostPaise: number | null; status: 'ordered' | 'in_progress' | 'ready' | 'delivered' | 'cancelled'; paidPaise: number }>>;
    updateOrder: (token: string, input: { id: string; status: 'ordered' | 'in_progress' | 'ready' | 'delivered' | 'cancelled'; labName?: string; expectedAt?: string | null; actualCostPaise?: number | null }) => Promise<{ ok: boolean }>;
    payLabOrder: (token: string, input: { requestId: string; orderId: string; amountPaise: number; note?: string }) => Promise<{ expenseId: string; paidPaise: number; replayed?: boolean }>;
    listInventory: (token: string) => Promise<Array<{ id: string; name: string; category: string; unit: string; threshold: number; usableQuantity: number; expiredQuantity: number; nextExpiry: string | null }>>;
    inventoryAlerts: (token: string) => Promise<Array<{ itemId: string; itemName: string; batchId: string | null; batchCode: string; expiresOn: string | null; quantity: number; threshold: number; alertType: 'expired' | 'expiring' | 'low_stock' }>>;
    createInventoryItem: (token: string, input: { name: string; category: string; unit: string; threshold: number; initialBatch?: { quantity: number; unitCostPaise: number; amountPaidPaise: number; batchCode: string; expiresOn: string | null; purchaseDate: string } }) => Promise<{ itemId: string; batchId?: string }>;
    updateInventoryItem: (token: string, input: { itemId: string; name: string; category: string; unit: string; threshold: number }) => Promise<{ ok: boolean }>;
    restockInventory: (token: string, input: { itemId: string; batch: { quantity: number; unitCostPaise: number; amountPaidPaise: number; batchCode: string; expiresOn: string | null; purchaseDate: string } }) => Promise<{ batchId: string }>;
    replaceExpiredInventory: (token: string, input: { batchId: string; batch: { quantity: number; unitCostPaise: number; amountPaidPaise: number; batchCode: string; expiresOn: string; purchaseDate: string } }) => Promise<{ batchId: string; clearedQuantity: number }>;
    useInventory: (token: string, input: { itemId: string; quantity: number; reason: string }) => Promise<{ remaining: number }>;
    adjustInventory: (token: string, input: { itemId: string; delta: number; reason: string }) => Promise<{ remaining: number }>;
    disposeExpiredInventory: (token: string, input: { batchId: string; quantity: number; reason: string }) => Promise<{ remaining: number }>;
    inventoryMovements: (token: string, itemId: string) => Promise<Array<Record<string, unknown>>>;
    inventoryPurchases: (token: string) => Promise<Array<Record<string, unknown>>>;
    revenueSummary: (token: string, date?: string) => Promise<Record<string, number | string>>;
    revenueHistory: (token: string, from: string, through: string) => Promise<Array<Record<string, number | string>>>;
    listExpenses: (token: string, from: string, through: string) => Promise<Array<Record<string, unknown>>>;
    createExpense: (token: string, input: { requestId: string; category: 'utilities' | 'rent' | 'other'; amountPaise: number; expenseDate: string; description: string }) => Promise<{ expenseId: string; replayed?: boolean }>;
    correctExpense: (token: string, input: { expenseId: string; amountPaise: number | null; reason: string }) => Promise<{ replacementId?: string }>;
    listBackups: (token: string) => Promise<{ backups: Array<{ fileName: string; createdAt: string; sizeBytes: number }>; lastFailure: string }>;
    createBackup: (token: string) => Promise<{ fileName: string; createdAt: string; sizeBytes: number }>;
    restoreBackup: (token: string, recoveryPassphrase: string) => Promise<{ ok: boolean; fileName: string }>;
    restoreBackupBeforeSetup: (recoveryPassphrase: string) => Promise<{ ok: boolean; fileName: string }>;
    recoveryConnectDrive: () => Promise<{ connected: boolean; account: string; state: { connected: boolean; account: string; folderName: string; location: string; backups: Array<{ id: string; fileName: string; createdAt: string; sizeBytes: number }> } }>;
    recoveryDriveStatus: () => Promise<{ connected: boolean; account: string; folderName: string; location: string; backups: Array<{ id: string; fileName: string; createdAt: string; sizeBytes: number }> }>;
    recoveryRestoreDriveBackup: (input: { fileId: string; recoveryPassphrase: string }) => Promise<{ ok: boolean; fileName: string }>;
    driveStatus: (token: string) => Promise<{ connected: boolean; account: string; folderName: string; location: string; backups: Array<{ id: string; fileName: string; createdAt: string; sizeBytes: number }> }>;
    saveDriveFolderName: (token: string, name: string) => Promise<{ folderName: string }>;
    connectDrive: (token: string) => Promise<{ connected: boolean; account: string }>;
    disconnectDrive: (token: string) => Promise<{ ok: boolean }>;
    uploadDriveBackup: (token: string) => Promise<{ fileName: string; sizeBytes: number }>;
    restoreDriveBackup: (token: string, input: { fileId: string; recoveryPassphrase: string }) => Promise<{ ok: boolean; fileName: string }>;
    getClinicSettings: (token: string) => Promise<{ clinicName: string; doctorName: string; doctorQualifications: string; address: string; phone: string; timezone: string; email: string }>;
    updateClinicSettings: (token: string, input: { clinicName: string; doctorName: string; doctorQualifications: string; address: string; phone: string }) => Promise<{ ok: boolean }>;
    changePassword: (token: string, input: { currentPassword: string; newPassword: string }) => Promise<{ ok: boolean }>;
  };
}
