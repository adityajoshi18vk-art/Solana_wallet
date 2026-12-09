import './polyfills.js';
import * as bip39 from 'bip39';
import { derivePath } from 'ed25519-hd-key';
import { Keypair } from '@solana/web3.js';

/**
 * Solana HD Wallet Derivation Module
 *
 * Seed generation:
 * A 12-word BIP-39 mnemonic is human-readable, but cryptographic key
 * derivation needs a fixed-length binary number. bip39.mnemonicToSeedSync()
 * hashes the mnemonic (using PBKDF2-HMAC-SHA512) into a 64-byte (512-bit)
 * binary seed.
 *
 * HD wallet derivation:
 * Hierarchical Deterministic (HD) wallets derive an unlimited tree of child
 * keypairs from a single master seed. Because the process is deterministic,
 * the same mnemonic and derivation path will always produce the exact same
 * Solana account.
 *
 * Derivation paths:
 * Solana uses the BIP-44 standard path: m/44'/501'/{accountIndex}'/0'
 *   - 44'  : BIP-44 multi-account standard
 *   - 501' : Solana's registered coin type (Ethereum uses 60', Bitcoin uses 0')
 *   - {accountIndex}' : Unique index for each wallet account (0', 1', 2', ...)
 *   - 0'   : Change level (Solana uses hardened 0' here)
 * The apostrophe (') means "hardened derivation", which is required for
 * Ed25519 keys used by Solana.
 *
 * Public keys and private keys:
 * Each derived Solana Keypair contains:
 *   - Private key (secretKey): 64 bytes kept strictly in memory to sign
 *     transactions. Anyone with it controls the account, so it is NEVER shown
 *     in the UI or logged.
 *   - Public key (publicKey): A Base58-encoded address derived from the
 *     private key. It is safe to share and display so others can send you SOL
 *     or SPL tokens.
 */

const SOLANA_COIN_TYPE = 501;

/**
 * Builds the standard hardened Solana BIP-44 derivation path for an account index.
 *
 * @param {number} accountIndex - Non-negative integer (0, 1, 2, ...).
 * @returns {string} Derivation path such as "m/44'/501'/0'/0'".
 */
export function getSolanaDerivationPath(accountIndex) {
  if (!Number.isInteger(accountIndex) || accountIndex < 0) {
    throw new Error('Account index must be a non-negative integer.');
  }
  return `m/44'/${SOLANA_COIN_TYPE}'/${accountIndex}'/0'`;
}

/**
 * Converts a BIP-39 mnemonic phrase into a 64-byte binary seed.
 *
 * @param {string} mnemonic - 12-word BIP-39 recovery phrase.
 * @returns {Buffer} 64-byte seed buffer.
 */
export function mnemonicToSeed(mnemonic) {
  return bip39.mnemonicToSeedSync(mnemonic);
}

/**
 * Derives a Solana Keypair from a binary seed at the given account index.
 *
 * @param {Buffer} seed - 64-byte BIP-39 seed.
 * @param {number} accountIndex - Unique account index (0, 1, 2, ...).
 * @returns {{ accountIndex: number, derivationPath: string, keypair: Keypair, publicKey: string }}
 */
export function deriveSolanaAccount(seed, accountIndex) {
  const derivationPath = getSolanaDerivationPath(accountIndex);

  // ed25519-hd-key expects the seed as a hex string and returns a 32-byte key.
  const derived = derivePath(derivationPath, seed.toString('hex'));

  // @solana/web3.js Keypair.fromSeed() expects a 32-byte Uint8Array.
  const keypair = Keypair.fromSeed(new Uint8Array(derived.key));

  return {
    accountIndex,
    derivationPath,
    keypair,
    publicKey: keypair.publicKey.toBase58(),
  };
}
