import './polyfills.js';
import {
  createWalletMnemonic,
  validateMnemonicPhrase,
  restoreWalletFromMnemonic,
  lockWallet,
  clearWalletMnemonic,
  initializeWalletFromMnemonic,
  createNextAccount,
  getWalletAccounts,
  getActiveAccount,
  setActiveAccount,
  hasWalletMnemonic,
} from './wallet.js';
import { validatePassword, encryptMnemonic, decryptMnemonic } from './security.js';
import { saveEncryptedWallet, getEncryptedWallet, deleteEncryptedWallet } from './storage.js';
import { getSolBalance, getSplTokenBalances, VERIFIED_TOKEN_MINTS } from './solana.js';
import { prepareSolTransfer, submitPreparedTransfer } from './transactions.js';
import { prepareSplTokenTransfer, submitPreparedSplTransfer } from './token-transfers.js';

/**
 * Solana Wallet — Frontend UI Interactions
 *
 * Manages navigation, wallet creation modal, account switching, and live
 * Solana Devnet SOL/SPL balance rendering. No dummy data is used.
 */

// ==========================================================================
// Helper Functions
// ==========================================================================

/**
 * Shortens a Solana public address for readable display (e.g., 7xKp...wX3z).
 * @param {string} address
 * @returns {string}
 */
function shortenAddress(address) {
  if (!address || address.length < 10) return address;
  return `${address.slice(0, 4)}...${address.slice(-4)}`;
}

let toastTimer = null;

/**
 * Displays a temporary status toast in the bottom-right corner.
 * @param {string} message
 */
function showToast(message) {
  const toast = document.getElementById('toast');
  if (!toast) return;

  toast.textContent = message;
  toast.hidden = false;

  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, 2400);
}

/**
 * Copies a wallet address to the clipboard and updates button feedback.
 * @param {string} address
 * @param {HTMLButtonElement} button
 */
async function copyWalletAddress(address, button) {
  try {
    await navigator.clipboard.writeText(address);
    button.textContent = 'Copied';
    button.classList.add('copied');
    showToast(`Copied ${shortenAddress(address)}`);

    setTimeout(() => {
      button.textContent = 'Copy';
      button.classList.remove('copied');
    }, 1600);
  } catch {
    showToast('Clipboard permission unavailable in this browser.');
  }
}

// ==========================================================================
// Rendering Functions (Sample Data)
// ==========================================================================

// Stores live Devnet SOL balance state per public address:
// { status: 'loading' | 'loaded' | 'error', sol?: number, lamports?: number, error?: string }
const solBalancesByAddress = new Map();

// Stores live Devnet SPL token accounts per public address:
// { status: 'loading' | 'loaded' | 'error', tokens?: Array, error?: string }
const tokenBalancesByAddress = new Map();

// Stores real confirmed transfers sent during this browser session (in-memory only).
const sessionTransactions = [];

// Tracks whether an encrypted wallet vault exists in IndexedDB.
let hasStoredEncryptedVault = false;

const DEVNET_USDC_MINT = Object.keys(VERIFIED_TOKEN_MINTS.devnet)[0];

/**
 * Formats a cached balance entry for display on wallet cards.
 * @param {string} address
 * @returns {string}
 */
function formatCardBalance(address) {
  const entry = solBalancesByAddress.get(address);
  if (!entry) return '-- SOL';
  if (entry.status === 'loading') return 'Loading...';
  if (entry.status === 'error') return 'Error';
  return `${entry.sol.toFixed(4)} SOL`;
}

/**
 * Renders derived Solana wallet cards, or an empty state if no wallet exists yet.
 * @param {string} containerId
 */
function renderWalletCards(containerId) {
  const container = document.getElementById(containerId);
  if (!container) return;

  container.innerHTML = '';

  const derived = getWalletAccounts();
  if (!hasWalletMnemonic() || derived.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'card empty-state';

    if (hasStoredEncryptedVault) {
      empty.innerHTML = `
        <span class="empty-state-title">Wallet is locked</span>
        <p class="muted">
          An encrypted wallet is stored in this browser. Enter your password to unlock your accounts.
        </p>
        <div class="block-actions">
          <button class="btn btn-primary btn-sm empty-unlock-btn" type="button">Unlock Wallet</button>
          <button class="btn btn-secondary btn-sm empty-import-btn" type="button">Import Wallet</button>
        </div>
      `;
      empty.querySelector('.empty-unlock-btn')?.addEventListener('click', openUnlockWalletModal);
      empty.querySelector('.empty-import-btn')?.addEventListener('click', openImportWalletModal);
    } else {
      empty.innerHTML = `
        <span class="empty-state-title">No wallets created yet</span>
        <p class="muted">
          Click <strong>Create Wallet</strong> or <strong>Import Wallet</strong> to encrypt and store a 12-word recovery phrase locally.
        </p>
        <div class="block-actions">
          <button class="btn btn-primary btn-sm empty-create-btn" type="button">Create Wallet</button>
          <button class="btn btn-secondary btn-sm empty-import-btn" type="button">Import Wallet</button>
        </div>
      `;
      empty.querySelector('.empty-create-btn')?.addEventListener('click', openCreateWalletModal);
      empty.querySelector('.empty-import-btn')?.addEventListener('click', openImportWalletModal);
    }

    container.appendChild(empty);
    return;
  }

  derived.forEach((acc) => {
    const card = document.createElement('article');
    card.className = `card wallet-card${acc.isActive ? ' active-wallet' : ''}`;

    const actionControl = acc.isActive
      ? '<span class="active-pill">Active</span>'
      : '<button class="btn btn-secondary btn-sm switch-btn" type="button">Switch</button>';

    card.innerHTML = `
      <div class="wallet-card-top">
        <span class="wallet-name">${acc.name}</span>
        <span class="preview-pill">${acc.derivationPath}</span>
      </div>
      <div class="wallet-address-row">
        <span class="wallet-address" title="${acc.publicKey}">${shortenAddress(acc.publicKey)}</span>
        <button class="copy-btn" type="button">Copy</button>
      </div>
      <div class="wallet-card-footer">
        <span class="wallet-balance">${formatCardBalance(acc.publicKey)}</span>
        ${actionControl}
      </div>
    `;

    const copyBtn = card.querySelector('.copy-btn');
    copyBtn.addEventListener('click', () => copyWalletAddress(acc.publicKey, copyBtn));

    const switchBtn = card.querySelector('.switch-btn');
    if (switchBtn) {
      switchBtn.addEventListener('click', () => {
        const switched = setActiveAccount(acc.index);
        refreshWalletsUI();
        showToast(`Switched to ${switched.name}`);
        refreshActiveWalletBalance();
      });
    }

    container.appendChild(card);
  });
}

/**
 * Updates the main dashboard balance cards (loading, loaded, or error state).
 */
