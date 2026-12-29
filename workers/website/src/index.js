// Runs the business's own website, and lets Biscuit update it.
//
// Visitors only ever get plain files. This code runs for addresses under
// /_publish/ and nothing else (run_worker_first in wrangler.toml).
//
// It holds a Cloudflare key that works on this one Worker. Biscuit has only the
// publishing token, which can replace the website's files. It can't change this
// code, the safety settings below or the key, and nothing sends the key back.
//
// Everything has to be inside `site`. Cloudflare wants the code again with each
// new version, so `site` puts together its own from what's running. That's also
// why wrangler.toml says no_bundle: this has to be sent exactly as it's written.

const site = () => {
  const API = 'https://api.cloudflare.com/client/v4';
  const DATE = '2026-12-01';
  const POLICY = "default-src 'none'; img-src 'self'; style-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
  // Whoever sends the files, a browser is told to run no code and send no forms from them.
  const HEADERS = `/*\n  Content-Security-Policy: ${POLICY}\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n  Permissions-Policy: camera=(), geolocation=(), microphone=()\n`;
  const MOST = 1000, BIGGEST = 5_000_000;
  const FILE = /^\/(?:[a-z0-9][a-z0-9-]*\/)*[a-z0-9][a-z0-9-]*\.(?:html|css|jpg|png|txt|xml)$/;
  const PRINT = /^[0-9a-f]{32}$/, PASS = /^[\w-]+\.[\w-]+\.[\w-]+$/;

  // Any page may ask, because the token has to come with it and there are no cookies.
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'authorization, content-type, x-upload', 'Access-Control-Max-Age': '7200' };
  const say = (body, status = 200) => Response.json(body, { status, headers: { ...cors, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
  const no = (error, status = 400, more = {}) => say({ error, ...more }, status);

  const digest = async (t) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)));
  /** Takes the same time whichever letter is wrong. */
  const same = async (a, b) => { const [x, y] = await Promise.all([digest(a), digest(b)]); let d = 0; for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i]; return d === 0; };

  const ask = (path, key, init = {}) => fetch(API + path, { ...init, redirect: 'manual', headers: { ...init.headers, Authorization: `Bearer ${key}` } });
  /** Cloudflare's own reason, and nothing else from its reply. */
  const why = (r, told) => [r.status, ...(Array.isArray(told?.errors) ? told.errors : []).map((e) => `${e?.code ?? ''} ${e?.message ?? ''}`.trim())].join(': ').slice(0, 300);
  const refused = (r, told) => no(r.status === 401 || r.status === 403 ? `Cloudflare refused the website’s key. It may have run out or been deleted. Make a new one and run set-keys.sh again. (${why(r, told)})` : `Cloudflare couldn’t do that. (${why(r, told)})`, 502);

  const scripts = (env) => `/accounts/${env.CLOUDFLARE_ACCOUNT}/workers/scripts`;
  const mine = (env) => `${scripts(env)}/${env.WORKER_NAME}`;

  /** Whether the key works, and works on nothing else. One that can do more could rewrite the customer portal. */
  const checkKey = async (env) => {
    const [list, store] = await Promise.all([ask(scripts(env), env.CLOUDFLARE_KEY), ask(`/accounts/${env.CLOUDFLARE_ACCOUNT}/storage/kv/namespaces`, env.CLOUDFLARE_KEY)]);
    const told = await list.json().catch(() => null);
    if (store.ok) return { key: 'strong' };
    if (!list.ok) return { key: 'bad', why: why(list, told) };
    const names = (Array.isArray(told?.result) ? told.result : []).map((w) => w?.id);
    if (names.some((n) => n !== env.WORKER_NAME)) return { key: 'strong' };
    if (!names.length) return { key: 'bad', why: `It can’t see ${env.WORKER_NAME}.` };
    return store.status === 401 || store.status === 403 ? { key: 'ok' } : { key: 'unsure', why: String(store.status) };
  };

  /** Asks Cloudflare which files it hasn't got. Nothing on the web changes. */
  const start = async (request, env) => {
    const b = await request.json().catch(() => null), files = b?.files;
    if (!files || typeof files !== 'object' || Array.isArray(files)) return no('That isn’t a website.');
    const paths = Object.keys(files);
    if (!paths.length || paths.length > MOST) return no(`A website can have up to ${MOST} files.`);
    if (!files['/index.html'] || !files['/404.html']) return no('That website has no home page.');
    const manifest = {};
    for (const p of paths) {
      const f = files[p];
      if (p.length > 200 || !FILE.test(p) || !PRINT.test(f?.hash) || !Number.isInteger(f.size) || f.size < 0 || f.size > BIGGEST) return no(`This website can’t have a file called ${p.slice(0, 80)}.`);
      manifest[p] = { hash: f.hash, size: f.size };
    }
    if ((env.SITE || '') !== b.was && b.over !== true) return no('The website isn’t what your Biscuit CRM last put there.', 409, { site: env.SITE || '' });
    const r = await ask(`${mine(env)}/assets-upload-session`, env.CLOUDFLARE_KEY, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ manifest }) });
    const told = await r.json().catch(() => null);
    if (!r.ok || !told?.result?.jwt) return refused(r, told);
    return say({ pass: told.result.jwt, send: told.result.buckets || [] });
  };

  /** Passes files straight on without reading them, so a big picture doesn't use up the free plan's time. */
  const files = async (request, env) => {
    const pass = request.headers.get('X-Upload') || '', type = request.headers.get('Content-Type') || '';
    if (!PASS.test(pass) || !type.startsWith('multipart/form-data;') || !request.body) return no('Those files didn’t arrive properly.');
    const r = await ask(`/accounts/${env.CLOUDFLARE_ACCOUNT}/workers/assets/upload?base64=true`, pass, { method: 'POST', headers: { 'Content-Type': type }, body: request.body });
    const told = await r.json().catch(() => null);
    return r.ok ? say({ pass: told?.result?.jwt || null }) : refused(r, told);
  };

  /** Puts the new files live, with the same code, safety settings and secrets as now. */
  const finish = async (request, env) => {
    const b = await request.json().catch(() => null);
    if (!PASS.test(b?.pass) || !PRINT.test(b?.print)) return no('That isn’t a finished website.');
    const form = new FormData();
    form.append('metadata', new Blob([JSON.stringify({
      main_module: 'index.js', compatibility_date: DATE, keep_bindings: ['secret_text'], observability: { enabled: false },
      bindings: [{ type: 'plain_text', name: 'SITE', text: b.print }],
      assets: { jwt: b.pass, config: { not_found_handling: '404-page', run_worker_first: ['/_publish/*'], _headers: HEADERS } },
    })], { type: 'application/json' }));
    form.append('index.js', new Blob([`const site = ${site};\nexport default site();\n`], { type: 'application/javascript+module' }), 'index.js');
    const r = await ask(mine(env), env.CLOUDFLARE_KEY, { method: 'PUT', body: form });
    return r.ok ? say({ done: true }) : refused(r, await r.json().catch(() => null));
  };

  return {
    async fetch(request, env) {
      const url = new URL(request.url), at = `${request.method} ${url.pathname}`;
      if (!url.pathname.startsWith('/_publish/')) return new Response('Not found', { status: 404 });
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
      if (!env.PUBLISH_TOKEN || !env.CLOUDFLARE_KEY || !/^[0-9a-f]{32}$/i.test(env.CLOUDFLARE_ACCOUNT || '') || !/^[a-z0-9-]{1,63}$/.test(env.WORKER_NAME || '')) return no('This website isn’t set up yet. Run set-keys.sh in workers/website.', 503);
      const token = (request.headers.get('Authorization') || '').replace(/^Bearer /, '');
      if (!token || !(await same(token, env.PUBLISH_TOKEN))) return no('Wrong publishing token.', 401);
      try {
        if (at === 'GET /_publish/site') return say({ biscuit: 'website', version: 1, site: env.SITE || '', ...(url.searchParams.has('check') ? await checkKey(env) : {}) });
        if (at === 'POST /_publish/start') return await start(request, env);
        if (at === 'POST /_publish/files') return await files(request, env);
        if (at === 'POST /_publish/finish') return await finish(request, env);
      } catch { return no('The website couldn’t reach Cloudflare. Try again in a minute.', 502); }
      return no('There’s nothing here.', 404);
    },
  };
};
export default site();
