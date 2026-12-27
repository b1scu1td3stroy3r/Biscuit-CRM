# Biscuit CRM: LAN relay (experimental)

Passes messages between workstations on one office network without saving anything. **The app doesn't use it today**; it's kept for experiments. Team sync through a shared folder or your own server is the supported way to work together ([own-storage.md](../docs/own-storage.md)).

It doesn't encrypt or check what it passes on. Every connection needs a shared token, and by default it only listens on this computer.

```bash
cd relay
npm install ws@8
RELAY_TOKEN=$(openssl rand -hex 24) node server.js
```

| Setting | What it does |
| :--- | :--- |
| `RELAY_TOKEN` | Required, 32+ letters and numbers. Clients send it as the WebSocket subprotocol `biscuit.<token>` |
| `RELAY_ORIGINS` | Web addresses allowed to connect from a browser. Default `https://biscuitcrm.app` |
| `RELAY_HOST` | Address to listen on. Default `127.0.0.1` |

Before using it across a network, put it behind a proxy with TLS (`wss://`).

With Docker, set `RELAY_TOKEN` and `TURN_PASSWORD` in your shell or a `.env` file here (git ignores it), then `docker compose up -d`.