function updateBalanceDisplays() {
  const active = getActiveAccount();
  if (!active) return;

  const entry = solBalancesByAddress.get(active.publicKey);
  const errorBanner = document.getElementById('balance-error-banner');
  const portfolioLabel = document.getElementById('portfolio-label');
  const totalValue = document.getElementById('total-portfolio-value');
  const solPrice = document.getElementById('sol-price-text');
  const solValue = document.getElementById('sol-balance-value');
  const solSubtext = document.getElementById('sol-balance-subtext');
  const usdcPrice = document.getElementById('usdc-price-text');
  const usdcValue = document.getElementById('usdc-balance-value');
  const usdcSubtext = document.getElementById('usdc-balance-subtext');
  const refreshBtn = document.getElementById('refresh-balance-btn');

  if (refreshBtn) refreshBtn.hidden = false;
  if (portfolioLabel) portfolioLabel.textContent = 'Active Account SOL Balance (Devnet)';
  if (solPrice) solPrice.textContent = 'Devnet';
  if (usdcPrice) usdcPrice.textContent = 'Devnet';

  // Update USDC card strictly from verified Devnet USDC mint accounts
  const tokenEntry = tokenBalancesByAddress.get(active.publicKey);
  if (!tokenEntry || tokenEntry.status === 'loading') {
    if (usdcValue) usdcValue.textContent = 'Loading...';
    if (usdcSubtext) usdcSubtext.textContent = 'Checking Devnet USDC account...';
  } else if (tokenEntry.status === 'error') {
    if (usdcValue) usdcValue.textContent = 'Unavailable';
    if (usdcSubtext) usdcSubtext.textContent = 'SPL token query failed';
  } else {
    const usdcAccount = tokenEntry.tokens.find((t) => t.mint === DEVNET_USDC_MINT);
    if (usdcAccount) {
      if (usdcValue) usdcValue.textContent = `${usdcAccount.formattedAmount} USDC`;
      if (usdcSubtext) usdcSubtext.textContent = `Verified Devnet Mint (${shortenAddress(DEVNET_USDC_MINT)})`;
    } else {
      if (usdcValue) usdcValue.textContent = '0 USDC';
      if (usdcSubtext) usdcSubtext.textContent = 'No Devnet USDC token account';
    }
  }

  if (!entry || entry.status === 'loading') {
    if (errorBanner) errorBanner.hidden = true;
    if (totalValue) totalValue.textContent = 'Loading...';
    if (solValue) solValue.textContent = 'Loading...';
    if (solSubtext) solSubtext.textContent = 'Fetching from Solana Devnet...';
    return;
  }

  if (entry.status === 'error') {
    if (errorBanner) {
      errorBanner.textContent = `Could not fetch Devnet balance: ${entry.error}`;
      errorBanner.hidden = false;
    }
    if (totalValue) totalValue.textContent = 'Unavailable';
    if (solValue) solValue.textContent = 'Unavailable';
    if (solSubtext) solSubtext.textContent = 'RPC request failed';
    return;
  }

  if (errorBanner) errorBanner.hidden = true;
  const formattedSol = `${entry.sol.toFixed(4)} SOL`;
  if (totalValue) totalValue.textContent = formattedSol;
  if (solValue) solValue.textContent = formattedSol;
  if (solSubtext) solSubtext.textContent = `${entry.lamports.toLocaleString()} lamports`;
}

/**
 * Fetches the live SOL and SPL token balances from Solana Devnet for the active account.
 */
async function refreshActiveWalletBalance() {
  const active = getActiveAccount();
  if (!active) return;

  const targetAddress = active.publicKey;
  solBalancesByAddress.set(targetAddress, { status: 'loading' });
  tokenBalancesByAddress.set(targetAddress, { status: 'loading' });
  refreshWalletsUI();

  const [solResult, tokenResult] = await Promise.allSettled([
    getSolBalance(targetAddress),
    getSplTokenBalances(targetAddress),
  ]);

  if (solResult.status === 'fulfilled') {
    solBalancesByAddress.set(targetAddress, {
      status: 'loaded',
      lamports: solResult.value.lamports,
      sol: solResult.value.sol,
    });
  } else {
    const message =
      solResult.reason instanceof Error ? solResult.reason.message : 'Unknown RPC error';
    solBalancesByAddress.set(targetAddress, { status: 'error', error: message });
  }

  if (tokenResult.status === 'fulfilled') {
    tokenBalancesByAddress.set(targetAddress, {
      status: 'loaded',
      tokens: tokenResult.value,
    });
  } else {
    const message =
      tokenResult.reason instanceof Error ? tokenResult.reason.message : 'Unknown RPC error';
    tokenBalancesByAddress.set(targetAddress, { status: 'error', error: message });
  }

  // Re-render only if the same account is still active
  if (getActiveAccount()?.publicKey === targetAddress) {
    refreshWalletsUI();
  }
}

/**
 * Resets dashboard balance displays when no wallet is unlocked in memory.
 */
function resetLockedOrEmptyBalanceDisplays() {
  const errorBanner = document.getElementById('balance-error-banner');
  const portfolioLabel = document.getElementById('portfolio-label');
  const totalValue = document.getElementById('total-portfolio-value');
  const solValue = document.getElementById('sol-balance-value');
  const solSubtext = document.getElementById('sol-balance-subtext');
  const usdcValue = document.getElementById('usdc-balance-value');
  const usdcSubtext = document.getElementById('usdc-balance-subtext');
  const refreshBtn = document.getElementById('refresh-balance-btn');

  if (errorBanner) errorBanner.hidden = true;
  if (refreshBtn) refreshBtn.hidden = true;
  if (portfolioLabel) portfolioLabel.textContent = 'Active Account SOL Balance (Devnet)';
  if (totalValue) totalValue.textContent = hasStoredEncryptedVault ? 'Locked' : '-- SOL';
  if (solValue) solValue.textContent = '-- SOL';
  if (solSubtext) {
    solSubtext.textContent = hasStoredEncryptedVault ? 'Wallet locked' : 'No active wallet';
  }
  if (usdcValue) usdcValue.textContent = '-- USDC';
  if (usdcSubtext) {
    usdcSubtext.textContent = hasStoredEncryptedVault ? 'Wallet locked' : 'No active wallet';
  }
}

/**
 * Updates wallet grids, active account summary, header lock controls, and mode badge.
 */
function refreshWalletsUI() {
  renderWalletCards('dashboard-wallets-grid');
  renderWalletCards('all-wallets-grid');
  renderTokensList();
  renderRecentTransactions();

  const modePill = document.getElementById('dashboard-mode-pill');
  const portfolioSubtitle = document.getElementById('portfolio-subtitle');
  const lockBtn = document.getElementById('lock-wallet-btn');
  const unlockHeaderBtn = document.getElementById('unlock-wallet-header-btn');
  const active = getActiveAccount();

  if (active) {
    if (lockBtn) lockBtn.hidden = false;
    if (unlockHeaderBtn) unlockHeaderBtn.hidden = true;
    if (modePill) {
      modePill.textContent = 'Unlocked (In-Memory)';
      modePill.title = 'Encrypted in IndexedDB; decrypted keys stay in memory while unlocked';
    }
    if (portfolioSubtitle) {
      portfolioSubtitle.textContent = `Active: ${active.name} (${shortenAddress(active.publicKey)})`;
    }
    updateBalanceDisplays();
  } else {
    if (lockBtn) lockBtn.hidden = true;
    if (unlockHeaderBtn) unlockHeaderBtn.hidden = !hasStoredEncryptedVault;
    if (modePill) {
      modePill.textContent = hasStoredEncryptedVault ? 'Wallet Locked' : 'No Wallet';
      modePill.title = '';
    }
    if (portfolioSubtitle) {
      portfolioSubtitle.textContent = hasStoredEncryptedVault
        ? 'Enter your local password to unlock your wallet'
        : 'Create or import a wallet to get started';
    }
    resetLockedOrEmptyBalanceDisplays();
  }

  const sendTokenModal = document.getElementById('send-token-modal');
  const sendTokenForm = document.getElementById('send-token-form');
  if (sendTokenModal && !sendTokenModal.hidden && sendTokenForm && !sendTokenForm.hidden) {
    populateSendTokenSelector();
  }
}

/**
 * Returns the UI-safe display symbol for an SPL token, never assuming an
 * unverified mint is USDC or another known asset.
 * @param {{ isVerified?: boolean, symbol?: string }} token
 * @returns {string}
 */
function getTokenDisplaySymbol(token) {
  return token && token.isVerified && token.symbol ? token.symbol : 'Unverified SPL';
}

/**
 * Renders confirmed transactions sent during the current session (no fake history).
 */
function renderRecentTransactions() {
  const list = document.getElementById('recent-tx-list');
  if (!list) return;

  const active = getActiveAccount();
  if (!active) {
    list.innerHTML = '<p class="muted">Create a wallet to view Devnet account activity.</p>';
    return;
  }

  const accountTxs = sessionTransactions.filter((tx) => tx.fromAddress === active.publicKey);
  if (accountTxs.length === 0) {
    list.innerHTML = `<p class="muted">No recent transactions recorded for ${active.name} on Devnet.</p>`;
    return;
  }

  list.innerHTML = accountTxs
    .map((tx) => {
      if (tx.type === 'spl') {
        return `
          <div class="tx-row">
            <div class="tx-main">
              <span class="tx-title">Sent ${tx.tokenSymbol}</span>
              <span class="muted">To ${shortenAddress(tx.toAddress)} · Mint ${shortenAddress(tx.mint)} · <a class="text-link" href="${tx.explorerUrl}" target="_blank" rel="noopener noreferrer">Explorer</a></span>
            </div>
            <div class="tx-right">
              <span class="tx-amount">-${tx.amountDisplay} ${tx.tokenSymbol}</span>
            </div>
          </div>
        `;
      }

      return `
        <div class="tx-row">
          <div class="tx-main">
            <span class="tx-title">Sent SOL</span>
            <span class="muted">To ${shortenAddress(tx.toAddress)} · <a class="text-link" href="${tx.explorerUrl}" target="_blank" rel="noopener noreferrer">Explorer</a></span>
          </div>
          <div class="tx-right">
            <span class="tx-amount">-${tx.amountSol} SOL</span>
          </div>
        </div>
      `;
    })
    .join('');
}

