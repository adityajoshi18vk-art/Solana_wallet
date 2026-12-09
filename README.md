# Solana Web-Based Wallet

A browser-based cryptocurrency wallet built for an academic assignment that allows users to generate and manage Solana wallets, view SOL and SPL token balances, and send blockchain transactions on Solana Devnet.

> **Educational Project Notice:** This wallet is designed strictly for learning and academic demonstration on **Solana Devnet**. It is not production-secure and must never be used with real funds or Mainnet recovery phrases.

---

## Project Overview

### What the Application Does
Solana Web-Based Wallet is a client-side Web3 wallet built with plain HTML5, CSS3, and modular Vanilla JavaScript (ES6+). Users can create a new password-protected wallet, import an existing 12-word recovery phrase, derive multiple Solana accounts from a single mnemonic, inspect live SOL and SPL token balances, and sign/submit SOL and SPL token transfers directly from the browser.

### Why We Built It & What Problem It Solves
Modern browser wallets often hide cryptographic key management, HD derivation, and transaction signing behind complex frameworks and abstractions. This project demonstrates how a non-custodial wallet works under the hood using readable, modular code—keeping all recovery phrases, seeds, and private keys strictly on the user's device without relying on a backend server.

### How Users Interact with the Solana Blockchain
- **Key Management (Local):** Mnemonics are generated locally with BIP-39, encrypted with the Web Crypto API (`PBKDF2` + `AES-256-GCM`), and stored only in ciphertext inside the browser's `IndexedDB`.
- **Blockchain Reads (Solana RPC):** The wallet connects directly to Solana Devnet over HTTPS JSON-RPC (`@solana/web3.js` and `@solana/spl-token`) to query native SOL balances and SPL token accounts.
- **Transactions (Local Signing):** Transfers are constructed in the browser, reviewed by the user, signed locally in memory using the active account's Ed25519 keypair, and submitted directly to Solana Devnet.

---

## Features

### Core Features
- **12-Word BIP-39 Recovery Phrase Generation:** Cryptographically random mnemonic creation locally in the browser (`bip39`).
- **Wallet Import:** Import and validate existing 12-word BIP-39 recovery phrases with explicit overwrite confirmation if a stored wallet already exists.
- **Multi-Account HD Derivation:** Derive multiple Solana wallet accounts (`Wallet 1`, `Wallet 2`, ...) from one recovery phrase and switch between them.
- **Local Password Protection:** Enforces a minimum 10-character password with confirmation before encrypting and persisting the wallet.
- **Authenticated Encryption:** Derives keys with `PBKDF2` (`SHA-256`, `600,000` iterations) and encrypts recovery phrases with `AES-256-GCM` using fresh random salts and IVs.
- **Encrypted Local Storage:** Stores encrypted wallet records and non-sensitive metadata (`accountCount`, timestamps) in `IndexedDB`—never in `localStorage` or plaintext.
- **Lock and Unlock Flow:** Prompts for the local password on reload when a stored vault exists, restores derived accounts on unlock, and clears in-memory secrets when locked.
- **SOL Balance Viewing:** Fetches live Devnet balances in lamports and converts them using `LAMPORTS_PER_SOL`.
- **USDC & SPL Token Balances:** Queries SPL token accounts (`TOKEN_PROGRAM_ID`), verifies Devnet mint identities, handles arbitrary token decimals accurately, and displays an empty state when no token accounts exist.
- **Copy Public Address:** One-click clipboard copy with visual toast confirmation.

### Bonus Features
- **Send SOL (Implemented):** Validates recipient address and amount, estimates network fees, requires explicit user confirmation before signing locally, submits a `SystemProgram.transfer()` transaction to Devnet, and provides a Solana Explorer link.
- **Send SPL Tokens (Implemented):** Lets users select any held SPL token, validates ownership and decimal precision, creates the recipient's Associated Token Account (ATA) automatically if missing, checks SOL balance for fee + ATA rent, signs locally, and links to Solana Explorer.
- **Swap SOL for USDC via Jupiter (Planned / Not Implemented):** Not included in this Devnet build because Jupiter's Swap API routes Mainnet-Beta liquidity pools rather than Solana Devnet.

---

## Technology Stack

