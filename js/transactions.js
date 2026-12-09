import './polyfills.js';
import { PublicKey, SystemProgram, Transaction, LAMPORTS_PER_SOL } from '@solana/web3.js';
import { getDevnetConnection, getSolBalance } from './solana.js';
import { getActiveAccount, signWithActiveWallet } from './wallet.js';

/**
 * Solana SOL Transfer Module (Devnet)
 *
 * What is a Solana transaction?
 * A Solana transaction is a packaged message containing one or more instructions
 * (actions for on-chain programs to execute), a recent blockhash (so old
 * transactions expire and cannot be replayed), and cryptographic signatures from
 * the accounts authorizing those instructions.
 *
 * What does SystemProgram.transfer() do?
 * Native SOL transfers are handled by Solana's built-in System Program. Calling
 * SystemProgram.transfer({ fromPubkey, toPubkey, lamports }) creates an
 * instruction telling the System Program to move `lamports` from the sender's
 * account to the recipient's account.
 *
 * What are lamports?
 * Lamports are the smallest unit of SOL (1 SOL = 1,000,000,000 lamports, 10^9).
 * All on-chain transfers and fees are specified in whole integer lamports.
 *
 * Why do transactions need signatures?
 * Signing a transaction with the sender's private key proves to every Solana
 * validator that the owner of `fromPubkey` authorized the transfer—without ever
 * revealing the private key itself.
 *
 * How does transaction confirmation work?
 * After submitting the signed transaction bytes to an RPC node, we wait for
 * validators to process the transaction in a block and reach the 'confirmed'
 * commitment level (voted on by a supermajority of cluster stake).
 */

const DEFAULT_FEE_LAMPORTS = 5000;

/**
 * Validates a Base58 Solana public key string.
 * @param {string} address
 * @returns {PublicKey}
 */
export function validateSolAddress(address) {
  const trimmed = (address || '').trim();
  if (!trimmed) {
    throw new Error('Please enter a recipient Solana address.');
  }

  try {
    return new PublicKey(trimmed);
  } catch {
    throw new Error('Invalid recipient Solana address. Check for typos.');
  }
}

/**
 * Validates a SOL amount input and converts it into integer lamports.
 * @param {string | number} amountInput
 * @returns {{ amountSol: number, lamports: number }}
 */
export function parseSolToLamports(amountInput) {
  const raw = String(amountInput ?? '').trim();
  if (!raw) {
    throw new Error('Please enter an amount in SOL.');
  }

  const amountSol = Number(raw);
  if (!Number.isFinite(amountSol) || amountSol <= 0) {
    throw new Error('Transfer amount must be a positive number.');
  }

  // Convert SOL to whole integer lamports (1 SOL = 10^9 lamports).
  const lamports = Math.round(amountSol * LAMPORTS_PER_SOL);
  if (lamports < 1) {
    throw new Error('Amount is too small (minimum is 0.000000001 SOL / 1 lamport).');
  }

  return { amountSol, lamports };
}

/**
 * Builds an Explorer URL for a Devnet transaction signature.
 * @param {string} signature
 * @returns {string}
 */
export function getDevnetExplorerUrl(signature) {
  return `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
}

/**
 * Validates inputs, builds an unsigned SystemProgram.transfer() transaction,
 * estimates the Devnet fee, and verifies the sender has enough SOL for both
 * the transfer amount and the network fee.
 *
 * Does NOT sign or submit anything until the user explicitly confirms.
 *
 * @param {{ recipientAddress: string, amountInput: string | number }} params
 */
export async function prepareSolTransfer({ recipientAddress, amountInput }) {
  const activeAccount = getActiveAccount();
  if (!activeAccount) {
    throw new Error('Create or import a wallet before sending SOL.');
  }

  const toPubkey = validateSolAddress(recipientAddress);
  const { amountSol, lamports } = parseSolToLamports(amountInput);
  const fromPubkey = new PublicKey(activeAccount.publicKey);
  const connection = getDevnetConnection();

  // Build the SystemProgram.transfer instruction and attach a fresh blockhash.
  const latestBlockhash = await connection.getLatestBlockhash('confirmed');
  const transaction = new Transaction({
    feePayer: fromPubkey,
    recentBlockhash: latestBlockhash.blockhash,
  }).add(
    SystemProgram.transfer({
      fromPubkey,
      toPubkey,
      lamports,
    })
  );

  // Estimate the exact network fee so we reserve enough SOL for transaction fees.
  const feeResponse = await connection.getFeeForMessage(
    transaction.compileMessage(),
    'confirmed'
  );
  const feeLamports = feeResponse?.value ?? DEFAULT_FEE_LAMPORTS;

  // Check sender's live Devnet SOL balance.
  const { lamports: senderLamports } = await getSolBalance(activeAccount.publicKey);
  const requiredLamports = lamports + feeLamports;

  if (senderLamports < requiredLamports) {
    const availableSol = (senderLamports / LAMPORTS_PER_SOL).toFixed(6);
    const neededSol = (requiredLamports / LAMPORTS_PER_SOL).toFixed(6);
    throw new Error(
      `Insufficient SOL balance. Need ${neededSol} SOL (including network fee), but only ${availableSol} SOL is available.`
    );
  }

  return {
    transaction,
    latestBlockhash,
    fromName: activeAccount.name,
    fromAddress: activeAccount.publicKey,
    toAddress: toPubkey.toBase58(),
    amountSol,
    lamports,
    feeLamports,
    feeSol: feeLamports / LAMPORTS_PER_SOL,
    totalSol: requiredLamports / LAMPORTS_PER_SOL,
  };
}

/**
 * Signs the prepared transaction locally in the browser, submits it once to
 * Solana Devnet (no automatic retries), and waits for 'confirmed' finality.
 *
 * @param {Awaited<ReturnType<typeof prepareSolTransfer>>} prepared
 * @returns {Promise<{ signature: string, explorerUrl: string }>}
 */
export async function submitPreparedTransfer(prepared) {
  const connection = getDevnetConnection();

  // Sign locally using the active wallet's in-memory Keypair.
  const signedTransaction = signWithActiveWallet(prepared.transaction);
  const rawTransaction = signedTransaction.serialize();

  // Submit once without automatic retries (maxRetries: 0).
  const signature = await connection.sendRawTransaction(rawTransaction, {
    maxRetries: 0,
    preflightCommitment: 'confirmed',
  });

  try {
    const confirmation = await connection.confirmTransaction(
      {
        signature,
        blockhash: prepared.latestBlockhash.blockhash,
        lastValidBlockHeight: prepared.latestBlockhash.lastValidBlockHeight,
      },
      'confirmed'
    );

    if (confirmation.value.err) {
      throw new Error(`Transaction failed on-chain: ${JSON.stringify(confirmation.value.err)}`);
    }

    return {
      signature,
      explorerUrl: getDevnetExplorerUrl(signature),
    };
  } catch (err) {
    // Attach the signature so the UI can warn the user to inspect Explorer
    // rather than automatically retrying an uncertain transaction.
    const wrapped = err instanceof Error ? err : new Error('Transaction confirmation failed.');
    wrapped.signature = signature;
    wrapped.explorerUrl = getDevnetExplorerUrl(signature);
    throw wrapped;
  }
}