/**
 * Renders token holdings on the Tokens view (empty state or live Devnet SPL accounts).
 */
function renderTokensList() {
  const container = document.getElementById('tokens-list');
  const tokensPill = document.getElementById('tokens-mode-pill');
  if (!container) return;

  if (tokensPill) tokensPill.textContent = 'Devnet';

  const active = getActiveAccount();
  if (!active) {
    container.innerHTML =
      '<p class="muted">No active wallet. Create a wallet to fetch SOL and SPL token balances from Solana Devnet.</p>';
    return;
  }

  const solEntry = solBalancesByAddress.get(active.publicKey);
  const tokenEntry = tokenBalancesByAddress.get(active.publicKey);

  if (!tokenEntry || tokenEntry.status === 'loading') {
    container.innerHTML = '<p class="muted">Loading SPL token accounts from Solana Devnet...</p>';
    return;
  }

  if (tokenEntry.status === 'error') {
    container.innerHTML = `<p class="muted">Could not fetch SPL tokens: ${tokenEntry.error}</p>`;
    return;
  }

  const rows = [];

  // Show native SOL first if loaded
  if (solEntry && solEntry.status === 'loaded') {
    rows.push(`
      <div class="token-row">
        <div class="tx-main">
          <span class="tx-title">Solana (SOL)</span>
          <span class="muted">Native Asset · 9 decimals</span>
        </div>
        <div class="tx-right">
          <div class="tx-amount">${solEntry.sol.toFixed(4)} SOL</div>
          <div class="muted">${solEntry.lamports.toLocaleString()} lamports</div>
        </div>
      </div>
    `);
  }

  if (tokenEntry.tokens.length === 0) {
    rows.push(`
      <div class="token-row">
        <div class="tx-main">
          <span class="tx-title">No SPL token accounts found</span>
          <span class="muted">This wallet does not hold any SPL tokens on Devnet yet.</span>
        </div>
      </div>
    `);
  } else {
    tokenEntry.tokens.forEach((token) => {
      const title = token.isVerified
        ? `${token.name} (${token.symbol})`
        : `Unverified SPL Token`;
      const subtitle = token.isVerified
        ? `Verified Mint · ${shortenAddress(token.mint)} · ${token.decimals} decimals`
        : `Mint: ${shortenAddress(token.mint)} · ${token.decimals} decimals`;
      const amountLabel = token.isVerified
        ? `${token.formattedAmount} ${token.symbol}`
        : `${token.formattedAmount} tokens`;

      rows.push(`
        <div class="token-row">
          <div class="tx-main">
            <span class="tx-title">${title}</span>
            <span class="muted" title="${token.mint}">${subtitle}</span>
          </div>
          <div class="tx-right">
            <div class="tx-amount">${amountLabel}</div>
            <div class="muted">${token.isVerified ? 'Verified' : 'Unverified Mint'}</div>
          </div>
        </div>
      `);
    });
  }

  container.innerHTML = rows.join('');
}

// ==========================================================================
// Navigation & Modal Interactions
// ==========================================================================

/**
 * Switches the visible dashboard section and updates active sidebar state.
 * @param {string} sectionName
 */
function switchSection(sectionName) {
  const navItems = document.querySelectorAll('.nav-item');
  const views = document.querySelectorAll('.view-section');

  navItems.forEach((item) => {
    item.classList.toggle('active', item.dataset.section === sectionName);
  });

  views.forEach((view) => {
    view.classList.toggle('active', view.id === `view-${sectionName}`);
  });

  closeMobileSidebar();
}

function openMobileSidebar() {
  document.getElementById('sidebar')?.classList.add('open');
  document.getElementById('sidebar-backdrop')?.classList.add('open');
  document.getElementById('menu-toggle')?.setAttribute('aria-expanded', 'true');
}

function closeMobileSidebar() {
  document.getElementById('sidebar')?.classList.remove('open');
  document.getElementById('sidebar-backdrop')?.classList.remove('open');
  document.getElementById('menu-toggle')?.setAttribute('aria-expanded', 'false');
}

// ==========================================================================
// Import Wallet Flow (BIP-39 Validation -> Overwrite Check -> Password Encrypt)
// ==========================================================================

let pendingImportMnemonic = null;

/**
 * Switches between Step 1 (phrase) and Step 2 (password) in Import Wallet modal.
 * @param {'phrase' | 'password'} step
 */
function setImportModalStep(step) {
  const phraseForm = document.getElementById('import-wallet-form');
  const passwordForm = document.getElementById('import-password-form');
  if (phraseForm) phraseForm.hidden = step !== 'phrase';
  if (passwordForm) passwordForm.hidden = step !== 'password';
}

/**
 * Opens the Import Wallet modal and checks whether a stored vault already exists.
 */
async function openImportWalletModal() {
  const modal = document.getElementById('import-wallet-modal');
  const input = document.getElementById('import-mnemonic-input');
  const errorEl = document.getElementById('import-error-text');
  const overwriteBox = document.getElementById('import-overwrite-warning');
  const overwriteCheckbox = document.getElementById('import-overwrite-checkbox');
  const pwInput = document.getElementById('import-password-input');
  const confirmPwInput = document.getElementById('import-confirm-password-input');
  const pwError = document.getElementById('import-password-error');
  if (!modal) return;

  pendingImportMnemonic = null;
  if (input) input.value = '';
  if (pwInput) pwInput.value = '';
  if (confirmPwInput) confirmPwInput.value = '';
  if (overwriteCheckbox) overwriteCheckbox.checked = false;
  if (errorEl) {
    errorEl.textContent = '';
    errorEl.hidden = true;
  }
  if (pwError) {
    pwError.textContent = '';
    pwError.hidden = true;
  }

  try {
    const existing = await getEncryptedWallet();
    hasStoredEncryptedVault = Boolean(existing);
  } catch {
    // Keep current known state if IndexedDB check fails.
  }

  if (overwriteBox) overwriteBox.hidden = !hasStoredEncryptedVault;
  setImportModalStep('phrase');
  modal.hidden = false;
  input?.focus();
}

/**
 * Closes the Import Wallet modal and clears all sensitive inputs from the DOM/memory.
 */
function closeImportWalletModal() {
  const modal = document.getElementById('import-wallet-modal');
  const input = document.getElementById('import-mnemonic-input');
  const errorEl = document.getElementById('import-error-text');
  const overwriteCheckbox = document.getElementById('import-overwrite-checkbox');
  const pwInput = document.getElementById('import-password-input');
  const confirmPwInput = document.getElementById('import-confirm-password-input');
  const pwError = document.getElementById('import-password-error');

  pendingImportMnemonic = null;
  if (input) input.value = '';
  if (pwInput) pwInput.value = '';
  if (confirmPwInput) confirmPwInput.value = '';
  if (overwriteCheckbox) overwriteCheckbox.checked = false;
  if (errorEl) {
    errorEl.textContent = '';
    errorEl.hidden = true;
  }
  if (pwError) {
    pwError.textContent = '';
    pwError.hidden = true;
  }
  setImportModalStep('phrase');
  if (modal) modal.hidden = true;
}

/**
 * Step 1 of Import: validates the 12-word phrase (and overwrite confirmation if
 * a wallet already exists), then advances to password creation.
 * @param {SubmitEvent} event
 */
function handleImportWalletSubmit(event) {
  event.preventDefault();
  const input = document.getElementById('import-mnemonic-input');
  const errorEl = document.getElementById('import-error-text');
  const overwriteCheckbox = document.getElementById('import-overwrite-checkbox');
  const pwInput = document.getElementById('import-password-input');
  if (!input) return;

  if (errorEl) {
    errorEl.textContent = '';
    errorEl.hidden = true;
  }

  try {
    const normalized = validateMnemonicPhrase(input.value);
    if (hasStoredEncryptedVault && !overwriteCheckbox?.checked) {
      throw new Error('Please confirm that you want to overwrite the existing stored wallet.');
    }

    pendingImportMnemonic = normalized;
    input.value = '';
    setImportModalStep('password');
    pwInput?.focus();
  } catch (err) {
    if (errorEl) {
      errorEl.textContent = err instanceof Error ? err.message : 'Invalid recovery phrase.';
      errorEl.hidden = false;
    }
  }
}

