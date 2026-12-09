// Polyfills must be imported first so Buffer is available to wallet/Solana libraries.
import './polyfills.js';
import './styles/main.css';

import { createDevnetConnection } from './blockchain/solanaClient.js';
import { setNetworkStatus } from './ui/uiManager.js';

/**
 * Initializes the educational wallet shell.
 */
function initApp() {
  const connection = createDevnetConnection();
  setNetworkStatus(`Network: Solana Devnet (${connection.rpcEndpoint})`);
}

initApp();
