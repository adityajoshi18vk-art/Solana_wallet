import './polyfills.js';
import { Connection, PublicKey, clusterApiUrl, LAMPORTS_PER_SOL } from '@solana/web3.js';
import { TOKEN_PROGRAM_ID } from '@solana/spl-token';

/**
 * Solana Blockchain Connectivity Module (Devnet)
 *
 * What is Solana RPC?
 * RPC (Remote Procedure Call) is the communication protocol that lets our
 * browser wallet talk to a Solana validator node over HTTPS. Through the RPC
 * endpoint, we can read account balances, inspect token accounts, and submit
 * signed transactions without running our own full Solana node.
 *
 * What is Devnet?
 * Devnet is Solana's public developer test network. It behaves like Mainnet
 * (the live network with real financial value), except Devnet SOL has no real-
 * world monetary value and can be requested from faucets for testing.
 *
 * What are lamports?
 * Just as 1 US Dollar equals 100 cents, 1 SOL equals 1,000,000,000 lamports
 * (10^9). Solana stores all balances as whole-number lamports to avoid
 * floating-point rounding errors. We divide by LAMPORTS_PER_SOL to show SOL.
 */

export const ACTIVE_NETWORK = 'devnet';

const DEVNET_RPC_URL = clusterApiUrl('devnet');

// Create a reusable Connection to Solana Devnet using 'confirmed' commitment.
const devnetConnection = new Connection(DEVNET_RPC_URL, 'confirmed');

/**
 * Returns the currently active Solana network identifier.
 * Devnet remains the active network by default.
 *
 * @returns {'devnet' | 'mainnet-beta'}
 */
export function getActiveNetwork() {
  return ACTIVE_NETWORK;
}

/**
 * Returns a Connection for the specified Solana network.
 * Returns the shared Devnet connection for 'devnet', and only creates a
 * Mainnet-Beta Connection when explicitly passed 'mainnet-beta'.
 *
 * @param {'devnet' | 'mainnet-beta'} [network]
 * @returns {Connection}
 */
export function getConnectionForNetwork(network = ACTIVE_NETWORK) {
  if (network === 'devnet') {
    return devnetConnection;
  }
  if (network === 'mainnet-beta') {
    return new Connection(clusterApiUrl('mainnet-beta'), 'confirmed');
  }
  throw new Error(`Unsupported Solana network: ${String(network)}`);
}

/**
 * Builds a Solana Explorer transaction URL for the given network.
 *
 * @param {string} signature
 * @param {'devnet' | 'mainnet-beta'} [network]
 * @returns {string}
 */