/**
 * Step 2 of Import: validates password, encrypts the imported mnemonic with
 * PBKDF2 + AES-256-GCM, stores it in IndexedDB, and unlocks the dashboard.
 * @param {SubmitEvent} event
 */
async function handleImportPasswordSubmit(event) {
  event.preventDefault();
  const pwInput = document.getElementById('import-password-input');
  const confirmPwInput = document.getElementById('import-confirm-password-input');
  const pwError = document.getElementById('import-password-error');
  const submitBtn = document.getElementById('import-password-submit-btn');
  if (!pwInput || !confirmPwInput || !submitBtn) return;

  if (pwError) {
    pwError.textContent = '';
    pwError.hidden = true;
  }

  if (!pendingImportMnemonic) {
    setImportModalStep('phrase');
    return;
  }

  submitBtn.disabled = true;
  submitBtn.textContent = 'Encrypting...';

  try {
    validatePassword(pwInput.value, confirmPwInput.value);
    const mnemonicToStore = pendingImportMnemonic;
    const encrypted = await encryptMnemonic(mnemonicToStore, pwInput.value);
    await saveEncryptedWallet({ ...encrypted, accountCount: 1, network: 'devnet' });

    pwInput.value = '';
    confirmPwInput.value = '';
    hasStoredEncryptedVault = true;
    solBalancesByAddress.clear();
    tokenBalancesByAddress.clear();

    const accounts = restoreWalletFromMnemonic(mnemonicToStore, 1);
    const firstAccount = accounts[0];
    closeImportWalletModal();
    refreshWalletsUI();
    showToast(`Imported & encrypted ${firstAccount.name} (${shortenAddress(firstAccount.publicKey)})`);
    refreshActiveWalletBalance();
  } catch (err) {
    if (pwError) {
      pwError.textContent = err instanceof Error ? err.message : 'Failed to encrypt imported wallet.';
      pwError.hidden = false;
    }
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Encrypt & Import Wallet';
  }
}

// ==========================================================================
// Create Wallet Flow (Step 1: Password -> Encrypt/Store -> Step 2: Backup)
// ==========================================================================

let pendingCreatedMnemonic = null;

/**
 * Switches between Step 1 (password) and Step 2 (mnemonic backup) in Create Wallet modal.
 * @param {'password' | 'mnemonic'} step
 */
function setCreateModalStep(step) {
  const passwordForm = document.getElementById('create-password-form');
  const mnemonicStep = document.getElementById('create-step-mnemonic');
  if (passwordForm) passwordForm.hidden = step !== 'password';
  if (mnemonicStep) mnemonicStep.hidden = step !== 'mnemonic';
}

/**
 * Renders the 12-word recovery phrase into a numbered grid inside the modal.
 * @param {string} mnemonic
 */
function renderMnemonicWords(mnemonic) {
  const grid = document.getElementById('mnemonic-grid');
  if (!grid) return;

  const words = mnemonic.trim().split(/\s+/);
  grid.innerHTML = words
    .map(
      (word, index) => `
        <div class="mnemonic-word">
          <span class="mnemonic-index">${index + 1}.</span>
          <span>${word}</span>
        </div>
      `
    )
    .join('');
}

/**
 * Opens the Create Wallet modal on Step 1 (Password Creation).
 */
async function openCreateWalletModal() {
  const modal = document.getElementById('create-wallet-modal');
  const pwInput = document.getElementById('create-password-input');
  const confirmPwInput = document.getElementById('create-confirm-password-input');
  const pwError = document.getElementById('create-password-error');
  const overwriteBox = document.getElementById('create-overwrite-warning');
  const overwriteCheckbox = document.getElementById('create-overwrite-checkbox');
  const grid = document.getElementById('mnemonic-grid');
  const savedCheckbox = document.getElementById('mnemonic-saved-checkbox');
  const confirmBtn = document.getElementById('create-modal-confirm-btn');
  if (!modal) return;

  pendingCreatedMnemonic = null;
  if (pwInput) pwInput.value = '';
  if (confirmPwInput) confirmPwInput.value = '';
  if (overwriteCheckbox) overwriteCheckbox.checked = false;
  if (pwError) {
    pwError.textContent = '';
    pwError.hidden = true;
  }
  if (grid) grid.innerHTML = '';
  if (savedCheckbox) savedCheckbox.checked = false;
  if (confirmBtn) confirmBtn.disabled = true;

  try {
    const existing = await getEncryptedWallet();
    hasStoredEncryptedVault = Boolean(existing);
  } catch {
    // Keep existing state if IndexedDB check fails.
  }

  if (overwriteBox) overwriteBox.hidden = !hasStoredEncryptedVault;
  setCreateModalStep('password');
  modal.hidden = false;
  pwInput?.focus();
}

/**
 * Step 1 of Create: validates password, generates a 12-word BIP-39 mnemonic,
 * encrypts it with PBKDF2 + AES-256-GCM, stores it in IndexedDB, and displays
 * the phrase for backup confirmation.
 * @param {SubmitEvent} event
 */
async function handleCreatePasswordSubmit(event) {
  event.preventDefault();
  const pwInput = document.getElementById('create-password-input');
  const confirmPwInput = document.getElementById('create-confirm-password-input');
  const pwError = document.getElementById('create-password-error');
  const overwriteCheckbox = document.getElementById('create-overwrite-checkbox');
  const submitBtn = document.getElementById('create-password-submit-btn');
  const savedCheckbox = document.getElementById('mnemonic-saved-checkbox');
  const confirmBtn = document.getElementById('create-modal-confirm-btn');
  if (!pwInput || !confirmPwInput || !submitBtn) return;

  if (pwError) {
    pwError.textContent = '';
    pwError.hidden = true;
  }

  submitBtn.disabled = true;
  submitBtn.textContent = 'Encrypting...';

  try {
    if (hasStoredEncryptedVault && !overwriteCheckbox?.checked) {
      throw new Error('Please confirm that you want to overwrite the existing stored wallet.');
    }

    validatePassword(pwInput.value, confirmPwInput.value);

    const mnemonic = createWalletMnemonic();
    const encrypted = await encryptMnemonic(mnemonic, pwInput.value);
    await saveEncryptedWallet({ ...encrypted, accountCount: 1, network: 'devnet' });

    pwInput.value = '';
    confirmPwInput.value = '';
    pendingCreatedMnemonic = mnemonic;
    hasStoredEncryptedVault = true;

    renderMnemonicWords(mnemonic);
    if (savedCheckbox) savedCheckbox.checked = false;
    if (confirmBtn) confirmBtn.disabled = true;
    setCreateModalStep('mnemonic');
  } catch (err) {
    clearWalletMnemonic();
    pendingCreatedMnemonic = null;
    if (pwError) {
      pwError.textContent = err instanceof Error ? err.message : 'Unable to create encrypted wallet.';
      pwError.hidden = false;
    }
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Create & Encrypt Wallet';
  }
}

/**
 * Closes the Create Wallet modal and removes any displayed phrase/passwords from the DOM.
 * If cancelled before backup confirmation, removes the unconfirmed wallet cleanly.
 * @param {boolean} shouldDiscardUnconfirmed
 */
async function closeCreateWalletModal(shouldDiscardUnconfirmed) {
  const modal = document.getElementById('create-wallet-modal');
  const grid = document.getElementById('mnemonic-grid');
  const savedCheckbox = document.getElementById('mnemonic-saved-checkbox');
  const confirmBtn = document.getElementById('create-modal-confirm-btn');
  const pwInput = document.getElementById('create-password-input');
  const confirmPwInput = document.getElementById('create-confirm-password-input');
  const pwError = document.getElementById('create-password-error');

  if (grid) grid.innerHTML = '';
  if (pwInput) pwInput.value = '';
  if (confirmPwInput) confirmPwInput.value = '';
  if (pwError) {
    pwError.textContent = '';
    pwError.hidden = true;
  }
  if (savedCheckbox) savedCheckbox.checked = false;
  if (confirmBtn) confirmBtn.disabled = true;
  if (modal) modal.hidden = true;
  setCreateModalStep('password');

  if (shouldDiscardUnconfirmed) {
    const hadPendingUnconfirmed = Boolean(pendingCreatedMnemonic);
    pendingCreatedMnemonic = null;
    if (hadPendingUnconfirmed) {
      lockWallet();
      try {
        await deleteEncryptedWallet();
        hasStoredEncryptedVault = false;
      } catch {
        // Ignore storage cleanup error on cancel.
      }
      refreshWalletsUI();
    }
  }
}

