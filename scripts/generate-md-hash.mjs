#!/usr/bin/env node
// Generate a salted scrypt hash for the MD privilege passcode.
//
// Usage:
//   node scripts/generate-md-hash.mjs <your-passcode>
//
// Copy the printed value into your environment as MD_PASSCODE_HASH.
// The raw passcode is never stored anywhere — only this salted hash.

import { scryptSync, randomBytes } from 'crypto';

const pin = process.argv[2];

if (!pin) {
  console.error('Usage: node scripts/generate-md-hash.mjs <passcode>');
  process.exit(1);
}

if (pin.length < 8) {
  console.warn(
    '[warn] Short passcode. A 4-digit PIN has only 10,000 combinations and ' +
      'is brute-forceable. Prefer a longer passphrase.'
  );
}

const salt = randomBytes(16).toString('hex');
const hash = scryptSync(pin, salt, 64).toString('hex');

console.log(`${salt}$${hash}`);
