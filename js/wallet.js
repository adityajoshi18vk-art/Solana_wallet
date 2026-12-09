import './polyfills.js';
import * as bip39 from 'bip39';
import { mnemonicToSeed, deriveSolanaAccount } from './derivation.js';

/**
 * Wallet Module — In-Memory Mnemonic & Multi-Account State
 *
 * Security rules:
 * - Recovery phrases, seeds, and private keys stay in module-scoped memory only.
 * - Never log secrets to the console.
 * - Never save secrets to localStorage, sessionStorage, or send them to a server.
 * - UI callers only receive public account metadata (never keypair/secretKey).
 */

let inMemoryMnemonic = null;
let inMemorySeed = null;
let derivedAccounts = [];
let activeAccountIndex = 0;

/**
 * Formats an internal account object into a public-safe summary for the UI.
 * Private keys (keypair.secretKey) are intentionally omitted.
 *
 * @param {object} account
 * @returns {{ index: number, name: string, derivationPath: string, publicKey: string, isActive: boolean }}
 */
function toPublicAccountSummary(account) {
  return {
    index: account.accountIndex,
    name: account.name,
    derivationPath: account.derivationPath,
    publicKey: account.publicKey,
    isActive: account.accountIndex === activeAccountIndex,
  };
}

/**
 * Generates a cryptographically secure random 12-word BIP-39 mnemonic phrase
 * and stores it in application memory.
 *
 * @returns {string} Space-separated 12-word recovery phrase for one-time display.
 */
export function createWalletMnemonic() {
  const mnemonic = bip39.generateMnemonic(128);
  inMemoryMnemonic = mnemonic;
  return mnemonic;
}

/**
 * Normalizes and validates a 12-word BIP-39 recovery phrase without mutating
 * active wallet state.
 *
 * @param {string} rawPhrase
 * @returns {string} Normalized 12-word mnemonic.
 */