/**
 * Confirms the user backed up their recovery phrase, derives Account #0 in memory,
 * and opens the wallet dashboard.
 */
function confirmWalletCreated() {
  solBalancesByAddress.clear();
  tokenBalancesByAddress.clear();
  const firstAccount = initializeWalletFromMnemonic();
  pendingCreatedMnemonic = null;
  closeCreateWalletModal(false);
  refreshWalletsUI();
  showToast(`Created ${firstAccount.name} (${shortenAddress(firstAccount.publicKey)})`);
  refreshActiveWalletBalance();
}

// ==========================================================================
// Unlock & Lock Wallet Flows
// ==========================================================================

/**
 * Opens the Unlock Wallet modal so the user can decrypt their stored vault.
 */
function openUnlockWalletModal() {
  const modal = document.getElementById('unlock-wallet-modal');
  const pwInput = document.getElementById('unlock-password-input');
  const errorEl = document.getElementById('unlock-error-text');
  if (!modal) return;

  if (pwInput) pwInput.value = '';
  if (errorEl) {
    errorEl.textContent = '';
    errorEl.hidden = true;
  }
  modal.hidden = false;
  pwInput?.focus();
}

/**
 * Closes the Unlock Wallet modal and clears the password input.
 */
function closeUnlockWalletModal() {
  const modal = document.getElementById('unlock-wallet-modal');
  const pwInput = document.getElementById('unlock-password-input');
  const errorEl = document.getElementById('unlock-error-text');

  if (pwInput) pwInput.value = '';
  if (errorEl) {
    errorEl.textContent = '';
    errorEl.hidden = true;
  }
  if (modal) modal.hidden = true;
}

/**
 * Decrypts the stored wallet using the entered password and derives saved accounts.
 * @param {SubmitEvent} event
 */
async function handleUnlockWalletSubmit(event) {
  event.preventDefault();
  const pwInput = document.getElementById('unlock-password-input');
  const errorEl = document.getElementById('unlock-error-text');
  const submitBtn = document.getElementById('unlock-submit-btn');
  if (!pwInput || !submitBtn) return;

  if (errorEl) {
    errorEl.textContent = '';
    errorEl.hidden = true;
  }

  submitBtn.disabled = true;
  submitBtn.textContent = 'Unlocking...';

  try {
    const stored = await getEncryptedWallet();
    if (!stored) {
      hasStoredEncryptedVault = false;
      closeUnlockWalletModal();
      refreshWalletsUI();
      showToast('No stored wallet found. Create or import a wallet.');
      return;
    }

    const mnemonic = await decryptMnemonic(stored, pwInput.value);
    pwInput.value = '';

    const accountCount = stored.metadata?.accountCount || 1;
    solBalancesByAddress.clear();
    tokenBalancesByAddress.clear();
    restoreWalletFromMnemonic(mnemonic, accountCount);

    closeUnlockWalletModal();
    refreshWalletsUI();
    showToast('Wallet unlocked');
    refreshActiveWalletBalance();
  } catch (err) {
    if (errorEl) {
      errorEl.textContent =
        err instanceof Error ? err.message : 'Incorrect password or corrupted wallet data.';
      errorEl.hidden = false;
    }
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Unlock Wallet';
  }
}

/**
 * Locks the wallet by clearing sensitive in-memory secrets and showing the unlock prompt.
 */
function handleLockWallet() {
  lockWallet();
  solBalancesByAddress.clear();
  tokenBalancesByAddress.clear();
  refreshWalletsUI();
  showToast('Wallet locked');
  if (hasStoredEncryptedVault) {
    openUnlockWalletModal();
  }
}

/**
 * Handles Add Account click, persists the updated account count in IndexedDB
 * metadata, and fetches Devnet balance for the new account.
 */
async function handleAddAccount() {
  if (!hasWalletMnemonic()) {
    showToast('Create, import, or unlock a wallet first.');
    return;
  }

  const newAccount = createNextAccount();
  refreshWalletsUI();
  showToast(`Added ${newAccount.name} (${shortenAddress(newAccount.publicKey)})`);

  try {
    const stored = await getEncryptedWallet();
    if (stored) {
      await saveEncryptedWallet({
        ...stored,
        accountCount: getWalletAccounts().length,
      });
    }
  } catch {
    // Non-fatal if metadata update fails.
  }

  refreshActiveWalletBalance();
}

// ==========================================================================
// Send SOL Flow (Form -> Explicit Confirmation -> Devnet Submission)
// ==========================================================================

let preparedTransfer = null;
let isSendingTransfer = false;

/**
 * Shows one step inside the Send SOL modal and hides the others.
 * @param {'form' | 'confirm' | 'success'} step
 */
function setSendModalStep(step) {
  const formStep = document.getElementById('send-sol-form');
  const confirmStep = document.getElementById('send-step-confirm');
  const successStep = document.getElementById('send-step-success');

  if (formStep) formStep.hidden = step !== 'form';
  if (confirmStep) confirmStep.hidden = step !== 'confirm';
  if (successStep) successStep.hidden = step !== 'success';
}

/**
 * Opens the Send SOL modal for the active wallet account.
 */
function openSendSolModal() {
  const active = getActiveAccount();
  if (!active) {
    showToast('Create or import a wallet first.');
    return;
  }

  const modal = document.getElementById('send-sol-modal');
  const fromEl = document.getElementById('send-from-account');
  const recipientInput = document.getElementById('send-recipient-input');
  const amountInput = document.getElementById('send-amount-input');
  const formError = document.getElementById('send-form-error');
  const confirmError = document.getElementById('send-confirm-error');
  const loadingText = document.getElementById('send-loading-text');
  const confirmBtn = document.getElementById('send-confirm-btn');
  const backBtn = document.getElementById('send-back-btn');

  preparedTransfer = null;
  isSendingTransfer = false;

  if (fromEl) fromEl.textContent = `${active.name} (${shortenAddress(active.publicKey)})`;
  if (recipientInput) recipientInput.value = '';
  if (amountInput) amountInput.value = '';
  if (formError) {
    formError.textContent = '';
    formError.hidden = true;
  }
  if (confirmError) {
    confirmError.textContent = '';
    confirmError.hidden = true;
  }
  if (loadingText) loadingText.hidden = true;
  if (confirmBtn) {
    confirmBtn.disabled = false;
    confirmBtn.textContent = 'Confirm & Send';
  }
  if (backBtn) backBtn.disabled = false;

  setSendModalStep('form');
  if (modal) modal.hidden = false;
  recipientInput?.focus();
}

/**
 * Closes the Send SOL modal unless a submission is actively in progress.
 */
function closeSendSolModal() {
  if (isSendingTransfer) return;

  const modal = document.getElementById('send-sol-modal');
  const recipientInput = document.getElementById('send-recipient-input');
  const amountInput = document.getElementById('send-amount-input');
  const formError = document.getElementById('send-form-error');
  const confirmError = document.getElementById('send-confirm-error');

  preparedTransfer = null;
  if (recipientInput) recipientInput.value = '';
  if (amountInput) amountInput.value = '';
  if (formError) {
    formError.textContent = '';
    formError.hidden = true;
  }
  if (confirmError) {
    confirmError.textContent = '';
    confirmError.hidden = true;
  }
  if (modal) modal.hidden = true;
}

/**
 * Validates the transfer form, checks balance + fee, and opens confirmation review.
 * @param {SubmitEvent} event
 */
