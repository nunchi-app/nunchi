// Production Content-Security-Policy (injected by vite.config.ts at build time).
// Any https API and wss:// listening engine (the user picks both); the worklet and code are same-origin.
export const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  'connect-src https: wss:',
  "img-src 'self' data:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');