| Technology | Purpose in This Project |
| :--- | :--- |
| **HTML5** | Semantic dashboard layout, navigation, and multi-step wallet/transaction modals. |
| **CSS3** | Light-themed responsive layout using Flexbox, Grid, and CSS custom properties. |
| **Vanilla JavaScript (ES6+)** | Modular application, wallet, cryptographic, storage, and DOM logic without frontend frameworks. |
| **Vite** | Local development server, ES module bundling, and Node polyfill resolution (`buffer`, `stream`, `events`, `process`). |
| **@solana/web3.js** | Solana Devnet RPC `Connection`, `Keypair`, `PublicKey`, `SystemProgram.transfer()`, and transaction confirmation. |
| **@solana/spl-token** | SPL token account queries, ATA derivation, ATA creation instructions, and `createTransferCheckedInstruction`. |
| **bip39** | 12-word mnemonic generation, checksum validation, and 64-byte seed conversion. |
| **ed25519-hd-key** | Hardened hierarchical deterministic key derivation along Solana's BIP-44 path. |
| **Web Crypto API** | Native browser `crypto.getRandomValues()` and `crypto.subtle` (`PBKDF2` + `AES-256-GCM`). |
| **IndexedDB** | Browser database persistence for the encrypted wallet vault and account metadata. |
| **Jupiter API** | *(Planned)* Token swap routing for Mainnet-Beta integration. |

---

## System Architecture

```mermaid
flowchart TD
    User["User (Browser)"] --> Frontend["Frontend UI (index.html, css/style.css, js/app.js)"]

    Frontend --> WalletMgr["Wallet Manager (js/wallet.js, js/derivation.js)"]
    Frontend --> SecurityMgr["Security & Storage (js/security.js, js/storage.js)"]
    Frontend --> BalanceMgr["Balance Manager (js/solana.js)"]
    Frontend --> TxMgr["Transaction Manager (js/transactions.js, js/token-transfers.js)"]
    Frontend -.->|"Planned"| SwapMgr["Swap Manager (Not Implemented on Devnet)"]

    WalletMgr --> Bip39Lib["BIP-39 & ed25519-hd-key"]
    SecurityMgr --> WebCrypto["Web Crypto API & IndexedDB"]
    BalanceMgr --> Web3Lib["@solana/web3.js & @solana/spl-token"]
    TxMgr --> Web3Lib
    SwapMgr -.->|"Planned"| JupiterAPI["Jupiter Swap API (Mainnet-Beta)"]

    Web3Lib --> SolanaRPC["Solana Devnet JSON-RPC"]
    SolanaRPC --> SolanaChain["Solana Blockchain (Devnet)"]
```

### Layer Responsibilities
- **Frontend UI (`index.html`, `css/style.css`, `js/app.js`):** Renders views and modals, validates user inputs before processing, manages loading/error states, and keeps secrets out of console logs and persistent DOM nodes.
- **Application Logic:**
  - *Wallet Manager (`js/wallet.js`, `js/derivation.js`):* Holds the unlocked mnemonic, seed, and derived `Keypair` instances in module-scoped memory, handles local transaction signing, and exposes only public metadata to the UI.
  - *Security & Storage (`js/security.js`, `js/storage.js`):* Derives AES keys with PBKDF2, encrypts/decrypts mnemonics with AES-256-GCM, and reads/writes encrypted records in IndexedDB.
  - *Balance Manager (`js/solana.js`):* Queries Devnet SOL and SPL token accounts and verifies known Devnet mint addresses.
  - *Transaction Manager (`js/transactions.js`, `js/token-transfers.js`):* Builds, fee-checks, locally signs, and confirms native SOL and SPL token transfer transactions.
  - *Swap Manager (Planned):* Reserved for future Mainnet-Beta token swap integration.
- **Integration Layer:** Bridges browser modules to cryptographic primitives (`bip39`, `ed25519-hd-key`, Web Crypto) and Solana RPC endpoints via `@solana/web3.js` and `@solana/spl-token`.

---

## Wallet Generation Workflow

1. **Generate a Random BIP-39 Mnemonic:** `bip39.generateMnemonic(128)` uses browser cryptographic randomness to produce 128 bits of entropy plus a 4-bit checksum, mapped to 12 English words.
2. **Convert Mnemonic into a Binary Seed:** `bip39.mnemonicToSeedSync(mnemonic)` hashes the phrase via PBKDF2-HMAC-SHA512 into a 64-byte (512-bit) seed.
3. **Derive Multiple Solana Accounts:** Using `ed25519-hd-key`, each account is derived deterministically along Solana's standard hardened BIP-44 path:
   ```text
   m/44'/501'/{accountIndex}'/0'
   ```
   - `44'` — BIP-44 multi-account standard
   - `501'` — Solana's registered coin type
   - `{accountIndex}'` — Unique account index (`0'`, `1'`, `2'`, ...)
   - `0'` — Hardened change level
