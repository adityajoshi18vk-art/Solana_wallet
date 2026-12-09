/**
 * Wallet Security Module (Web Crypto API)
 *
 * Uses the browser's built-in Web Crypto API (`crypto.subtle` and
 * `crypto.getRandomValues`) to protect a BIP-39 recovery phrase locally with a
 * user-chosen password.
 *
 * Security rules:
 * - Never store or log plaintext passwords, derived keys, or recovery phrases.
 * - Never send secrets to any external server.
 * - Always generate a fresh random salt (16 bytes) and IV (12 bytes) for every
 *   encryption operation.
 */

export const PBKDF2_ITERATIONS = 600000;
export const SALT_BYTE_LENGTH = 16;
export const IV_BYTE_LENGTH = 12;
export const MIN_PASSWORD_LENGTH = 10;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/**
 * Converts a Uint8Array into a Base64 string for safe serialization in IndexedDB.
 * @param {Uint8Array} bytes
 * @returns {string}
 */
function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/**
 * Converts a Base64 string back into a Uint8Array.
 * @param {string} base64
 * @returns {Uint8Array}
 */
function base64ToBytes(base64) {
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    throw new Error('Encrypted wallet data is malformed.');
  }
}

/**
 * Validates that a password meets minimum length (and optional confirmation match).
 * @param {string} password
 * @param {string} [confirmPassword]
 */
export function validatePassword(password, confirmPassword) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`);
  }

  if (confirmPassword !== undefined && password !== confirmPassword) {
    throw new Error('Passwords do not match.');
  }
}

/**
 * Derives a non-extractable 256-bit AES-GCM CryptoKey from a password and salt
 * using PBKDF2 with SHA-256 and 600,000 iterations.
 *
 * How this works:
 * 1. `importKey` wraps the raw UTF-8 password bytes as a PBKDF2 base key.
 * 2. `deriveKey` runs HMAC-SHA-256 600,000 times with the unique random salt,
 *    stretching the human password into a strong 256-bit AES key.
 * 3. `extractable` is set to `false` so JavaScript cannot export raw key bytes.
 *
 * @param {string} password
 * @param {Uint8Array | string} salt - 16-byte Uint8Array or Base64 string.
 * @param {number} [iterations=PBKDF2_ITERATIONS]
 * @returns {Promise<CryptoKey>}
 */
export async function deriveEncryptionKey(password, salt, iterations = PBKDF2_ITERATIONS) {
  if (typeof password !== 'string' || !password) {
    throw new Error('Please enter your wallet password.');
  }

  const saltBytes = typeof salt === 'string' ? base64ToBytes(salt) : salt;
  if (!(saltBytes instanceof Uint8Array) || saltBytes.byteLength < 8) {
    throw new Error('Invalid key derivation salt.');
  }

  const passwordBytes = textEncoder.encode(password);

  // Import the password as raw key material for PBKDF2 (cannot be exported).
  const baseKey = await crypto.subtle.importKey(
    'raw',
    passwordBytes,
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );

  // Stretch the password into a 256-bit AES-GCM key.
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    {
      name: 'AES-GCM',
      length: 256,
    },
    false,
    ['encrypt', 'decrypt']
  );
}

/**
 * Encrypts a BIP-39 mnemonic phrase locally using AES-256-GCM and a fresh
 * random salt + IV generated via `crypto.getRandomValues()`.
 *
 * @param {string} mnemonic - Plaintext 12-word recovery phrase.
 * @param {string} password - User password (minimum 10 characters).
 * @returns {Promise<{
 *   encryptedMnemonic: string,
 *   salt: string,
 *   iv: string,
 *   algorithm: string,
 *   kdf: string,
 *   hash: string,
 *   iterations: number
 * }>}
 */
export async function encryptMnemonic(mnemonic, password) {
  if (typeof mnemonic !== 'string' || !mnemonic.trim()) {
    throw new Error('Cannot encrypt an empty recovery phrase.');
  }
  validatePassword(password);

  // Generate a unique 16-byte salt for PBKDF2 and a unique 12-byte IV for AES-GCM.
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTE_LENGTH));
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTE_LENGTH));

  const encryptionKey = await deriveEncryptionKey(password, salt, PBKDF2_ITERATIONS);
  const plaintextBytes = textEncoder.encode(mnemonic.trim());

  // AES-256-GCM produces both the ciphertext and an authentication tag.
  const ciphertextBuffer = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
    },
    encryptionKey,
    plaintextBytes
  );

  return {
    encryptedMnemonic: bytesToBase64(new Uint8Array(ciphertextBuffer)),
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    algorithm: 'AES-256-GCM',
    kdf: 'PBKDF2',
    hash: 'SHA-256',
    iterations: PBKDF2_ITERATIONS,
  };
}

/**
 * Decrypts a stored AES-256-GCM encrypted mnemonic using the user's password
 * and the stored PBKDF2 salt + AES-GCM IV.
 *
 * If the password is wrong or the ciphertext/IV/salt has been altered,
 * AES-GCM authentication fails and a clean error is thrown without leaking
 * partial data.
 *
 * @param {{
 *   encryptedMnemonic: string,
 *   salt: string,
 *   iv: string,
 *   iterations?: number,
 *   metadata?: { iterations?: number }
 * }} encryptedData
 * @param {string} password
 * @returns {Promise<string>} Decrypted recovery phrase.
 */
export async function decryptMnemonic(encryptedData, password) {
  if (!encryptedData || !encryptedData.encryptedMnemonic || !encryptedData.salt || !encryptedData.iv) {
    throw new Error('Stored wallet data is missing required encryption fields.');
  }
  if (typeof password !== 'string' || !password) {
    throw new Error('Please enter your wallet password.');
  }

  const saltBytes = base64ToBytes(encryptedData.salt);
  const ivBytes = base64ToBytes(encryptedData.iv);
  const ciphertextBytes = base64ToBytes(encryptedData.encryptedMnemonic);
  const iterations =
    encryptedData.iterations ||
    encryptedData.metadata?.iterations ||
    PBKDF2_ITERATIONS;

  const decryptionKey = await deriveEncryptionKey(password, saltBytes, iterations);

  try {
    const decryptedBuffer = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: ivBytes,
      },
      decryptionKey,
      ciphertextBytes
    );

    const mnemonic = textDecoder.decode(decryptedBuffer);
    if (!mnemonic) {
      throw new Error('Decrypted recovery phrase is empty.');
    }
    return mnemonic;
  } catch {
    // AES-GCM throws OperationError when either the password is incorrect or
    // the ciphertext/IV authentication tag does not match.
    throw new Error('Incorrect password or corrupted encrypted wallet data.');
  }
}
