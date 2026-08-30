# PDF Toolkit Bot

A Telegram bot with 17 PDF tools (compress, merge, split, rotate, watermark, protect, extract text, convert to images, grayscale, dark mode, add/remove links, PDF→DOC, and more), built with Node.js + Telegraf.

## Local Setup

```bash
npm install
cp .env.example .env   # fill in your real values
npm start
```

Without `RENDER_EXTERNAL_URL` or `WEBHOOK_URL` set, the bot runs in **long polling** mode — good for local testing.

## Deploying to Render (Web Service, free tier)

1. Push this project to a GitHub repo.
2. On Render: **New → Web Service** → connect your repo.
3. Runtime: choose **Docker** (the included `Dockerfile` installs qpdf, pdftk, poppler-utils, imagemagick, img2pdf, and libreoffice — required by the PDF tools).
4. Add environment variables in Render's dashboard:
   - `BOT_TOKEN`
   - `SUPABASE_URL`
   - `SUPABASE_KEY`
5. Deploy. Render automatically sets `RENDER_EXTERNAL_URL` and `PORT` — the bot detects this and switches to **webhook mode** automatically (faster than polling, no delay waiting for the next poll cycle).
6. Run `supabase_setup.sql` once in your Supabase project's SQL Editor (see earlier setup).

## About speed

Webhook mode means Telegram pushes updates to the bot instantly — there's no polling delay. Simple actions (Rename, Info) respond in a fraction of a second.

However, actual PDF processing (Compress, Grayscale, PDF→DOC, etc.) genuinely takes real computation time — a few hundred milliseconds to a few seconds depending on file size and page count. That part can't be instant regardless of hosting, since real image/document conversion work is happening.

## About free-tier sleep

Render's **free** Web Services spin down after ~15 minutes of no traffic. The next request after that will be slow (30–60s cold start) while it wakes up. To avoid this:

- Use a free uptime service like **UptimeRobot** or **cron-job.org** to ping your bot's URL (the `/` health check route) every 10–14 minutes.
- This keeps the service "warm" so responses stay fast.

## Project Structure

```
pdf-bot/
├── index.js              # Entry point (Express + Telegraf, webhook/polling)
├── handlers/
│   ├── start.js           # /start, /help, /stats
│   ├── pdfUpload.js        # Handles incoming PDF uploads + merge collection
│   └── actionCallback.js  # All button actions + text-reply based inputs
├── lib/
│   ├── actions.js          # Button list + keyboard layout
│   ├── session.js          # In-memory per-user session state
│   ├── pdfTools.js         # All PDF processing logic
│   ├── statsStore.js       # Supabase-backed usage stats
│   └── supabaseClient.js
├── supabase_setup.sql     # Run once in Supabase SQL Editor
├── Dockerfile
└── temp/                  # Scratch space for uploaded/processed files (auto-cleaned)
```