export function validateMnemonicPhrase(rawPhrase) {
  const normalized = (rawPhrase || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const words = normalized ? normalized.split(' ') : [];

  if (words.length !== 12) {
    throw new Error('Recovery phrase must contain exactly 12 words.');
  }

  if (!bip39.validateMnemonic(normalized)) {
    throw new Error('Invalid BIP-39 recovery phrase. Please check spelling and word order.');
  }

  return normalized;
}

/**
 * Normalizes, validates, and imports an existing 12-word BIP-39 recovery phrase
 * into application memory, then derives the first Solana account (index 0).
 *
 * Security rules:
 * - Never logs the imported phrase.
 * - Never writes it to localStorage or sessionStorage.
 *
 * @param {string} rawPhrase - User-entered 12-word recovery phrase.
 * @returns {{ index: number, name: string, derivationPath: string, publicKey: string, isActive: boolean }}
 */
export function importWalletMnemonic(rawPhrase) {
  const normalized = validateMnemonicPhrase(rawPhrase);
  inMemoryMnemonic = normalized;
  return initializeWalletFromMnemonic();
}

/**
 * Loads a decrypted or newly created mnemonic into memory and derives
 * `accountCount` accounts (at least 1). Used both after creation/import and
 * when unlocking an encrypted wallet from IndexedDB.
 *
 * @param {string} mnemonic
 * @param {number} [accountCount=1]
 * @returns {Array<{ index: number, name: string, derivationPath: string, publicKey: string, isActive: boolean }>}
 */
export function restoreWalletFromMnemonic(mnemonic, accountCount = 1) {
  const normalized = validateMnemonicPhrase(mnemonic);
  const count = Number.isInteger(accountCount) && accountCount >= 1 ? accountCount : 1;

  inMemoryMnemonic = normalized;
  inMemorySeed = mnemonicToSeed(inMemoryMnemonic);
  derivedAccounts = [];
  activeAccountIndex = 0;

  for (let i = 0; i < count; i += 1) {
    createNextAccount();
  }

  // Keep Account #0 active after unlocking/restoring.
  activeAccountIndex = 0;
  return getWalletAccounts();
}

/**
 * Converts the active in-memory mnemonic into a BIP-39 seed and derives
 * the first Solana account (index 0: m/44'/501'/0'/0').
 *
 * @returns {{ index: number, name: string, derivationPath: string, publicKey: string, isActive: boolean }}
 */
export function initializeWalletFromMnemonic() {
  if (!inMemoryMnemonic) {
    throw new Error('No mnemonic is loaded in memory.');
  }

  inMemorySeed = mnemonicToSeed(inMemoryMnemonic);
  derivedAccounts = [];
  activeAccountIndex = 0;

  return createNextAccount();
}

/**
 * Derives a new Solana wallet account from the same mnemonic using the next
 * unique account index (0, 1, 2, ...).
 *
 * @returns {{ index: number, name: string, derivationPath: string, publicKey: string, isActive: boolean }}
 */
export function createNextAccount() {
  if (!inMemorySeed) {
    throw new Error('Wallet seed is not initialized. Create or import a wallet first.');
  }

  const nextIndex = derivedAccounts.length;
  const derived = deriveSolanaAccount(inMemorySeed, nextIndex);

  const accountRecord = {
    ...derived,
    name: `Wallet ${nextIndex + 1}`,
  };

  derivedAccounts.push(accountRecord);
  activeAccountIndex = nextIndex;

  return toPublicAccountSummary(accountRecord);
}

/**
 * Returns public-only summaries for all derived accounts in memory.
 *
 * @returns {Array<{ index: number, name: string, derivationPath: string, publicKey: string, isActive: boolean }>}
 */
export function getWalletAccounts() {
  return derivedAccounts.map(toPublicAccountSummary);
}

/**
 * Returns the currently active account's public summary, or null if none exist.
 *
 * @returns {{ index: number, name: string, derivationPath: string, publicKey: string, isActive: boolean } | null}
 */
export function getActiveAccount() {
  const active = derivedAccounts.find((acc) => acc.accountIndex === activeAccountIndex);
  return active ? toPublicAccountSummary(active) : null;
}

/**
 * Switches the active wallet account to the given account index.
 *
 * @param {number} accountIndex
 * @returns {{ index: number, name: string, derivationPath: string, publicKey: string, isActive: boolean }}
 */
export function setActiveAccount(accountIndex) {
  const target = derivedAccounts.find((acc) => acc.accountIndex === accountIndex);
  if (!target) {
    throw new Error(`Account index ${accountIndex} does not exist.`);
  }
  activeAccountIndex = accountIndex;
  return toPublicAccountSummary(target);
}

/**
 * Signs a Solana Transaction or VersionedTransaction locally in the browser
 * using the currently active account's in-memory Keypair. Private keys never
 * leave this module.
 *
 * @param {import('@solana/web3.js').Transaction | import('@solana/web3.js').VersionedTransaction} transaction
 * @returns {import('@solana/web3.js').Transaction | import('@solana/web3.js').VersionedTransaction}
 */
export function signWithActiveWallet(transaction) {
  const active = derivedAccounts.find((acc) => acc.accountIndex === activeAccountIndex);
  if (!active) {
    throw new Error('No active wallet account is available for signing.');
  }

  if (!transaction || typeof transaction.sign !== 'function') {
    throw new Error('Invalid transaction provided for signing.');
  }

  if ('version' in transaction) {
    transaction.sign([active.keypair]);
  } else {
    transaction.sign(active.keypair);
  }
  return transaction;
}

/**
 * Locks the wallet by clearing in-memory references to the mnemonic, seed, and
 * derived keypairs.
 *
 * Note: Setting JavaScript variables to null drops references so the garbage
 * collector can reclaim them, but JavaScript does not guarantee immediate or
 * hardware-level secure memory erasure.
 */
export function lockWallet() {
  inMemoryMnemonic = null;
  inMemorySeed = null;
  derivedAccounts = [];
  activeAccountIndex = 0;
}

/**
 * Alias for lockWallet() to clear sensitive in-memory wallet state.
 */
export function clearWalletMnemonic() {
  lockWallet();
}

/**
 * Checks whether a recovery phrase is currently loaded in memory without
 * exposing the phrase itself.
 *
 * @returns {boolean}
 */
export function hasWalletMnemonic() {
  return Boolean(inMemoryMnemonic);
}
