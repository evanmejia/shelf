# Shelf

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

A tiny, fast, self-hostable bookmark manager.

![List view, dark theme](screenshots/list-dark.png)

![Card view with preview images, light theme](screenshots/cards-light.png)

![Grid view on a phone](screenshots/grid-mobile.png)

## Table of Contents

- [What is Shelf?](#what-is-shelf)
- [Built With](#built-with)
- [Getting Started](#getting-started)
- [Deploying](#deploying)
- [Usage](#usage)
- [Project layout](#project-layout)
- [Contributing](#contributing)
- [Roadmap](#roadmap)
- [License](#license)

## What is Shelf?

Shelf keeps your links with their titles, favicons, categories, tags, notes and optional preview images, and it syncs every change live to all of your open tabs. It also checks on a regular basis whether each saved link still loads, and marks the ones that do not, so a broken site shows up at a glance.

**Why:** bookmark tools are either browser extensions tied to one browser, or SaaS you rent. Shelf is the middle path: a complete bookmark manager that runs on your own machine as **one process and one SQLite file**.

**How:** a vanilla HTML/CSS/JS frontend (no framework), served directly by [PocketBase](https://pocketbase.io), a single Go binary that provides auth, realtime, a REST API, an embedded SQLite database and an admin dashboard.

Any number of accounts can sign up on one instance, and each account sees only its own bookmarks.

## Built With

- **Frontend:** vanilla HTML/CSS/JS, no framework; Vite is only used for dev HMR and the minified build
- **Backend:** [PocketBase](https://pocketbase.io), one Go binary: auth, realtime, API, admin dashboard
- **Database:** SQLite, embedded in PocketBase: one file
- **Optional:** Caddy (automatic TLS in the Docker setup), Docker

Prerequisites: **Node 20+** (for the frontend build only), and Docker if you use the provided deployment setup.

## Getting Started

1. Clone the repository and install the frontend dependencies:

   ```sh
   git clone https://github.com/evanmejia/shelf.git
   cd shelf
   npm install
   ```

2. Download the PocketBase binary once (Linux x64 shown; other platforms are on the [releases page](https://github.com/pocketbase/pocketbase/releases)). This repo is tested against 0.41.0; newer versions should work and `pb_data` upgrades itself on start:

   ```sh
   curl -L -o /tmp/pb.zip https://ganigeorgiev.com/meta/pocketbase/pocketbase/download/v0.41.0/pocketbase_0.41.0_linux_amd64.zip
   unzip -o /tmp/pb.zip -d pb/ && chmod +x pb/pocketbase
   ```

3. Run it. PocketBase applies the database migrations automatically on first start:

   ```sh
   ./pb/pocketbase serve    # app, API and admin dashboard on http://127.0.0.1:8090
   ```

4. For frontend development, start Vite in a second terminal (it proxies `/api` and `/_` to PocketBase):

   ```sh
   npm run dev              # http://localhost:5173
   ```

   When you are done changing the frontend, `npm run build` writes to `pb/pb_public/` and PocketBase serves the app itself at `http://127.0.0.1:8090`. No separate web server is needed.

5. Open the app and create an account (registration is open by default). The admin dashboard lives at `http://127.0.0.1:8090/_/`; create a superuser with:

   ```sh
   ./pb/pocketbase superuser create you@example.com YOUR_PASSWORD
   ```

### Auto-enrichment (optional)

A tiny Node sidecar fetches a page's title, description and preview image (og:image) and fills the bookmark dialog while you type the URL:

```sh
npm run enrich             # listens on http://127.0.0.1:8091
```

It only fills fields that are still empty, never overwrites your typing, and it refuses to fetch private/local addresses. If it is not running, everything works exactly as before.

### OAuth & email (optional)

- **OAuth (Google / GitHub):** dashboard → collections → `users` → edit collection → options → OAuth2, enable a provider with its Client Id / Client Secret. The redirect URL must be `http://127.0.0.1:8090/api/oauth2-redirect` locally, or `https://your.domain/api/oauth2-redirect` in production. The sign-in screen picks up enabled providers automatically.
- **Email (password resets / verification):** dashboard → settings → email, or the `PB_EMAIL_*` environment variables.

## Deploying

The app is a single PocketBase binary; the built frontend is served from `pb/pb_public/`.

### Docker (recommended)

```sh
# edit the domain in deploy/Caddyfile first
docker compose -f deploy/docker-compose.yml up -d --build
```

Runs PocketBase (persistent `pb_data` volume) behind Caddy (automatic Let's Encrypt TLS). Backups are just a copy of the `pb_data` volume, which is one SQLite file.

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

### Managed hosting (Fly.io / Railway / Render)

Deploy with the `deploy/Dockerfile` and mount a persistent volume at `/pb/pb_data`. The platform handles TLS; Caddy is not needed.

## Usage

- **Sign up / sign in** with an email and password, or a configured OAuth provider.
- **Add a bookmark** with `+ New`. Paste a URL and the title and favicon fill in automatically. With the enricher running, the description and preview image fill in too; you can also type a preview image URL by hand for the card view.
- **Organize** with categories and comma-separated tags. Create, rename and delete them from the ⚙ menu.
- **Search** matches title, description, URL and tags at once. `Ctrl+K` (or `Cmd+K`) jumps to the search box from anywhere.
- **Switch views** (list, grid or cards) with the segmented switch next to the category tabs; your choice is remembered.
- **Switch themes** (light, system or dark) with the switch in the topbar; system follows your OS, even live.
- **Link checking**: Shelf rechecks every saved link every ten minutes (a scheduled job inside PocketBase, so there is no system cron to set up). Dead links get a red dot in every view, the **Issues** tab lists them, and the refresh button in the topbar runs a check immediately. A link that recovers on its own flips back without any action.
- **Everything syncs live**: changes appear in every open tab and device without a refresh.

## Project layout

```
index.html            semantic app shell (auth screen + app views + dialogs)
css/app.css           theme tokens in :root (dark default + light) and all component styles
js/main.js            app flow: auth, routing, rendering, views, enrichment, events
js/api.js             PocketBase client + query wrappers
js/ui.js              small DOM/format helpers, no dependencies
tools/enrich.mjs      optional sidecar that fetches a page's title/description/preview
pb/                   everything PocketBase reads next to its binary:
  pb/pocketbase       the binary (gitignored, downloaded once)
  pb/pb_data/         SQLite DB + files (gitignored)
  pb/pb_migrations/   versioned collection schema
  pb/pb_hooks/        JS hooks: the link checker (scheduled sweep + "check now" route)
  pb/pb_public/       Vite build output, served by PocketBase (gitignored)
deploy/               Dockerfile, docker-compose.yml, Caddyfile
screenshots/          the images used above
```

## Contributing

Issues and pull requests are welcome. The codebase is plain ES modules with no framework, no build-time codegen and no test suite, so keep it that way and match the existing style. Run `npm run build` before you push, and if your change affects setup or usage, update this README in the same pull request.

## Roadmap

- Billing (free / pro): the `users.plan` field is already in place
- Moved-link detection: flag a saved link that now redirects to a new location (the checker already stores the redirect target)
- Page archiving: save a copy of each link via the Wayback Machine so a dead link can still be opened
- Import / export (JSON, NetExport)
- A hosted version of Shelf (self-host today, sign up later)

## License

[MIT](LICENSE)
