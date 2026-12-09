import './polyfills.js';
import { PublicKey, Transaction, LAMPORTS_PER_SOL } from '@solana/web3.js';
import {
  ACCOUNT_SIZE,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
  unpackAccount,
} from '@solana/spl-token';
import {
  VERIFIED_TOKEN_MINTS,
  formatTokenAmount,
  getDevnetConnection,
  getSolBalance,
} from './solana.js';
import { getActiveAccount, signWithActiveWallet } from './wallet.js';
import { getDevnetExplorerUrl, validateSolAddress } from './transactions.js';

/**
 * Solana SPL Token Transfer Module (Devnet)
 *
 * Beginner Guide to SPL Token Concepts:
 *
 * 1. What are SPL tokens?
 *    SPL (Solana Program Library) tokens are custom fungible tokens on Solana
 *    (similar to ERC-20 tokens on Ethereum), such as USDC or Wrapped SOL. Unlike
 *    native SOL—which lives directly at your wallet's main address—SPL tokens
 *    are tracked by the on-chain SPL Token Program.
 *
 * 2. What is a token mint address?
 *    Every SPL token type has a unique Mint Address (a Base58 public key) that
 *    defines the token's identity, total supply, and decimal precision. Devnet
 *    and Mainnet use DIFFERENT mint addresses for tokens like USDC. You must
 *    always verify the exact mint address against a trusted registry and never
 *    assume a token is USDC just because its symbol says "USDC".
 *
 * 3. What is an Associated Token Account (ATA)?
 *    To hold an SPL token, a wallet needs a token account linked to both the
 *    wallet owner and the token's mint. An Associated Token Account (ATA) is the
 *    standard, deterministic token account address derived from
 *    (walletAddress, mintAddress). If a recipient has never held that token
 *    before, their ATA will not exist yet—so the sender's transaction can
 *    include an instruction to create it and pay its one-time SOL rent-exempt
 *    reserve.
 *
 * 4. Why do token decimals matter?
 *    Solana stores all token amounts on-chain as whole integers (64-bit unsigned
 *    integers) with no decimal point. A token's `decimals` value tells wallets
 *    how many fractional digits exist (e.g., USDC uses 6 decimals, so 1.5 USDC
 *    is stored on-chain as 1_500_000 raw units; another token might use 9, 2, or
 *    0 decimals). Converting user input directly into BigInt raw units via
 *    string math avoids JavaScript floating-point rounding bugs.
 *
 * 5. How do SPL token transfers work?
 *    - Verify the sender owns the source token account, its mint matches, and
 *      its live on-chain balance covers the transfer.
 *    - Derive the sender and recipient ATAs; check if the recipient ATA exists.
 *    - Build a Transaction with `createAssociatedTokenAccountInstruction` (only
 *      if the recipient ATA does not exist yet) followed by
 *      `createTransferCheckedInstruction` (which validates the mint and
 *      decimals on-chain).
 *    - Confirm the sender holds enough native SOL to cover the network fee plus
 *      any ATA rent-exemption deposit.
 *    - Sign locally in memory with the active wallet's keypair and submit once
 *      to Solana Devnet.
 */

const DEFAULT_FEE_LAMPORTS = 5000;

/**
 * Expands a positive finite JS number (including scientific notation such as
 * 1e-7) into a plain base-10 decimal string so it can be parsed without
 * floating-point precision loss.
 *
 * @param {number} value
 * @returns {string}
 */
