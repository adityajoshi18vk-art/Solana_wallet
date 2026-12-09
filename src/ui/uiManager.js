/**
 * UI Manager
 *
 * Keeps DOM updates separate from wallet and blockchain logic.
 */

/**
 * Updates the network status badge in the page header.
 * @param {string} text
 */
export function setNetworkStatus(text) {
  const badge = document.getElementById('network-status');
  if (badge) {
    badge.textContent = text;
  }
}