async function handleSendReviewSubmit(event) {
  event.preventDefault();

  const recipientInput = document.getElementById('send-recipient-input');
  const amountInput = document.getElementById('send-amount-input');
  const formError = document.getElementById('send-form-error');
  const reviewBtn = document.getElementById('send-review-btn');
  if (!recipientInput || !amountInput || !reviewBtn) return;

  if (formError) {
    formError.textContent = '';
    formError.hidden = true;
  }

  reviewBtn.disabled = true;
  reviewBtn.textContent = 'Checking...';

  try {
    preparedTransfer = await prepareSolTransfer({
      recipientAddress: recipientInput.value,
      amountInput: amountInput.value,
    });

    const confirmFrom = document.getElementById('confirm-from');
    const confirmRecipient = document.getElementById('confirm-recipient');
    const confirmAmount = document.getElementById('confirm-amount');
    const confirmFee = document.getElementById('confirm-fee');
    const confirmTotal = document.getElementById('confirm-total');
    const confirmError = document.getElementById('send-confirm-error');
    const confirmBtn = document.getElementById('send-confirm-btn');

    if (confirmFrom) {
      confirmFrom.textContent = `${preparedTransfer.fromName} (${shortenAddress(preparedTransfer.fromAddress)})`;
    }
    if (confirmRecipient) confirmRecipient.textContent = preparedTransfer.toAddress;
    if (confirmAmount) confirmAmount.textContent = `${preparedTransfer.amountSol} SOL`;
    if (confirmFee) confirmFee.textContent = `${preparedTransfer.feeSol.toFixed(6)} SOL`;
    if (confirmTotal) confirmTotal.textContent = `${preparedTransfer.totalSol.toFixed(6)} SOL`;
    if (confirmError) {
      confirmError.textContent = '';
      confirmError.hidden = true;
    }
    if (confirmBtn) confirmBtn.disabled = false;

    setSendModalStep('confirm');
  } catch (err) {
    if (formError) {
      formError.textContent = err instanceof Error ? err.message : 'Unable to prepare transfer.';
      formError.hidden = false;
    }
  } finally {
    reviewBtn.disabled = false;
    reviewBtn.textContent = 'Review Transfer';
  }
}

/**
 * Signs and submits the reviewed transaction after explicit user confirmation.
 */
async function handleConfirmSend() {
  if (!preparedTransfer || isSendingTransfer) return;

  const confirmBtn = document.getElementById('send-confirm-btn');
  const backBtn = document.getElementById('send-back-btn');
  const loadingText = document.getElementById('send-loading-text');
  const confirmError = document.getElementById('send-confirm-error');

  isSendingTransfer = true;
  if (confirmBtn) {
    confirmBtn.disabled = true;
    confirmBtn.textContent = 'Sending...';
  }
  if (backBtn) backBtn.disabled = true;
  if (loadingText) loadingText.hidden = false;
  if (confirmError) {
    confirmError.textContent = '';
    confirmError.hidden = true;
  }

  try {
    const result = await submitPreparedTransfer(preparedTransfer);

    sessionTransactions.unshift({
      type: 'sol',
      fromAddress: preparedTransfer.fromAddress,
      toAddress: preparedTransfer.toAddress,
      amountSol: preparedTransfer.amountSol,
      signature: result.signature,
      explorerUrl: result.explorerUrl,
    });

    const sigEl = document.getElementById('send-tx-signature');
    const explorerLink = document.getElementById('send-explorer-link');
    if (sigEl) sigEl.textContent = result.signature;
    if (explorerLink) explorerLink.href = result.explorerUrl;

    preparedTransfer = null;
    setSendModalStep('success');
    showToast('SOL transfer confirmed on Devnet');
    refreshActiveWalletBalance();
  } catch (err) {
    if (confirmError) {
      const message = err instanceof Error ? err.message : 'Transaction failed.';
      confirmError.innerHTML = '';
      confirmError.appendChild(document.createTextNode(message));

      if (err && err.signature && err.explorerUrl) {
        const note = document.createElement('div');
        note.style.marginTop = '0.45rem';
        note.appendChild(
          document.createTextNode(
            'Status uncertain — do not retry automatically. Check Solana Explorer: '
          )
        );
        const link = document.createElement('a');
        link.href = err.explorerUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.className = 'text-link';
        link.textContent = shortenAddress(err.signature);
        note.appendChild(link);
        confirmError.appendChild(note);
      }

      confirmError.hidden = false;
    }

    // Keep Confirm disabled if a signature was already broadcast so user doesn't double-send.
    if (confirmBtn) {
      confirmBtn.disabled = Boolean(err && err.signature);
      confirmBtn.textContent = 'Confirm & Send';
    }
    if (backBtn) backBtn.disabled = false;
  } finally {
    isSendingTransfer = false;
    if (loadingText) loadingText.hidden = true;
  }
}

// ==========================================================================
// Send SPL Token Flow (Form -> Explicit Confirmation -> Devnet Submission)
// ==========================================================================

let preparedTokenTransfer = null;
let isSendingTokenTransfer = false;

/**
 * Shows one step inside the Send SPL Token modal and hides the others.
 * @param {'form' | 'confirm' | 'success'} step
 */
function setSendTokenModalStep(step) {
  const formStep = document.getElementById('send-token-form');
  const confirmStep = document.getElementById('send-token-step-confirm');
  const successStep = document.getElementById('send-token-step-success');

  if (formStep) formStep.hidden = step !== 'form';
  if (confirmStep) confirmStep.hidden = step !== 'confirm';
  if (successStep) successStep.hidden = step !== 'success';
}

/**
 * Returns the currently loaded SPL tokens array for the active account, if available.
 * @returns {Array}
 */
function getActiveLoadedTokens() {
  const active = getActiveAccount();
  if (!active) return [];
  const tokenEntry = tokenBalancesByAddress.get(active.publicKey);
  if (!tokenEntry || tokenEntry.status !== 'loaded' || !Array.isArray(tokenEntry.tokens)) {
    return [];
  }
  return tokenEntry.tokens;
}

/**
 * Updates the helper summary beneath the SPL token selector.
 * @param {object | null} token
 */
function updateSelectedTokenInfo(token) {
  const infoEl = document.getElementById('send-token-selected-info');
  const amountInput = document.getElementById('send-token-amount-input');
  if (!infoEl) return;

  if (!token) {
    infoEl.textContent = '';
    return;
  }

  const symbolLabel = getTokenDisplaySymbol(token);
  infoEl.textContent = `${symbolLabel} · Mint: ${shortenAddress(token.mint)} · ${token.decimals} decimals · Available: ${token.formattedAmount}`;

  if (amountInput) {
    amountInput.placeholder =
      token.decimals === 0 ? '1' : `0.${'0'.repeat(Math.min(token.decimals, 4))}`;
  }
}

/**
 * Populates the Send Token selector from live tokenBalancesByAddress state and
 * disables review if balances are loading, errored, or empty.
 */
function populateSendTokenSelector() {
  const active = getActiveAccount();
  const select = document.getElementById('send-token-select');
  const availabilityMsg = document.getElementById('send-token-availability-msg');
  const reviewBtn = document.getElementById('send-token-review-btn');
  if (!select || !reviewBtn) return;

  const previousSelection = select.value;
  select.innerHTML = '';

  const tokenEntry = active ? tokenBalancesByAddress.get(active.publicKey) : null;

  if (!tokenEntry || tokenEntry.status === 'loading') {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = 'Loading SPL token balances...';
    select.appendChild(opt);
    select.disabled = true;
    reviewBtn.disabled = true;
    updateSelectedTokenInfo(null);

    if (availabilityMsg) {
      availabilityMsg.textContent =
        'Loading SPL token balances from Solana Devnet. Please wait before reviewing a transfer.';
      availabilityMsg.hidden = false;
    }
    return;
  }

  if (tokenEntry.status === 'error') {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = 'SPL token balances unavailable';
    select.appendChild(opt);
    select.disabled = true;
    reviewBtn.disabled = true;
    updateSelectedTokenInfo(null);

    if (availabilityMsg) {
      availabilityMsg.textContent = `Could not load SPL token balances: ${tokenEntry.error || 'RPC error'}. Refresh balances and try again.`;
      availabilityMsg.hidden = false;
    }
    return;
  }

  const tokens = Array.isArray(tokenEntry.tokens) ? tokenEntry.tokens : [];
  if (tokens.length === 0) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = 'No SPL tokens found';
    select.appendChild(opt);
    select.disabled = true;
    reviewBtn.disabled = true;
    updateSelectedTokenInfo(null);

    if (availabilityMsg) {
      availabilityMsg.textContent =
        'This wallet has 0 SPL token accounts on Solana Devnet. Receive an SPL token before sending.';
      availabilityMsg.hidden = false;
    }
    return;
  }

  tokens.forEach((token) => {
    const opt = document.createElement('option');
    const symbolLabel = getTokenDisplaySymbol(token);
    opt.value = token.tokenAccountAddress;
    opt.textContent = `${symbolLabel} · ${shortenAddress(token.mint)} · ${token.decimals} dec · Bal: ${token.formattedAmount}`;
    select.appendChild(opt);
  });

  if (previousSelection && tokens.some((t) => t.tokenAccountAddress === previousSelection)) {
    select.value = previousSelection;
  } else {
    select.value = tokens[0].tokenAccountAddress;
  }

  select.disabled = false;
  reviewBtn.disabled = false;
  if (availabilityMsg) {
    availabilityMsg.textContent = '';
    availabilityMsg.hidden = true;
  }

  const selectedToken =
    tokens.find((t) => t.tokenAccountAddress === select.value) || tokens[0];
  updateSelectedTokenInfo(selectedToken);
}

