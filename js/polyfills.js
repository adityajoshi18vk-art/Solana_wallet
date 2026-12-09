import { Buffer } from 'buffer';
import processPolyfill from 'process';

/**
 * Browser Polyfills for Node Globals (Buffer & process)
 *
 * Libraries such as bip39, ed25519-hd-key, and stream-browserify expect Node's
 * global `Buffer` and `process` objects. Defining them on globalThis before
 * importing wallet/Solana modules ensures everything initializes cleanly in
 * the browser.
 */
if (!globalThis.Buffer) {
  globalThis.Buffer = Buffer;
}

if (!globalThis.process) {
  globalThis.process = processPolyfill;
}
