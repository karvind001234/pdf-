const WELCOME_MESSAGE =
  "<b>🎉 Welcome to @PDForaBot! 📄</b>\n\n" +
  "Upload a PDF to start. I can help with:\n" +
  "✂️ Compressing PDFs\n" +
  "📝 Extracting text\n" +
  "🧩 Merging PDFs\n" +
  "🔪 Splitting PDFs\n" +
  "🔄 Rotating PDFs\n" +
  "🖼️ Converting to images\n" +
  "💧 Adding watermarks\n" +
  "📛 Renaming PDFs\n" +
  "📄 Extracting specific pages\n" +
  "🖤 Converting to grayscale\n" +
  "🦋 Any Other Document To PDFs\n\n" +
  "<i>Use /help for more info or /stats for usage stats.\n" +
  "Files are deleted after <b>10 minutes</b> for privacy.</i>";

const HELP_MESSAGE =
  "<b>📚 Help for @PDForaBot\n\nCommands:</b>\n" +
  "<code>/start:</code> Start the bot and see welcome message.\n" +
  "<code>/help:</code> Show this help message.\n" +
  "<code>/stats:</code> View bot usage stats.\n" +
  "1. Upload a PDF file.\n" +
  "2. Choose an action from the menu (e.g., Compress, Extract Pages).\n" +
  "3. Follow prompts for inputs (e.g., page numbers, watermark text).\n" +
  "4. Receive the processed file.\n\n" +
  "<b>You can also work with Password Protected PDFs after entering the respective Password.</b>\n" +
  "<i>Files are deleted after <b>10 minutes</b> for privacy.</i>";

const statsStore = require("../lib/statsStore");

module.exports = (bot) => {
  bot.start((ctx) => {
    ctx.reply(WELCOME_MESSAGE, { parse_mode: "HTML" });
  });

  bot.help((ctx) => {
    ctx.reply(HELP_MESSAGE, { parse_mode: "HTML" });
  });

  bot.command("stats", async (ctx) => {
    const { totalUsers, globalProcessed, yourProcessed } = await statsStore.getStats(
      ctx.from.id
    );
    const message =
      "<b>📊 Bot Statistics\n\nGlobal Stats:</b>\n" +
      `👥 Total Users: ${totalUsers}\n` +
      `📄 Total PDFs Processed: ${globalProcessed}\n\n` +
      "<b>Your Stats:</b>\n" +
      `📄 PDFs Processed: ${yourProcessed}`;
    ctx.reply(message, { parse_mode: "HTML" });
  });
};