/**
 * Opens the Send SPL Token modal for the active wallet account.
 */
function openSendTokenModal() {
  const active = getActiveAccount();
  if (!active) {
    showToast('Create or import a wallet first.');
    return;
  }

  const modal = document.getElementById('send-token-modal');
  const fromEl = document.getElementById('send-token-from-account');
  const recipientInput = document.getElementById('send-token-recipient-input');
  const amountInput = document.getElementById('send-token-amount-input');
  const formError = document.getElementById('send-token-form-error');
  const confirmError = document.getElementById('send-token-confirm-error');
  const loadingText = document.getElementById('send-token-loading-text');
  const confirmBtn = document.getElementById('send-token-confirm-btn');
  const backBtn = document.getElementById('send-token-back-btn');
  const reviewBtn = document.getElementById('send-token-review-btn');

  preparedTokenTransfer = null;
  isSendingTokenTransfer = false;

  if (fromEl) fromEl.textContent = `${active.name} (${shortenAddress(active.publicKey)})`;
  if (recipientInput) recipientInput.value = '';
  if (amountInput) amountInput.value = '';
  if (formError) {
    formError.textContent = '';
    formError.hidden = true;
  }
  if (confirmError) {
    confirmError.textContent = '';
    confirmError.hidden = true;
  }
  if (loadingText) loadingText.hidden = true;
  if (confirmBtn) {
    confirmBtn.disabled = false;
    confirmBtn.textContent = 'Confirm & Send';
  }
  if (backBtn) backBtn.disabled = false;
  if (reviewBtn) reviewBtn.textContent = 'Review Transfer';

  populateSendTokenSelector();
  setSendTokenModalStep('form');
  if (modal) modal.hidden = false;
  recipientInput?.focus();
}

/**
 * Closes the Send SPL Token modal unless a submission is actively in progress.
 */
function closeSendTokenModal() {
  if (isSendingTokenTransfer) return;

  const modal = document.getElementById('send-token-modal');
  const recipientInput = document.getElementById('send-token-recipient-input');
  const amountInput = document.getElementById('send-token-amount-input');
  const formError = document.getElementById('send-token-form-error');
  const confirmError = document.getElementById('send-token-confirm-error');

  preparedTokenTransfer = null;
  if (recipientInput) recipientInput.value = '';
  if (amountInput) amountInput.value = '';
  if (formError) {
    formError.textContent = '';
    formError.hidden = true;
  }
  if (confirmError) {
    confirmError.textContent = '';
    confirmError.hidden = true;
  }
  if (modal) modal.hidden = true;
}

/**
 * Validates the SPL token transfer form, builds the unsigned transaction, checks
 * SOL fee + ATA rent, and opens the explicit confirmation review step.
 * @param {SubmitEvent} event
 */
async function handleSendTokenReviewSubmit(event) {
  event.preventDefault();

  const select = document.getElementById('send-token-select');
  const recipientInput = document.getElementById('send-token-recipient-input');
  const amountInput = document.getElementById('send-token-amount-input');
  const formError = document.getElementById('send-token-form-error');
  const reviewBtn = document.getElementById('send-token-review-btn');
  if (!select || !recipientInput || !amountInput || !reviewBtn) return;

  if (formError) {
    formError.textContent = '';
    formError.hidden = true;
  }

  const tokens = getActiveLoadedTokens();
  const selectedToken = tokens.find((t) => t.tokenAccountAddress === select.value);
  if (!selectedToken) {
    if (formError) {
      formError.textContent = 'No spendable SPL token is selected.';
      formError.hidden = false;
    }
    return;
  }

  reviewBtn.disabled = true;
  reviewBtn.textContent = 'Checking...';

  try {
    preparedTokenTransfer = await prepareSplTokenTransfer({
      token: selectedToken,
      recipientAddress: recipientInput.value,
      amountInput: amountInput.value,
    });

    const confirmFrom = document.getElementById('token-confirm-from');
    const confirmToken = document.getElementById('token-confirm-token');
    const confirmRecipient = document.getElementById('token-confirm-recipient');
    const confirmAmount = document.getElementById('token-confirm-amount');
    const confirmAta = document.getElementById('token-confirm-ata');
    const confirmFee = document.getElementById('token-confirm-fee');
    const confirmTotalSol = document.getElementById('token-confirm-total-sol');
    const confirmError = document.getElementById('send-token-confirm-error');
    const confirmBtn = document.getElementById('send-token-confirm-btn');

    if (confirmFrom) {
      confirmFrom.textContent = `${preparedTokenTransfer.fromName} (${shortenAddress(preparedTokenTransfer.fromAddress)})`;
    }
    if (confirmToken) {
      confirmToken.textContent = `${preparedTokenTransfer.tokenSymbol} (${preparedTokenTransfer.decimals} decimals) — ${preparedTokenTransfer.mint}`;
    }
    if (confirmRecipient) {
      confirmRecipient.textContent = preparedTokenTransfer.toAddress;
    }
    if (confirmAmount) {
      confirmAmount.textContent = `${preparedTokenTransfer.amountDisplay} ${preparedTokenTransfer.tokenSymbol}`;
    }
    if (confirmAta) {
      confirmAta.textContent = preparedTokenTransfer.needsAtaCreation
        ? `New ATA will be created (${shortenAddress(preparedTokenTransfer.recipientAtaAddress)}) · Rent: ${preparedTokenTransfer.ataRentSol.toFixed(6)} SOL`
        : `Existing ATA (${shortenAddress(preparedTokenTransfer.recipientAtaAddress)}) · No rent needed`;
    }
    if (confirmFee) {
      confirmFee.textContent = `${preparedTokenTransfer.feeSol.toFixed(6)} SOL`;
    }
    if (confirmTotalSol) {
      confirmTotalSol.textContent = `${preparedTokenTransfer.totalSolCost.toFixed(6)} SOL`;
    }
    if (confirmError) {
      confirmError.textContent = '';
      confirmError.hidden = true;
    }
    if (confirmBtn) confirmBtn.disabled = false;

    setSendTokenModalStep('confirm');
  } catch (err) {
    if (formError) {
      formError.textContent =
        err instanceof Error ? err.message : 'Unable to prepare SPL token transfer.';
      formError.hidden = false;
    }
  } finally {
    reviewBtn.textContent = 'Review Transfer';
    reviewBtn.disabled = getActiveLoadedTokens().length === 0;
  }
}

/**
 * Signs and submits the reviewed SPL token transaction after explicit user confirmation.
 */
async function handleConfirmTokenSend() {
  if (!preparedTokenTransfer || isSendingTokenTransfer) return;

  const confirmBtn = document.getElementById('send-token-confirm-btn');
  const backBtn = document.getElementById('send-token-back-btn');
  const loadingText = document.getElementById('send-token-loading-text');
  const confirmError = document.getElementById('send-token-confirm-error');

  isSendingTokenTransfer = true;
  if (confirmBtn) {
    confirmBtn.disabled = true;
    confirmBtn.textContent = 'Sending...';
  }
  if (backBtn) backBtn.disabled = true;
  if (loadingText) loadingText.hidden = false;
  if (confirmError) {
    confirmError.textContent = '';
    confirmError.hidden = true;
  }

  try {
    const result = await submitPreparedSplTransfer(preparedTokenTransfer);

    sessionTransactions.unshift({
      type: 'spl',
      fromAddress: preparedTokenTransfer.fromAddress,
      toAddress: preparedTokenTransfer.toAddress,
      amountDisplay: preparedTokenTransfer.amountDisplay,
      tokenSymbol: preparedTokenTransfer.tokenSymbol,
      mint: preparedTokenTransfer.mint,
      decimals: preparedTokenTransfer.decimals,
      isVerified: preparedTokenTransfer.isVerified,
      signature: result.signature,
      explorerUrl: result.explorerUrl,
    });

    const sigEl = document.getElementById('send-token-tx-signature');
    const explorerLink = document.getElementById('send-token-explorer-link');
    if (sigEl) sigEl.textContent = result.signature;
    if (explorerLink) explorerLink.href = result.explorerUrl;

    const sentSymbol = preparedTokenTransfer.tokenSymbol;
    preparedTokenTransfer = null;
    setSendTokenModalStep('success');
    showToast(`${sentSymbol} transfer confirmed on Devnet`);
    refreshActiveWalletBalance();
  } catch (err) {
    if (confirmError) {
      const message = err instanceof Error ? err.message : 'Token transfer failed.';
      confirmError.innerHTML = '';
      confirmError.appendChild(document.createTextNode(message));

      if (err && err.signature && err.explorerUrl) {
        const note = document.createElement('div');
        note.style.marginTop = '0.45rem';
        note.appendChild(
          document.createTextNode(
            'Status uncertain — do not retry automatically. Check Solana Explorer: '
          )
        );
        const link = document.createElement('a');
        link.href = err.explorerUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.className = 'text-link';
        link.textContent = shortenAddress(err.signature);
        note.appendChild(link);
        confirmError.appendChild(note);
      }

      confirmError.hidden = false;
    }

    // Keep Confirm disabled if a signature was already broadcast so user doesn't double-send.
    if (confirmBtn) {
      confirmBtn.disabled = Boolean(err && err.signature);
      confirmBtn.textContent = 'Confirm & Send';
    }
    if (backBtn) backBtn.disabled = false;
  } finally {
    isSendingTokenTransfer = false;
    if (loadingText) loadingText.hidden = true;
  }
}