4. **Generate Public and Private Keypairs:** The derived 32-byte Ed25519 seed is passed to `Keypair.fromSeed(...)` from `@solana/web3.js` to obtain the Base58 public address and in-memory signing key.
5. **Fetch Balances Using Public Addresses:** Only the public address is sent to Solana Devnet RPC endpoints (`getBalance` and `getParsedTokenAccountsByOwner`).

---

## Security Architecture

- **Password-Based Encryption:** Wallet creation and import require a local password of at least 10 characters with confirmation matching.
- **PBKDF2 Key Derivation (`SHA-256`):** Derives a non-extractable 256-bit AES key using `600,000` PBKDF2 iterations to make brute-force password guessing expensive.
- **AES-256-GCM Authenticated Encryption:** Encrypts the mnemonic and generates an authentication tag so both wrong passwords and tampered/corrupted vault data fail decryption cleanly.
- **Fresh Random Salt and IV:** Every encryption generates a new 16-byte `salt` (for PBKDF2) and 12-byte `iv` (for AES-GCM) using `crypto.getRandomValues()`. Neither value is hardcoded or secret.
- **IndexedDB Encrypted Storage:** `js/storage.js` stores only `encryptedMnemonic`, `salt`, `iv`, KDF/cipher metadata, `accountCount`, and timestamps, and explicitly throws an error if any plaintext secret field (`password`, `mnemonic`, `seed`, `secretKey`, `privateKey`) is passed.
- **Local Transaction Signing:** Private keys stay encapsulated inside `js/wallet.js` and sign transactions locally in the browser; neither passwords, mnemonics, nor private keys are ever sent to external APIs or logged to the console.
- **Explicit Pre-Sign Confirmation:** Send SOL and Send SPL Token flows display full recipient addresses, amounts, mint details, and estimated fees/rent for user confirmation before signing.
- **Password Recovery Notice:** There is no password reset server. **If you forget your local password, the encrypted vault cannot be decrypted—you must recover your wallet by importing your original 12-word recovery phrase.**
- **Educational Scope:** Clearing JavaScript variables on lock drops references for garbage collection rather than guaranteeing hardware-level memory zeroing. This project is not production-secure.

---

## Installation and Setup

### Prerequisites
- **Node.js** (v18+ recommended; tested with v22.14.0) and **npm** installed on your system.

### Setup Commands

```bash
git clone <repository-url>
cd solana-wallet
npm install
npm run dev
```

Once Vite starts, open the local URL printed in the terminal (typically `http://localhost:5173` or `http://127.0.0.1:5173`).

To create a production bundle in `dist/`:

```bash
npm run build
```

---

## Environment and Network Configuration

