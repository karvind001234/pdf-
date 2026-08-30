require("dotenv").config({ quiet: true });
const express = require("express");
const { Telegraf } = require("telegraf");
const fs = require("fs");
const path = require("path");

const BOT_TOKEN = process.env.BOT_TOKEN;
if (!BOT_TOKEN) {
  console.error("BOT_TOKEN missing. Set it in .env or hosting env variables.");
  process.exit(1);
}

const bot = new Telegraf(BOT_TOKEN);
const statsStore = require("./lib/statsStore");

// Register every user who interacts with the bot (for /stats)
bot.use(async (ctx, next) => {
  if (ctx.from && ctx.from.id) {
    await statsStore.ensureUser(ctx.from.id);
  }
  return next();
});

// Ensure temp folder exists (for storing PDFs during processing)
const TEMP_DIR = path.join(__dirname, "temp");
if (!fs.existsSync(TEMP_DIR)) fs.mkdirSync(TEMP_DIR);

// ---- Handlers registry ----
// Each new PDF feature lives in its own file under handlers/,
// then gets registered here.
require("./handlers/start")(bot);
require("./handlers/pdfUpload")(bot);
require("./handlers/actionCallback")(bot);

// ---- Web server (required for Render "Web Service" free tier) ----
const app = express();
const PORT = process.env.PORT || 3000;

// Health check route — Render pings this to confirm the service is alive.
// It's also useful as a keep-alive target (see README) to prevent
// free-tier services from spinning down after 15 minutes of inactivity.
app.get("/", (req, res) => {
  res.status(200).send("PDF Toolkit Bot is running.");
});

// Render (and most hosts) expose the public URL via RENDER_EXTERNAL_URL.
// If it's present, we use webhooks (faster, event-driven, no polling delay).
// Otherwise we fall back to long polling — useful for local development.
const PUBLIC_URL = process.env.RENDER_EXTERNAL_URL || process.env.WEBHOOK_URL;

if (PUBLIC_URL) {
  const secretPath = `/webhook/${BOT_TOKEN}`;
  app.use(bot.webhookCallback(secretPath));

  app.listen(PORT, async () => {
    console.log(`Web server listening on port ${PORT}`);
    try {
      await bot.telegram.setWebhook(`${PUBLIC_URL}${secretPath}`);
      console.log(`Webhook set: ${PUBLIC_URL}${secretPath}`);
    } catch (err) {
      console.error("Failed to set webhook:", err.message);
    }
  });
} else {
  app.listen(PORT, () => {
    console.log(`Web server listening on port ${PORT} (health check only)`);
  });
  bot.launch();
  console.log("Bot started with long polling (local mode).");
}

// Graceful shutdown
process.once("SIGINT", () => bot.stop("SIGINT"));
process.once("SIGTERM", () => bot.stop("SIGTERM"));
