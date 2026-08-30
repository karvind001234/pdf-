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
const { notifyAdminsNewUser } = require("./handlers/admin");

// Register every user + notify admin if new
bot.use(async (ctx, next) => {
  if (ctx.from && ctx.from.id) {
    const isNew = await statsStore.ensureUser(ctx.from.id);
    if (isNew) {
      const { count } = await require("./lib/supabaseClient")
        .from("users")
        .select("*", { count: "exact", head: true });
      notifyAdminsNewUser(ctx.telegram, ctx.from, count || 1).catch(() => {});
    }
  }
  return next();
});

// Ensure temp folder exists
const TEMP_DIR = path.join(__dirname, "temp");
if (!fs.existsSync(TEMP_DIR)) fs.mkdirSync(TEMP_DIR);

// ---- Handlers ----
require("./handlers/start")(bot);
require("./handlers/pdfUpload")(bot);
require("./handlers/actionCallback")(bot);
require("./handlers/admin").register(bot);

// ---- Web server ----
const app = express();
const PORT = process.env.PORT || 3000;

app.get("/", (req, res) => {
  res.status(200).send("PDF Toolkit Bot is running.");
});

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

process.once("SIGINT", () => bot.stop("SIGINT"));
process.once("SIGTERM", () => bot.stop("SIGTERM"));