function numberToPlainDecimalString(value) {
  const str = String(value);
  const match = str.match(/^(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/);
  if (!match) {
    return str;
  }

  const intPart = match[1];
  const fracPart = match[2] || '';
  const exponent = Number(match[3]);
  const digits = intPart + fracPart;

  if (exponent >= 0) {
    const zerosToAdd = exponent - fracPart.length;
    if (zerosToAdd >= 0) {
      return digits + '0'.repeat(zerosToAdd);
    }
    const splitAt = intPart.length + exponent;
    return `${digits.slice(0, splitAt)}.${digits.slice(splitAt)}`;
  }

  const zerosBefore = Math.abs(exponent) - intPart.length;
  if (zerosBefore >= 0) {
    return `0.${'0'.repeat(zerosBefore)}${digits}`;
  }
  const splitAt = intPart.length + exponent;
  return `${digits.slice(0, splitAt)}.${digits.slice(splitAt)}`;
}

/**
 * Validates a positive finite decimal token amount and converts it cleanly into
 * BigInt raw base units for any integer `decimals >= 0` without floating-point
 * precision loss.
 *
 * @param {string | number} amountInput
 * @param {number} decimals
 * @returns {bigint}
 */
export function parseTokenAmountToRaw(amountInput, decimals) {
  if (!Number.isInteger(decimals) || decimals < 0) {
    throw new Error('Token decimals must be a non-negative integer.');
  }

  let decimalStr;
  if (typeof amountInput === 'number') {
    if (!Number.isFinite(amountInput)) {
      throw new Error('Transfer amount must be a positive finite number.');
    }
    if (amountInput <= 0) {
      throw new Error('Transfer amount must be greater than zero.');
    }
    decimalStr = numberToPlainDecimalString(amountInput);
  } else if (typeof amountInput === 'string') {
    decimalStr = amountInput.trim();
    if (!decimalStr) {
      throw new Error('Please enter a token amount.');
    }
  } else if (amountInput === null || amountInput === undefined) {
    throw new Error('Please enter a token amount.');
  } else {
    throw new Error('Transfer amount must be a positive finite number.');
  }

  // Accept standard positive base-10 decimal notation only (no signs, commas, or NaN/Infinity).
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(decimalStr)) {
    throw new Error('Transfer amount must be a positive finite decimal number.');
  }

  const [wholeRaw, fracRaw = ''] = decimalStr.split('.');
  const wholePart = wholeRaw || '0';

  if (fracRaw.length > decimals) {
    if (decimals === 0) {
      throw new Error('This token uses 0 decimals and does not support fractional amounts.');
    }
    throw new Error(
      `Too many decimal places. This token supports at most ${decimals} decimal place${decimals === 1 ? '' : 's'}.`
    );
  }

  const paddedFrac = fracRaw.padEnd(decimals, '0');
  const rawUnits = BigInt(`${wholePart}${paddedFrac}`);

  if (rawUnits <= 0n) {
    throw new Error('Transfer amount must be greater than zero.');
  }

  return rawUnits;
}

/**
 * Parses and validates a PublicKey-like value (PublicKey instance or Base58 string).
 *
 * @param {string | PublicKey | null | undefined} value
 * @param {string} errorMessage
 * @returns {PublicKey}
 */
function parsePublicKeyField(value, errorMessage) {
  try {
    if (!value) {
      throw new Error(errorMessage);
    }
    return value instanceof PublicKey ? value : new PublicKey(String(value).trim());
  } catch {
    throw new Error(errorMessage);
  }
}

/**
 * Extracts owner, mint, frozen status, decimals (if parsed), and raw balance
 * from a Devnet `getParsedAccountInfo` response value.
 *
 * @param {PublicKey} accountPubkey
 * @param {import('@solana/web3.js').AccountInfo<Buffer | import('@solana/web3.js').ParsedAccountData> | null} accountInfo
 * @returns {{ owner: string, mint: string, rawAmount: bigint, decimals: number | null, isFrozen: boolean }}
 */
function extractTokenAccountState(accountPubkey, accountInfo) {
  if (!accountInfo) {
    throw new Error('Source SPL token account was not found on Solana Devnet.');
  }

  if (accountInfo.owner && !accountInfo.owner.equals(TOKEN_PROGRAM_ID)) {
    throw new Error('Source account is not owned by the SPL Token Program.');
  }

  const data = accountInfo.data;
  if (data && typeof data === 'object' && 'parsed' in data) {
    const info = data.parsed?.info;
    if (!info || !info.mint || !info.owner || !info.tokenAmount) {
      throw new Error('Unable to parse on-chain source token account details.');
    }
    return {
      owner: String(info.owner),
      mint: String(info.mint),
      rawAmount: BigInt(String(info.tokenAmount.amount ?? '0')),
      decimals:
        typeof info.tokenAmount.decimals === 'number' ? info.tokenAmount.decimals : null,
      isFrozen: info.state === 'frozen',
    };
  }

  if (data && (Buffer.isBuffer(data) || data instanceof Uint8Array)) {
    const unpacked = unpackAccount(accountPubkey, accountInfo, TOKEN_PROGRAM_ID);
    return {
      owner: unpacked.owner.toBase58(),
      mint: unpacked.mint.toBase58(),
      rawAmount: unpacked.amount,
      decimals: null,
      isFrozen: unpacked.isFrozen,
    };
  }

  throw new Error('Unsupported source token account data format.');
}

