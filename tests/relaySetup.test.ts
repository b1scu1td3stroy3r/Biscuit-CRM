import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const WORKERS = join(__dirname, '../workers');
const EXAMPLE = readFileSync(join(WORKERS, 'webhook-relay/wrangler.toml.example'), 'utf8');
const WITHOUT = EXAMPLE.slice(0, EXAMPLE.indexOf("# Keep this. Cloudflare's logs"));
let dir = '';
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = ''; });

/** Runs the set-up script against a wrangler.toml, with a stand-in for npx so nothing reaches Cloudflare. */
function setUp(toml: string, worker = 'webhook-relay', keyFile = 'biscuit-relay-keys.txt', npx = 'cat > /dev/null', input = '', node = 'v24.1.0') {
  dir = mkdtempSync(join(tmpdir(), 'relay-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'npx'), `#!/bin/sh\n${npx}\n`);
  writeFileSync(join(bin, 'node'), node ? `#!/bin/sh\necho ${node}\n` : '#!/bin/sh\nexit 127\n');
  for (const f of ['npx', 'node']) chmodSync(join(bin, f), 0o755);
  mkdirSync(join(dir, worker));
  for (const f of ['logs-off.sh', 'put-secret.sh']) copyFileSync(join(WORKERS, f), join(dir, f));
  copyFileSync(join(WORKERS, worker, 'set-keys.sh'), join(dir, worker, 'set-keys.sh'));
  writeFileSync(join(dir, worker, 'wrangler.toml'), toml);
  const r = spawnSync('bash', [join(dir, worker, 'set-keys.sh')], { env: { ...process.env, HOME: dir, PATH: `${bin}:${process.env.PATH}` }, encoding: 'utf8', input });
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

// The members' area is set up the same way.
describe.each([['a portal', 'customer-portal', 'biscuit-portal-key.txt'], ['a members’ area', 'members-area', 'biscuit-members-key.txt']])('setting up %s', (_, worker, key) => {
  const PORTAL = readFileSync(join(WORKERS, worker, 'wrangler.toml.example'), 'utf8');
  const portal = (toml: string, npx?: string) => setUp(toml, worker, key, npx);
  it('works from the example, without showing the token', () => {
    const r = portal(PORTAL);
    expect([r.ok, r.keys]).toEqual([true, true]);
    const token = readFileSync(join(dir, key), 'utf8').split('\n')[1];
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

describe('setting up a website', () => {
  const SITE = readFileSync(join(WORKERS, 'website/wrangler.toml.example'), 'utf8'), ID = 'ab'.repeat(16);
  const site = (toml: string, input = `${ID}\nKEY-MARKER\n`, npx = 'echo "$@" >> "$HOME/ran"; cat >> "$HOME/got"; echo >> "$HOME/got"') => setUp(toml, 'website', 'biscuit-website-key.txt', npx, input);
  const read = (f: string) => readFileSync(join(dir, f), 'utf8');
  it('gives Cloudflare all four, and shows neither the key nor the token', () => {
    const r = site(SITE);
    expect([r.ok, r.keys]).toEqual([true, true]);
    const token = read('biscuit-website-key.txt').split('\n')[1];
    expect(read('got')).toBe(`${ID}\nbiscuit-website\nKEY-MARKER\n${token}\n`);
    expect(r.out + read('ran') + read('biscuit-website-key.txt')).not.toContain('KEY-MARKER'); expect(r.out).not.toContain(token);
  });
  it('stops, and leaves nothing behind, if anything is wrong', () => {
    for (const [toml, input, npx] of [[SITE.replace('enabled = false', 'enabled = true')], [SITE.replace('no_bundle = true', '')], [SITE.replace(/^name.*$/m, '')], [SITE, 'nope\nKEY\n'], [SITE, `${ID}\n\n`], [SITE, undefined, 'exit 1']] as [string, string?, string?][]) {
      const r = site(toml, input, npx); expect([r.ok, r.keys], r.out).toEqual([false, false]); expect(r.out).not.toBe('');
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe.each([['webhook-relay', 'biscuit-relay-keys.txt', ''], ['customer-portal', 'biscuit-portal-key.txt', ''], ['members-area', 'biscuit-members-key.txt', ''], ['website', 'biscuit-website-key.txt', `${'ab'.repeat(16)}\nKEY-MARKER\n`]])('when %s can’t be set up', (worker, key, input) => {
  const TOML = readFileSync(join(WORKERS, worker, 'wrangler.toml.example'), 'utf8');
  it('says Node.js is too old or missing, before it makes anything', () => {
    for (const [v, has] of [['v20.19.2', 'this computer has v20.19.2'], ['', 'this computer has none']]) {
      const r = setUp(TOML, worker, key, 'touch "$HOME/ran"', input, v);
      expect([r.ok, r.keys, existsSync(join(dir, 'ran'))]).toEqual([false, false, false]); expect(r.out).toContain('Node.js 22 or later'); expect(r.out).toContain(has);
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it('gives Cloudflare’s own reason, and not the secret', () => {
    const r = setUp(TOML, worker, key, 's=$(cat); echo "You need to log in. Sent: $s" >&2; echo "$s" > "$HOME/sent"; exit 1', input);
    expect(r.ok).toBe(false); expect(r.out).toContain('You need to log in. Sent: (hidden)');
    expect(r.out).not.toContain(readFileSync(join(dir, 'sent'), 'utf8').trim());
  });
});
