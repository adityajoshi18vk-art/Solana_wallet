/**
 * Wallet IndexedDB Storage Module
 *
 * Persists ONLY encrypted wallet data (ciphertext, salt, IV, and non-sensitive
 * metadata) in the browser's IndexedDB. Plaintext passwords, recovery phrases,
 * encryption keys, and private keys are NEVER written to IndexedDB or
 * localStorage.
 */

const DB_NAME = 'solana-educational-wallet';
const DB_VERSION = 1;
const STORE_NAME = 'encrypted_wallets';
const PRIMARY_WALLET_ID = 'primary-wallet';

const FORBIDDEN_PLAINTEXT_KEYS = [
  'password',
  'mnemonic',
  'seed',
  'secretKey',
  'privateKey',
  'encryptionKey',
];

/**
 * Opens (and initializes if needed) the IndexedDB database.
 * @returns {Promise<IDBDatabase>}
 */
function openDatabase() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not supported in this browser environment.'));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };

    request.onsuccess = (event) => {
      resolve(event.target.result);
    };

    request.onerror = () => {
      reject(request.error || new Error('Failed to open IndexedDB wallet database.'));
    };
  });
}

/**
 * Verifies that walletData contains required encrypted fields and does NOT
 * contain any plaintext secret fields.
 * @param {object} walletData
 */
function assertSafeEncryptedPayload(walletData) {
  if (!walletData || typeof walletData !== 'object') {
    throw new Error('Wallet data must be an object.');
  }

  for (const key of FORBIDDEN_PLAINTEXT_KEYS) {
    if (key in walletData && walletData[key] !== undefined) {
      throw new Error(`Refusing to persist sensitive plaintext field "${key}" in IndexedDB.`);
    }
  }

  if (!walletData.encryptedMnemonic || !walletData.salt || !walletData.iv) {
    throw new Error('Encrypted wallet payload is missing encryptedMnemonic, salt, or iv.');
  }
}

/**
 * Saves an encrypted wallet record to IndexedDB.
 *
 * Stored record structure:
 * - id: 'primary-wallet'
 * - encryptedMnemonic: Base64 AES-256-GCM ciphertext
 * - salt: Base64 16-byte PBKDF2 salt
 * - iv: Base64 12-byte AES-GCM IV
 * - metadata: { algorithm, kdf, hash, iterations, accountCount, network }
 * - createdAt: ISO timestamp (preserved across metadata updates if provided)
 * - updatedAt: ISO timestamp
 *
 * @param {object} walletData
 * @returns {Promise<object>} The stored encrypted record (without secrets).
 */
export async function saveEncryptedWallet(walletData) {
  assertSafeEncryptedPayload(walletData);

  const db = await openDatabase();
  const now = new Date().toISOString();

  const record = {
    id: PRIMARY_WALLET_ID,
    encryptedMnemonic: walletData.encryptedMnemonic,
    salt: walletData.salt,
    iv: walletData.iv,
    metadata: {
      algorithm: walletData.algorithm || walletData.metadata?.algorithm || 'AES-256-GCM',
      kdf: walletData.kdf || walletData.metadata?.kdf || 'PBKDF2',
      hash: walletData.hash || walletData.metadata?.hash || 'SHA-256',
      iterations: walletData.iterations || walletData.metadata?.iterations || 600000,
      accountCount: walletData.accountCount ?? walletData.metadata?.accountCount ?? 1,
      network: walletData.network || walletData.metadata?.network || 'devnet',
    },
    createdAt: walletData.createdAt || now,
    updatedAt: now,
  };

  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    const request = store.put(record);

    request.onerror = () => {
      reject(request.error || new Error('Failed to save encrypted wallet in IndexedDB.'));
    };

    transaction.oncomplete = () => {
      db.close();
      resolve(record);
    };

    transaction.onerror = () => {
      db.close();
      reject(transaction.error || new Error('IndexedDB write transaction failed.'));
    };
  });
}

/**
 * Retrieves the stored encrypted wallet record from IndexedDB, or null if none exists.
 * @returns {Promise<object | null>}
 */
export async function getEncryptedWallet() {
  const db = await openDatabase();

  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readonly');
    const store = transaction.objectStore(STORE_NAME);
    const request = store.get(PRIMARY_WALLET_ID);

    let result = null;
    request.onsuccess = () => {
      result = request.result || null;
    };

    request.onerror = () => {
      reject(request.error || new Error('Failed to read encrypted wallet from IndexedDB.'));
    };

    transaction.oncomplete = () => {
      db.close();
      resolve(result);
    };

    transaction.onerror = () => {
      db.close();
      reject(transaction.error || new Error('IndexedDB read transaction failed.'));
    };
  });
}

/**
 * Deletes the stored encrypted wallet record from IndexedDB.
 * @returns {Promise<void>}
 */
export async function deleteEncryptedWallet() {
  const db = await openDatabase();

  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    const request = store.delete(PRIMARY_WALLET_ID);

    request.onerror = () => {
      reject(request.error || new Error('Failed to delete encrypted wallet from IndexedDB.'));
    };

    transaction.oncomplete = () => {
      db.close();
      resolve();
    };

    transaction.onerror = () => {
      db.close();
      reject(transaction.error || new Error('IndexedDB delete transaction failed.'));
    };
  });
}
