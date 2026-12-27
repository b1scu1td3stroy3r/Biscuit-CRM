import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const RELAY = join(__dirname, '../workers/webhook-relay');
const EXAMPLE = readFileSync(join(RELAY, 'wrangler.toml.example'), 'utf8');
const WITHOUT = EXAMPLE.slice(0, EXAMPLE.indexOf("# Keep this. Cloudflare's logs"));
let dir = '';
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = ''; });

/** Runs the set-up script against a wrangler.toml, with a stand-in for npx so nothing reaches Cloudflare. */
function setUp(toml: string) {
  dir = mkdtempSync(join(tmpdir(), 'relay-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'npx'), '#!/bin/sh\ncat > /dev/null\n');
  chmodSync(join(bin, 'npx'), 0o755);
  copyFileSync(join(RELAY, 'set-keys.sh'), join(dir, 'set-keys.sh'));
  writeFileSync(join(dir, 'wrangler.toml'), toml);
  const r = spawnSync('bash', [join(dir, 'set-keys.sh')], { env: { ...process.env, HOME: dir, PATH: `${bin}:${process.env.PATH}` }, encoding: 'utf8' });
  return { ok: r.status === 0, out: r.stdout + r.stderr, keys: existsSync(join(dir, 'biscuit-relay-keys.txt')) };
}

describe('setting up a relay', () => {
  it('works from the example as it comes', () => {
    expect(setUp(EXAMPLE)).toMatchObject({ ok: true, keys: true });
    expect(setUp(EXAMPLE.replace(/\n/g, '\r\n'))).toMatchObject({ ok: true, keys: true }); // edited on Windows
  });
  it('makes no keys while Cloudflare’s logs could be on, and says what to add', () => {
    expect(WITHOUT.length).toBeGreaterThan(100);
    for (const toml of [
      WITHOUT,
      `${WITHOUT}\n[observability]\nenabled = true\n`,
      `${WITHOUT}\n# [observability]\n# enabled = false\n`,
      `${WITHOUT}\n[other]\nenabled = false\n`,
      `${EXAMPLE}\n[observability.logs]\nenabled = true\n`,
      `${EXAMPLE}\n  [observability.traces]\n  enabled = true\n`,
    ]) {
      const r = setUp(toml);
      expect([r.ok, r.keys, r.out.includes('[observability]\nenabled = false')], toml.slice(-80)).toEqual([false, false, true]);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
