# DON'T LOOK BACK

3D 4-Survivor Co-op Horror Survival Game by **Bryan Kim Calipes**.  
Cleanse 5 Cursed Shrines, survive the AI Entity with 1 Heart (1 → ½ → Knockdown), rescue teammates from Blood Chairs, recite Bible verses aloud over your microphone, and unlock the Exit Gates to escape.

## Local Development

```bash
npm install
npm run dev
```

- Client (Vite): `http://localhost:5173`
- Local Server: `http://localhost:3001`

Production local test:

```bash
npm run build
npm start
```

## Deploy to Vercel + Neon PostgreSQL (No Render Required!)

This project runs **100% natively on Vercel + Neon PostgreSQL** — Solo + 3 AI Bots runs directly in the browser, while Co-op Multiplayer Rooms, Find a Match, Online Presence, Refresh Reconnect, and the Global Leaderboard run on Vercel Serverless Functions (`/api/rooms`, `/api/leaderboard`, `/api/health`) backed by Neon PostgreSQL.

1. **Create a Neon PostgreSQL Database**
   - Sign in at [neon.tech](https://neon.tech) and create a new project.
   - Open the **SQL Editor** and run [`db/schema.sql`](db/schema.sql) (tables are also auto-created on first request).
   - Copy your **Pooled Connection String** (`DATABASE_URL`).

2. **Deploy to Vercel**
   - Push this repository to GitHub and import it at [vercel.com/new](https://vercel.com/new) (`vercel.json` is already configured).
   - In **Project Settings → Environment Variables**, add:
     - `DATABASE_URL` = your Neon pooled PostgreSQL connection string
   - Click **Deploy**!
   - Visit `/api/health` on your deployed URL to confirm `"database": "connected"`.

## Controls

- **Desktop:** `WASD` Move · `Shift` Sprint · `C` / `Ctrl` Sneak · `E` Interact / Rescue / Pallet / Shrine · `Q` Role Skill · `F` Flashlight · `5` Recharge · `ESC` Pause Menu · Speak Bible verses into your microphone
- **Mobile (Landscape PWA):** Floating virtual joystick (left) · 360° camera drag (right) · `USE`, Role Skill, `Run`, `Sneak`, `Flashlight`, `+5`, `180°` quick-turn, `Mic`, and `Menu` buttons.