/**
 * Attaches all UI event listeners once the DOM is ready.
 */
function bindEvents() {
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchSection(btn.dataset.section));
  });

  document.querySelectorAll('[data-jump]').forEach((btn) => {
    btn.addEventListener('click', () => switchSection(btn.dataset.jump));
  });

  document.getElementById('menu-toggle')?.addEventListener('click', openMobileSidebar);
  document.getElementById('sidebar-backdrop')?.addEventListener('click', closeMobileSidebar);

  // Create Wallet flow (Step 1: Password -> Step 2: Recovery Phrase Backup)
  document.getElementById('create-wallet-btn')?.addEventListener('click', openCreateWalletModal);
  document.getElementById('create-modal-close-btn')?.addEventListener('click', () => {
    closeCreateWalletModal(true);
  });
  document.getElementById('create-password-cancel-btn')?.addEventListener('click', () => {
    closeCreateWalletModal(true);
  });
  document.getElementById('create-modal-cancel-btn')?.addEventListener('click', () => {
    closeCreateWalletModal(true);
  });
  document.getElementById('create-wallet-modal')?.addEventListener('click', (event) => {
    if (event.target.id === 'create-wallet-modal') {
      closeCreateWalletModal(true);
    }
  });
  document
    .getElementById('create-password-form')
    ?.addEventListener('submit', handleCreatePasswordSubmit);
  document.getElementById('mnemonic-saved-checkbox')?.addEventListener('change', (event) => {
    const confirmBtn = document.getElementById('create-modal-confirm-btn');
    if (confirmBtn) {
      confirmBtn.disabled = !event.target.checked;
    }
  });
  document
    .getElementById('create-modal-confirm-btn')
    ?.addEventListener('click', confirmWalletCreated);

  // Add derived account & refresh balance buttons
  document.getElementById('add-account-dashboard-btn')?.addEventListener('click', handleAddAccount);
  document.getElementById('add-account-view-btn')?.addEventListener('click', handleAddAccount);
  document
    .getElementById('refresh-balance-btn')
    ?.addEventListener('click', refreshActiveWalletBalance);

  // Import Wallet flow (Step 1: Phrase -> Step 2: Password)
  document.getElementById('import-wallet-btn')?.addEventListener('click', openImportWalletModal);
  document
    .getElementById('import-modal-close-btn')
    ?.addEventListener('click', closeImportWalletModal);
  document
    .getElementById('import-modal-cancel-btn')
    ?.addEventListener('click', closeImportWalletModal);
  document.getElementById('import-wallet-modal')?.addEventListener('click', (event) => {
    if (event.target.id === 'import-wallet-modal') closeImportWalletModal();
  });
  document
    .getElementById('import-wallet-form')
    ?.addEventListener('submit', handleImportWalletSubmit);
  document.getElementById('import-password-back-btn')?.addEventListener('click', () => {
    pendingImportMnemonic = null;
    setImportModalStep('phrase');
  });
  document
    .getElementById('import-password-form')
    ?.addEventListener('submit', handleImportPasswordSubmit);

  // Unlock & Lock Wallet flows
  document
    .getElementById('unlock-wallet-header-btn')
    ?.addEventListener('click', openUnlockWalletModal);
  document.getElementById('lock-wallet-btn')?.addEventListener('click', handleLockWallet);
  document
    .getElementById('unlock-modal-close-btn')
    ?.addEventListener('click', closeUnlockWalletModal);
  document.getElementById('unlock-cancel-btn')?.addEventListener('click', closeUnlockWalletModal);
  document.getElementById('unlock-wallet-modal')?.addEventListener('click', (event) => {
    if (event.target.id === 'unlock-wallet-modal') closeUnlockWalletModal();
  });
  document
    .getElementById('unlock-wallet-form')
    ?.addEventListener('submit', handleUnlockWalletSubmit);

  // Send SOL flow
  document.getElementById('send-sol-btn')?.addEventListener('click', openSendSolModal);
  document.getElementById('send-modal-close-btn')?.addEventListener('click', closeSendSolModal);
  document.getElementById('send-cancel-btn')?.addEventListener('click', closeSendSolModal);
  document.getElementById('send-done-btn')?.addEventListener('click', closeSendSolModal);
  document.getElementById('send-sol-modal')?.addEventListener('click', (event) => {
    if (event.target.id === 'send-sol-modal') closeSendSolModal();
  });
  document
    .getElementById('send-sol-form')
    ?.addEventListener('submit', handleSendReviewSubmit);
  document.getElementById('send-back-btn')?.addEventListener('click', () => {
    if (!isSendingTransfer) {
      preparedTransfer = null;
      setSendModalStep('form');
    }
  });
  document.getElementById('send-confirm-btn')?.addEventListener('click', handleConfirmSend);

  // Send SPL Token flow
  document.getElementById('send-token-btn')?.addEventListener('click', openSendTokenModal);
  document
    .getElementById('send-token-modal-close-btn')
    ?.addEventListener('click', closeSendTokenModal);
  document
    .getElementById('send-token-cancel-btn')
    ?.addEventListener('click', closeSendTokenModal);
  document
    .getElementById('send-token-done-btn')
    ?.addEventListener('click', closeSendTokenModal);
  document.getElementById('send-token-modal')?.addEventListener('click', (event) => {
    if (event.target.id === 'send-token-modal') closeSendTokenModal();
  });
  document.getElementById('send-token-select')?.addEventListener('change', (event) => {
    const selected = getActiveLoadedTokens().find(
      (t) => t.tokenAccountAddress === event.target.value
    );
    updateSelectedTokenInfo(selected || null);
  });
  document
    .getElementById('send-token-form')
    ?.addEventListener('submit', handleSendTokenReviewSubmit);
  document.getElementById('send-token-back-btn')?.addEventListener('click', () => {
    if (!isSendingTokenTransfer) {
      const confirmError = document.getElementById('send-token-confirm-error');
      if (confirmError) {
        confirmError.textContent = '';
        confirmError.hidden = true;
      }
      preparedTokenTransfer = null;
      setSendTokenModalStep('form');
    }
  });
  document
    .getElementById('send-token-confirm-btn')
    ?.addEventListener('click', handleConfirmTokenSend);
}

// ==========================================================================
// Initialize UI
// ==========================================================================

/**
 * Checks IndexedDB on startup: if an encrypted wallet is stored, updates the UI
 * to the locked state and opens the Unlock Wallet prompt automatically.
 */
async function checkStoredWalletOnStartup() {
  try {
    const stored = await getEncryptedWallet();
    hasStoredEncryptedVault = Boolean(stored);
    if (hasStoredEncryptedVault && !hasWalletMnemonic()) {
      refreshWalletsUI();
      openUnlockWalletModal();
    }
  } catch {
    hasStoredEncryptedVault = false;
  }
}

function initUI() {
  renderWalletCards('dashboard-wallets-grid');
  renderWalletCards('all-wallets-grid');
  renderRecentTransactions();
  renderTokensList();
  bindEvents();
  checkStoredWalletOnStartup();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initUI);
} else {
  initUI();
}
