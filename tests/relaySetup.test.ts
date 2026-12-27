import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const WORKERS = join(__dirname, '../workers');
const EXAMPLE = readFileSync(join(WORKERS, 'webhook-relay/wrangler.toml.example'), 'utf8');
const PORTAL = readFileSync(join(WORKERS, 'customer-portal/wrangler.toml.example'), 'utf8');
const WITHOUT = EXAMPLE.slice(0, EXAMPLE.indexOf("# Keep this. Cloudflare's logs"));
let dir = '';
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = ''; });

/** Runs the set-up script against a wrangler.toml, with a stand-in for npx so nothing reaches Cloudflare. */
function setUp(toml: string, worker = 'webhook-relay', keyFile = 'biscuit-relay-keys.txt', npx = 'cat > /dev/null') {
  dir = mkdtempSync(join(tmpdir(), 'relay-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'npx'), `#!/bin/sh\n${npx}\n`);
  chmodSync(join(bin, 'npx'), 0o755);
  mkdirSync(join(dir, worker));
  copyFileSync(join(WORKERS, 'logs-off.sh'), join(dir, 'logs-off.sh'));
  copyFileSync(join(WORKERS, worker, 'set-keys.sh'), join(dir, worker, 'set-keys.sh'));
  writeFileSync(join(dir, worker, 'wrangler.toml'), toml);
  const r = spawnSync('bash', [join(dir, worker, 'set-keys.sh')], { env: { ...process.env, HOME: dir, PATH: `${bin}:${process.env.PATH}` }, encoding: 'utf8' });
  return { ok: r.status === 0, out: r.stdout + r.stderr, keys: existsSync(join(dir, keyFile)) };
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

describe('setting up a portal', () => {
  const portal = (toml: string, npx?: string) => setUp(toml, 'customer-portal', 'biscuit-portal-key.txt', npx);
  it('works from the example, without showing the token', () => {
    const r = portal(PORTAL);
    expect([r.ok, r.keys]).toEqual([true, true]);
    const token = readFileSync(join(dir, 'biscuit-portal-key.txt'), 'utf8').split('\n')[1];
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(r.out).not.toContain(token);
  });
  it('makes no token while logs could be on, and keeps none that Cloudflare didn’t take', () => {
    expect(portal(PORTAL.replace('enabled = false', 'enabled = true'))).toMatchObject({ ok: false, keys: false });
    rmSync(dir, { recursive: true, force: true });
    expect(portal(PORTAL, 'exit 1')).toMatchObject({ ok: false, keys: false });
  });
  it('gives no version a public address of its own', () => expect(PORTAL).toMatch(/^preview_urls = false$/m));
});
