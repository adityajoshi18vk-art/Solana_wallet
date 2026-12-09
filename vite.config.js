import { defineConfig } from 'vite';

// Vite configuration for our plain HTML/CSS/JS Solana wallet.
// Aliases Node's `stream`, `events`, and `process` modules to browser polyfills
// so `ed25519-hd-key` and `@solana/web3.js` run cleanly in browsers.
export default defineConfig({
  server: {
    port: 5173,
  },
  define: {
    global: 'globalThis',
  },
  resolve: {
    alias: {
      stream: 'stream-browserify',
      events: 'events',
      process: 'process/browser',
    },
  },
});
