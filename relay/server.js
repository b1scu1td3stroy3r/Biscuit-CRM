/**
 * Biscuit CRM: LAN relay (experimental, not used by the app today)
 * Passes messages between workstations on one office network. Nothing is saved.
 *
 * It does not encrypt or check what it passes on, so:
 * - every connection must give RELAY_TOKEN (32+ characters), sent as the
 *   WebSocket subprotocol "biscuit.<token>"
 * - browsers must come from an address in RELAY_ORIGINS
 * - it listens on this computer only, unless RELAY_HOST says otherwise
 * - put it behind a proxy with TLS (wss://) before using it across a network
 */
const { createServer } = require('http');
const { createHash, timingSafeEqual } = require('crypto');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = Number(process.env.RELAY_PORT) || 8080;
const HOST = process.env.RELAY_HOST || '127.0.0.1';
const TOKEN = process.env.RELAY_TOKEN || '';
const ORIGINS = new Set((process.env.RELAY_ORIGINS || 'https://biscuitcrm.app').split(/[\s,]+/).filter(Boolean));
const MAX_CLIENTS = 200;
const MAX_MESSAGE_BYTES = 1024 * 1024;

if (!/^[A-Za-z0-9_-]{32,}$/.test(TOKEN)) {
  console.error('Set RELAY_TOKEN to 32 or more letters and numbers, for example: openssl rand -hex 24');
  process.exit(1);
}

const digest = (s) => createHash('sha256').update(s).digest();
const rightToken = (header) =>
  String(header || '').split(',').some((p) => timingSafeEqual(digest(p.trim()), digest(`biscuit.${TOKEN}`)));

const server = createServer((req, res) => {
  const ok = req.url === '/health';
  res.writeHead(ok ? 200 : 404, { 'Content-Type': 'application/json' });
  res.end(ok ? '{"status":"ok"}' : '');
});

const wss = new WebSocketServer({
  server,
  maxPayload: MAX_MESSAGE_BYTES,
  verifyClient: ({ origin, req }, done) => {
    if (origin && !ORIGINS.has(origin)) return done(false, 403, 'Forbidden');
    if (!rightToken(req.headers['sec-websocket-protocol'])) return done(false, 401, 'Unauthorized');
    if (wss.clients.size >= MAX_CLIENTS) return done(false, 503, 'Full');
    done(true);
  },
});

wss.on('connection', (ws) => {
  console.log(`[RELAY] Connected (${wss.clients.size} now)`);
  ws.on('message', (data, isBinary) => {
    for (const client of wss.clients) {
      if (client !== ws && client.readyState === WebSocket.OPEN) client.send(data, { binary: isBinary });
    }
  });
  ws.on('close', () => console.log(`[RELAY] Disconnected (${wss.clients.size} now)`));
  ws.on('error', (err) => console.error('[RELAY ERROR]', err.message));
});

server.listen(PORT, HOST, () => console.log(`Biscuit LAN relay on ${HOST}:${PORT}. Nothing is saved to disk.`));