- **Active Network:** The application is locked to **Solana Devnet** (`clusterApiUrl('devnet')` with `'confirmed'` commitment in [js/solana.js](file:///home/aditya/solana_wallet/js/solana.js)).
- **Token Mint Verification:** [js/solana.js](file:///home/aditya/solana_wallet/js/solana.js) maintains an explicit `VERIFIED_TOKEN_MINTS` registry separating Devnet USDC (`4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU`) and Wrapped SOL (`So11111111111111111111111111111111111111112`) from Mainnet USDC (`EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`). Unrecognized Devnet mints are displayed as unverified SPL tokens rather than being assumed to be USDC.
- **Environment Variables / API Keys:** No `.env` file, backend server, or API keys are required for the current Devnet implementation.

---

## Project Folder Structure

```text
solana_wallet/
├── css/
│   └── style.css                # Clean light-theme UI styles (Flexbox, Grid, modals, responsive layout)
├── js/
│   ├── app.js                   # UI state, navigation, modals, balance rendering, and event wiring
│   ├── derivation.js            # BIP-39 seed conversion and Solana HD derivation (m/44'/501'/i'/0')
│   ├── polyfills.js             # Browser polyfills for global Buffer and process
│   ├── security.js              # Web Crypto API PBKDF2-SHA256 (600k) and AES-256-GCM encryption/decryption
│   ├── solana.js                # Solana Devnet Connection, SOL balance, and SPL token account queries
│   ├── storage.js               # IndexedDB persistence for encrypted wallet vaults and metadata
│   ├── token-transfers.js       # SPL token transfer builder, ATA creation, fee/rent check, and confirmation
│   ├── transactions.js          # Native SOL SystemProgram.transfer() builder, fee check, and confirmation
│   └── wallet.js                # In-memory mnemonic/seed/account manager and local transaction signing
├── src/                         # Initial project scaffold created before switching to root index.html/js/css
│   ├── blockchain/
│   │   └── solanaClient.js
│   ├── styles/
│   │   └── main.css
│   ├── ui/
│   │   └── uiManager.js
│   ├── wallet/
│   │   └── walletManager.js
│   ├── main.js
│   └── polyfills.js
├── index.html                   # Semantic HTML5 application entry point and modal definitions
├── package.json                 # Dependencies and Vite scripts (dev, build, preview)
├── package-lock.json            # Locked npm dependency versions
└── vite.config.js               # Vite config with stream, events, and process browser aliases
```

---

## How to Use

1. **Create a Wallet & Set a Local Password:** Click **Create Wallet** in the header, enter and confirm a password (minimum 10 characters), and click **Create & Encrypt Wallet**.
2. **Back Up Your Recovery Phrase:** Write down the 12-word recovery phrase displayed on screen, check the backup confirmation box, and click **Confirm & Continue** to open the dashboard.
3. **Lock and Unlock the Wallet:** Click **Lock Wallet** in the header to clear in-memory secrets. When you reload the app or click **Unlock Wallet**, enter your local password to decrypt your vault and restore your accounts.
4. **Import an Existing Wallet:** Click **Import Wallet**, enter your 12-word BIP-39 phrase (confirming overwrite if a wallet already exists in IndexedDB), then set a new local password to encrypt and store it.
5. **Create Additional Accounts:** Click **+ Add Account** in **My Wallets** to derive additional accounts (`Wallet 2`, `Wallet 3`, ...) from the same recovery phrase and switch between them.
6. **View Balances:** Use the **Overview** and **Tokens** views (or click **Refresh Balance**) to check live Devnet SOL, Devnet USDC, and any other SPL tokens held by the active account. You can fund a Devnet address using the official Solana Devnet faucet for testing.
7. **Send SOL or SPL Tokens:** Click **Send SOL** or **Send Token** on the active balance card, enter the recipient address and amount, review all transaction details and fees on the confirmation screen, and click **Confirm & Send**. After confirmation, open the **View on Solana Explorer** link (`?cluster=devnet`) to inspect the transaction on-chain.
8. **Swap Tokens:** Token swapping via Jupiter is not implemented in this Devnet build and is listed under Future Improvements.

---

## Screenshots

Place screenshots of the running application under a `screenshots/` directory:

- **Dashboard Overview**
  `![Dashboard Overview](screenshots/dashboard.png)`
- **Create Wallet (Password Setup)**
  `![Create Wallet Password Screen](screenshots/create-wallet-password.png)`
- **Recovery Phrase Backup Screen**
  `![Recovery Phrase Screen](screenshots/recovery-phrase.png)`
- **Wallet Unlock Screen**
  `![Wallet Unlock Screen](screenshots/unlock-wallet.png)`
- **Token Portfolio View**
  `![Token Portfolio](screenshots/token-portfolio.png)`
- **Send SOL & Send Token Interfaces**
  `![Send SOL and Token Interfaces](screenshots/send-interfaces.png)`
- **Swap Interface (Planned)**
  `![Swap Interface Placeholder](screenshots/swap-planned.png)`

---

## Future Improvements

- **Persistent Transaction History:** Fetch historical on-chain signatures and parsed transaction details from Solana RPC (`getSignaturesForAddress` / `getParsedTransaction`) rather than tracking only current-session transfers.
- **Expanded Token Metadata:** Integrate a verified token list or Metaplex token metadata lookups to display names, logos, and symbols for additional SPL tokens.
- **Token Swap Integration (Mainnet-Beta):** Integrate Jupiter Swap API (`https://api.jup.ag/swap/v1` or `v2`) once Mainnet-Beta network support is enabled.
- **Improved Wallet Backup & Recovery:** Add password change/re-encryption, encrypted JSON backup export, and optional phrase verification quizzes during onboarding.
- **Hardware Wallet Integration:** Support external signing devices (such as Ledger via WebHID/WebUSB) so private keys never enter browser memory.
- **Additional Solana Networks & Security Auditing:** Add explicit network switching (Testnet / custom RPC / Mainnet-Beta with warnings) and conduct formal security testing.

---

## Disclaimer

This project is developed for educational and academic purposes. It has not been independently audited and should not be used to store significant amounts of cryptocurrency. Users should never enter recovery phrases associated with wallets containing real funds.

---

## Contribution and License

### Contributions
Contributions, bug reports, and educational improvements are welcome. Please open an issue or submit a pull request describing your proposed changes without committing sensitive keys, real recovery phrases, or API secrets.

### License
No license has been specified for this repository yet.
