# Don't Look Back — Free Dedicated Multiplayer Server (Cloudflare Workers + Durable Objects)

This directory hosts the **100% free, no-credit-card** authoritative multiplayer server using **Cloudflare Workers + SQLite-backed Durable Objects**.

- **Ping in the Philippines:** ~15–45 ms (Manila / Singapore Cloudflare edge PoPs)
- **Zero cold starts / zero 15-minute sleep:** Wakes in <50 ms
- **Fair per-player ping:** Every player (including the room creator) connects straight to the edge server over `wss://`
- **Solo mode stays 100% local (`0ms`):** Never consumes your free daily Worker quota

---

## 1. Deploy to Cloudflare (Free — No Credit Card Needed)

1. Create a free account at [dash.cloudflare.com](https://dash.cloudflare.com/) (skip any paid plan prompts — stay on **Workers Free**).
2. Open a terminal inside the `worker/` folder and install dependencies:
   ```bash
   cd worker
   npm install
   ```
3. Log in to Cloudflare (opens your browser to authorize):
   ```bash
   npx wrangler login
   ```
4. Deploy the dedicated game server:
   ```bash
   npm run deploy
   ```
5. Copy the live URL Wrangler prints at the end, e.g.:
   ```text
   https://dontlookback-server.<your-subdomain>.workers.dev
   ```
6. Verify it works by opening `https://dontlookback-server.<your-subdomain>.workers.dev/api/health` in your browser — you should see `{"ok":true,"engine":"cloudflare-do","colo":"MNL",...}` (or `"SIN"`).

---

## 2. Connect Your Vercel Frontend

1. Open your project on [vercel.com](https://vercel.com/) → **Settings** → **Environment Variables**.
2. Add a new variable:
   - **Name:** `VITE_SERVER_URL`
   - **Value:** `https://dontlookback-server.<your-subdomain>.workers.dev` *(no trailing slash)*
   - **Environments:** Production, Preview, Development
3. Go to **Deployments** → **Redeploy** (Vite bakes `VITE_SERVER_URL` into the frontend bundle at build time).

Once redeployed, every multiplayer room automatically runs on your free Cloudflare edge server, and your in-game HUD shows your live edge datacenter + ping (for example `MNL · 24ms` or `SIN · 38ms`).

---

## 3. Optional Production Hardening

In [`wrangler.toml`](./wrangler.toml), you can optionally set:
- `CLIENT_ORIGIN = "https://your-game.vercel.app"` to lock CORS strictly to your Vercel domain.
- `LEADERBOARD_API_URL = "https://your-game.vercel.app"` to mirror match scores server-side (the host client also saves scores automatically to `/api/leaderboard`).

After editing `wrangler.toml`, re-run `npm run deploy` inside `worker/`.
