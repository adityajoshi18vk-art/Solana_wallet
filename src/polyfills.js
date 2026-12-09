import { Buffer } from 'buffer';

// Many crypto and Solana libraries (such as bip39 and ed25519-hd-key) expect
// Node's global Buffer object. Expose it on globalThis for browser compatibility.
if (!globalThis.Buffer) {
  globalThis.Buffer = Buffer;
}
