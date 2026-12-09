/**
 * Wallet Manager (In-Memory Only)
 *
 * Responsibilities (to be implemented step-by-step):
 * - Generate a local 12-word BIP-39 recovery phrase.
 * - Validate and import an existing recovery phrase.
 * - Derive multiple Solana accounts using BIP-44 path m/44'/501'/<index>'/0'.
 *
 * Security notes:
 * - Recovery phrases and private keys stay in memory only.
 * - Never store secrets in localStorage or send them to any external server.
 * - Never log recovery phrases or private keys to the console.
 */

// In-memory state for the current session (cleared when the tab refreshes or closes).
const walletState = {
  accounts: [],
  activeAccountIndex: 0,
};

/**
 * Returns the list of derived public account summaries (never private keys).
 * @returns {Array} List of account metadata objects.
 */
export function getAccounts() {
  return walletState.accounts;
}
