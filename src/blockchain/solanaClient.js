import { Connection, clusterApiUrl } from '@solana/web3.js';

// Always use Solana Devnet during development and testing, never Mainnet.
const DEVNET_RPC_URL = clusterApiUrl('devnet');

/**
 * Creates a Solana Devnet RPC connection.
 * @returns {Connection}
 */
export function createDevnetConnection() {
  return new Connection(DEVNET_RPC_URL, 'confirmed');
}