export function getExplorerUrl(signature, network = ACTIVE_NETWORK) {
  if (network === 'mainnet-beta') {
    return `https://explorer.solana.com/tx/${signature}`;
  }
  if (network === 'devnet') {
    return `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
  }
  throw new Error(`Unsupported Solana network: ${String(network)}`);
}

/**
 * Fetches the SOL balance for a given Base58 public address from Solana Devnet
 * (or an explicitly specified network).
 *
 * How getBalance() works:
 * 1. Convert the Base58 address string into a Solana PublicKey object.
 * 2. Call connection.getBalance(publicKey), which sends a JSON-RPC
 *    `getBalance` request to the node.
 * 3. The node returns the account's balance as an integer number of lamports.
 * 4. Divide lamports by LAMPORTS_PER_SOL (1,000,000,000) to convert to SOL.
 *
 * @param {string} publicKeyAddress - Base58-encoded Solana public key.
 * @param {'devnet' | 'mainnet-beta'} [network]
 * @returns {Promise<{ lamports: number, sol: number }>}
 */
export async function getSolBalance(publicKeyAddress, network = ACTIVE_NETWORK) {
  const publicKey = new PublicKey(publicKeyAddress);
  const connection = getConnectionForNetwork(network);
  const lamports = await connection.getBalance(publicKey);
  const sol = lamports / LAMPORTS_PER_SOL;

  return { lamports, sol };
}

/**
 * Returns the active Solana Devnet Connection instance.
 * @returns {Connection}
 */
export function getDevnetConnection() {
  return devnetConnection;
}

/**
 * SPL Token Concepts (Beginner Guide)
 *
 * What are SPL tokens?
 * SPL (Solana Program Library) tokens are custom fungible tokens built on
 * Solana—similar to ERC-20 tokens on Ethereum. Examples include USDC, USDT,
 * and project-specific tokens.
 *
 * What are token accounts?
 * Unlike native SOL (which is stored directly at your main wallet address),
 * each SPL token you hold lives inside a separate "Token Account" owned by
 * your wallet. If a wallet has never received a token, it will have 0 token
 * accounts for that mint.
 *
 * What is a mint address?
 * Every SPL token type is uniquely identified by its Mint Address (a Base58
 * public key). Importantly, Devnet and Mainnet have DIFFERENT mint addresses
 * for tokens like USDC. You must never assume an unknown mint address is USDC.
 *
 * What are token decimals?
 * Like lamports for SOL, SPL token amounts are stored on-chain as whole
 * integers. The token's `decimals` field tells us how many decimal places to
 * shift left (e.g., USDC uses 6 decimals, so raw 1_500_000 = 1.5 USDC).
 */

// Explicitly separate Devnet and Mainnet mint addresses.
// Only Devnet mints are used to verify token identities while connected to Devnet.
export const VERIFIED_TOKEN_MINTS = {
  devnet: {
    // Circle's official Devnet USDC mint
    '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU': {
      symbol: 'USDC',
      name: 'USD Coin (Devnet)',
    },
    // Canonical Wrapped SOL mint
    So11111111111111111111111111111111111111112: {
      symbol: 'wSOL',
      name: 'Wrapped SOL',
    },
  },
  mainnet: {
    // Circle's official Mainnet USDC mint (listed for reference; NOT active on Devnet)
    EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: {
      symbol: 'USDC',
      name: 'USD Coin',
    },
  },
};

/**
 * Converts a raw integer token amount string and decimal count into a
 * human-readable decimal string without floating-point rounding errors.
 *
 * @param {string} rawAmount - Integer amount in smallest token units.
 * @param {number} decimals - Number of decimal places defined by the token mint.
 * @returns {string}
 */
export function formatTokenAmount(rawAmount, decimals) {
  if (!decimals || decimals <= 0) {
    return rawAmount;
  }

  const padded = rawAmount.padStart(decimals + 1, '0');
  const wholePart = padded.slice(0, -decimals);
  const fractionPart = padded.slice(-decimals).replace(/0+$/, '');

  return fractionPart ? `${wholePart}.${fractionPart}` : wholePart;
}

/**
 * Fetches all SPL token accounts owned by a wallet on Solana Devnet.
 *
 * @param {string} ownerAddress - Base58 public key of the wallet.
 * @returns {Promise<Array<{
 *   tokenAccountAddress: string,
 *   mint: string,
 *   symbol: string,
 *   name: string,
 *   isVerified: boolean,
 *   decimals: number,
 *   rawAmount: string,
 *   formattedAmount: string,
 *   numericAmount: number
 * }>>}
 */
export async function getSplTokenBalances(ownerAddress) {
  const ownerPublicKey = new PublicKey(ownerAddress);

  // Query all token accounts owned by this wallet under the SPL Token Program.
  const response = await devnetConnection.getParsedTokenAccountsByOwner(ownerPublicKey, {
    programId: TOKEN_PROGRAM_ID,
  });

  // If the wallet has no token accounts, response.value is an empty array [].
  return response.value.map(({ pubkey, account }) => {
    const info = account.data.parsed.info;
    const mint = info.mint;
    const tokenAmount = info.tokenAmount;
    const decimals = tokenAmount.decimals;
    const rawAmount = tokenAmount.amount;

    // Only label a token as USDC (or another symbol) if its mint matches our
    // verified Devnet registry—never assume an arbitrary mint is USDC.
    const verifiedMeta = VERIFIED_TOKEN_MINTS.devnet[mint];

    return {
      tokenAccountAddress: pubkey.toBase58(),
      mint,
      symbol: verifiedMeta ? verifiedMeta.symbol : 'SPL',
      name: verifiedMeta ? verifiedMeta.name : 'Unverified SPL Token',
      isVerified: Boolean(verifiedMeta),
      decimals,
      rawAmount,
      formattedAmount: formatTokenAmount(rawAmount, decimals),
      numericAmount: tokenAmount.uiAmount ?? 0,
    };
  });
}
