# Shelf

A tiny, fast, self-hostable bookmark manager SaaS.

Vanilla HTML/CSS/JS frontend (no framework — Vite is only used for dev HMR and the minified build) on top of [PocketBase](https://pocketbase.io): a single Go binary with embedded SQLite, auth, realtime and a built-in admin dashboard. The whole app is one process and one SQLite file.

## Requirements

- Node 20+ (frontend build only — no Go toolchain needed, PocketBase ships as a binary)
- Docker (optional, for deployment)

## Development

```sh
npm install
./pb/pocketbase migrate up   # creates the collections in pb/pb_data
./pb/pocketbase serve        # API + admin dashboard on http://127.0.0.1:8090
```

In a second terminal:

```sh
npm run dev                  # Vite on http://localhost:5173 (proxies /api and /_)
```

Open http://localhost:5173 and create an account (registration is open).

The admin dashboard lives at `http://127.0.0.1:8090/_/`. Create a superuser with:

```sh
./pb/pocketbase superuser create you@example.com YOUR_PASSWORD
```

### Enabling OAuth (Google / GitHub)

Dashboard → Collections → `users` → Edit collection → Options → OAuth2 → enable a provider with its Client Id / Client Secret. The provider's redirect URL must be:

- local dev: `http://127.0.0.1:8090/api/oauth2-redirect`
- production: `https://your.domain/api/oauth2-redirect`

The sign-in screen picks up enabled providers automatically (nothing to re-deploy on the frontend).

### SMTP (password reset / verification emails)

Dashboard → Settings → Email, or use the `PB_EMAIL_*` environment variables.

## Production

The app is a single PocketBase binary; the built frontend is served from `pb/pb_public/`.

### Docker (recommended)

```sh
# edit the domain in deploy/Caddyfile first
docker compose -f deploy/docker-compose.yml up -d --build
```

Runs PocketBase (persistent `pb_data` volume) behind Caddy (automatic Let's Encrypt TLS). Backups = copy the `pb_data` volume — it is one SQLite file.

### Bare VPS

Build the frontend (`npm run build` outputs `pb_public/`), copy `pb/` (binary + `pb_migrations` + `pb_hooks` + `pb_public` + `pb_data`) to the server, then run it under systemd:

```ini
# /etc/systemd/system/shelf.service
[Unit]
Description=Shelf (PocketBase)
After=network.target

[Service]
WorkingDirectory=/opt/shelf
ExecStart=/opt/shelf/pb/pocketbase serve --http 127.0.0.1:8090
Restart=always
User=shelf

[Install]
WantedBy=multi-user.target
```

Point Caddy or nginx at `127.0.0.1:8090` with TLS.

### Managed (Fly.io / Railway / Render)

Deploy with the `deploy/Dockerfile` and mount a persistent volume at `/pb/pb_data`. The platform handles TLS; Caddy is not needed.

## Project layout

```
index.html            semantic app shell (auth screen + app views + dialogs)
css/app.css           dark theme, all tokens in :root
js/main.js            app flow: auth, routing, rendering, events
js/api.js             PocketBase client + query wrappers
js/ui.js              small DOM/format helpers, no dependencies
pb/                   everything PocketBase reads next to its binary:
  pb/pocketbase       the binary (gitignored, downloaded once)
  pb/pb_data/         SQLite DB + files (gitignored)
  pb/pb_migrations/   versioned collection schema
  pb/pb_hooks/        JS collections (Stripe lands here later)
  pb/pb_public/       Vite build output, served by PocketBase (gitignored)
deploy/               Dockerfile, docker-compose.yml, Caddyfile
```

## Roadmap

- Stripe billing (free/pro) — the `users.plan` field is already in place
- Import / export (JSON, NetExport)
- Tags UI
- Category management (create/rename/reorder)