/**
 * Validates inputs and on-chain state, derives ATAs, builds an unsigned SPL
 * token transfer transaction (creating the recipient ATA if missing), estimates
 * network fee and ATA rent-exemption, and verifies sufficient token + SOL
 * balances. Does NOT sign or broadcast until explicitly confirmed.
 *
 * @param {{
 *   token: {
 *     mint: string | PublicKey,
 *     tokenAccountAddress: string | PublicKey,
 *     decimals: number,
 *     rawAmount: string | number | bigint,
 *     symbol?: string,
 *     name?: string,
 *     isVerified?: boolean
 *   },
 *   recipientAddress: string,
 *   amountInput: string | number
 * }} params
 */
export async function prepareSplTokenTransfer({ token, recipientAddress, amountInput }) {
  const activeAccount = getActiveAccount();
  if (!activeAccount) {
    throw new Error('Create or import a wallet before sending SPL tokens.');
  }

  const recipientPubkey = validateSolAddress(recipientAddress);

  if (!token || typeof token !== 'object') {
    throw new Error('Please select an SPL token to send.');
  }

  const mintPubkey = parsePublicKeyField(token.mint, 'Invalid token mint address.');
  const sourceTokenAccountPubkey = parsePublicKeyField(
    token.tokenAccountAddress,
    'Invalid source token account address.'
  );

  if (!Number.isInteger(token.decimals) || token.decimals < 0) {
    throw new Error('Invalid token decimals.');
  }
  const decimals = token.decimals;

  const rawBalanceStr = String(token.rawAmount ?? '').trim();
  if (!/^\d+$/.test(rawBalanceStr)) {
    throw new Error('Invalid token raw balance.');
  }
  const cachedRawBalance = BigInt(rawBalanceStr);

  // Never identify USDC or any verified token by symbol—only trust our Devnet mint registry.
  const mintStr = mintPubkey.toBase58();
  const verifiedMeta = VERIFIED_TOKEN_MINTS.devnet[mintStr];
  const isVerified = Boolean(verifiedMeta);
  const tokenSymbol = verifiedMeta ? verifiedMeta.symbol : 'Unverified SPL';
  const tokenName = verifiedMeta ? verifiedMeta.name : 'Unverified SPL Token';

  const transferRawAmount = parseTokenAmountToRaw(amountInput, decimals);
  const amountDisplay = formatTokenAmount(transferRawAmount.toString(), decimals);

  if (transferRawAmount > cachedRawBalance) {
    const availableDisplay = formatTokenAmount(cachedRawBalance.toString(), decimals);
    throw new Error(
      `Insufficient ${tokenSymbol} balance. Available: ${availableDisplay}, requested: ${amountDisplay}.`
    );
  }

  const senderPubkey = new PublicKey(activeAccount.publicKey);
  const connection = getDevnetConnection();

  // Verify live on-chain source token account ownership, mint match, and balance.
  const parsedAccountResp = await connection.getParsedAccountInfo(
    sourceTokenAccountPubkey,
    'confirmed'
  );
  const onChainSource = extractTokenAccountState(
    sourceTokenAccountPubkey,
    parsedAccountResp?.value ?? null
  );

  if (onChainSource.owner !== senderPubkey.toBase58()) {
    throw new Error('Active wallet does not own the selected source token account.');
  }

  if (onChainSource.mint !== mintStr) {
    throw new Error('Source token account mint does not match the selected token mint.');
  }

  if (onChainSource.decimals !== null && onChainSource.decimals !== decimals) {
    throw new Error('Selected token decimals do not match the on-chain token account.');
  }

  if (onChainSource.isFrozen) {
    throw new Error('Source token account is frozen and cannot send tokens.');
  }

  if (onChainSource.rawAmount < transferRawAmount) {
    const availableDisplay = formatTokenAmount(onChainSource.rawAmount.toString(), decimals);
    throw new Error(
      `Insufficient ${tokenSymbol} balance on-chain. Available: ${availableDisplay}, requested: ${amountDisplay}.`
    );
  }

  // Derive standard Associated Token Accounts for sender and recipient.
  const senderAta = getAssociatedTokenAddressSync(
    mintPubkey,
    senderPubkey,
    false,
    TOKEN_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );
  const recipientAta = getAssociatedTokenAddressSync(
    mintPubkey,
    recipientPubkey,
    false,
    TOKEN_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );

  // Check if the recipient already has an ATA for this mint on Devnet.
  const recipientAtaInfo = await connection.getAccountInfo(recipientAta, 'confirmed');
  const needsAtaCreation = !recipientAtaInfo;

  // Build the unsigned transaction (create recipient ATA first if missing, then transferChecked).
  const latestBlockhash = await connection.getLatestBlockhash('confirmed');
  const transaction = new Transaction({
    feePayer: senderPubkey,
    recentBlockhash: latestBlockhash.blockhash,
  });

  if (needsAtaCreation) {
    transaction.add(
      createAssociatedTokenAccountInstruction(
        senderPubkey,
        recipientAta,
        recipientPubkey,
        mintPubkey,
        TOKEN_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID
      )
    );
  }

  const sourceAccountForTransfer = sourceTokenAccountPubkey.equals(senderAta)
    ? senderAta
    : sourceTokenAccountPubkey;

  transaction.add(
    createTransferCheckedInstruction(
      sourceAccountForTransfer,
      mintPubkey,
      recipientAta,
      senderPubkey,
      transferRawAmount,
      decimals,
      [],
      TOKEN_PROGRAM_ID
    )
  );

  // Estimate network fee and (when creating a new ATA) the one-time rent-exempt reserve.
  const feeResponse = await connection.getFeeForMessage(
    transaction.compileMessage(),
    'confirmed'
  );
  const feeLamports = feeResponse?.value ?? DEFAULT_FEE_LAMPORTS;
  const ataRentLamports = needsAtaCreation
    ? await connection.getMinimumBalanceForRentExemption(ACCOUNT_SIZE, 'confirmed')
    : 0;
  const totalSolLamports = feeLamports + ataRentLamports;

  // Ensure the sender has enough native SOL to cover fees + ATA rent.
  const { lamports: senderSolLamports } = await getSolBalance(activeAccount.publicKey);
  if (senderSolLamports < totalSolLamports) {
    const availableSol = (senderSolLamports / LAMPORTS_PER_SOL).toFixed(6);
    const neededSol = (totalSolLamports / LAMPORTS_PER_SOL).toFixed(6);
    const costLabel = needsAtaCreation
      ? 'network fee and recipient token account rent'
      : 'network fee';
    throw new Error(
      `Insufficient SOL for ${costLabel}. Need ${neededSol} SOL, but only ${availableSol} SOL is available.`
    );
  }

  return {
    transaction,
    latestBlockhash,
    fromName: activeAccount.name,
    fromAddress: activeAccount.publicKey,
    toAddress: recipientPubkey.toBase58(),
    recipientAtaAddress: recipientAta.toBase58(),
    needsAtaCreation,
    mint: mintStr,
    tokenSymbol,
    tokenName,
    isVerified,
    decimals,
    amountDisplay,
    rawAmountStr: transferRawAmount.toString(),
    feeLamports,
    feeSol: feeLamports / LAMPORTS_PER_SOL,
    ataRentLamports,
    ataRentSol: ataRentLamports / LAMPORTS_PER_SOL,
    totalSolCost: totalSolLamports / LAMPORTS_PER_SOL,
  };
}

/**
 * Signs a prepared SPL token transfer locally in memory, submits it once to
 * Solana Devnet (no automatic retries), and waits for 'confirmed' finality.
 *
 * @param {Awaited<ReturnType<typeof prepareSplTokenTransfer>>} prepared
 * @returns {Promise<{ signature: string, explorerUrl: string }>}
 */
export async function submitPreparedSplTransfer(prepared) {
  if (!prepared || !prepared.transaction || !prepared.latestBlockhash) {
    throw new Error('No prepared token transfer is available to submit.');
  }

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
      throw new Error(
        `Token transfer failed on-chain: ${JSON.stringify(confirmation.value.err)}`
      );
    }

    return {
      signature,
      explorerUrl: getDevnetExplorerUrl(signature),
    };
  } catch (err) {
    // Attach the signature and Explorer URL so callers can inspect status
    // rather than retrying an already-broadcast transaction.
    const wrapped =
      err instanceof Error ? err : new Error('Token transfer confirmation failed.');
    wrapped.signature = signature;
    wrapped.explorerUrl = getDevnetExplorerUrl(signature);
    throw wrapped;
  }
}
