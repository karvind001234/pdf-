const fs = require("fs");
const path = require("path");
const https = require("https");
const { PDFDocument } = require("pdf-lib");
const { setSession, getSession, clearSession } = require("../lib/session");
const { buildActionKeyboard } = require("../lib/actions");

const TEMP_DIR = path.join(__dirname, "..", "temp");
const FILE_TTL_MS = 10 * 60 * 1000; // 10 minutes

function downloadFile(url, destPath) {
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(destPath);
    https
      .get(url, (response) => {
        if (response.statusCode !== 200) {
          reject(new Error(`Download failed: ${response.statusCode}`));
          return;
        }
        response.pipe(file);
        file.on("finish", () => file.close(resolve));
      })
      .on("error", (err) => {
        fs.unlink(destPath, () => {});
        reject(err);
      });
  });
}

module.exports = (bot) => {
  bot.on("document", async (ctx) => {
    const doc = ctx.message.document;
    const isPdf =
      doc.mime_type === "application/pdf" ||
      (doc.file_name && doc.file_name.toLowerCase().endsWith(".pdf"));

    if (!isPdf) return;

    try {
      const userId = ctx.from.id;
      const existingSession = getSession(userId);

      // ---- MERGE MODE ----
      if (existingSession && existingSession.awaiting === "merge_collect") {
        const fileLink = await ctx.telegram.getFileLink(doc.file_id);
        const safeName = `${userId}_${Date.now()}_${doc.file_name || "file.pdf"}`;
        const filePath = path.join(TEMP_DIR, safeName);
        await downloadFile(fileLink.href, filePath);
        existingSession.mergeFiles.push(filePath);
        return ctx.reply(
          `✅ Added (${existingSession.mergeFiles.length} files so far). Send more, or type /done when finished.`
        );
      }

      const fileLink = await ctx.telegram.getFileLink(doc.file_id);
      const safeName = `${userId}_${Date.now()}_${doc.file_name || "file.pdf"}`;
      const filePath = path.join(TEMP_DIR, safeName);
      await downloadFile(fileLink.href, filePath);

      // Clear previous session
      if (existingSession) {
        if (existingSession.timeoutHandle) clearTimeout(existingSession.timeoutHandle);
        if (existingSession.menuMessageId) {
          ctx.telegram.deleteMessage(ctx.chat.id, existingSession.menuMessageId).catch(() => {});
        }
        if (existingSession.filePath && fs.existsSync(existingSession.filePath)) {
          fs.unlink(existingSession.filePath, () => {});
        }
      }

      // Read page count
      let pageCount = "N/A";
      try {
        const pdfBytes = fs.readFileSync(filePath);
        const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
        pageCount = pdfDoc.getPageCount();
      } catch (e) {
        console.error("⚠️ Could not read page count:", e.message);
      }

      const sizeInMb = (doc.file_size / (1024 * 1024)).toFixed(2);
      const fileName = doc.file_name || "file.pdf";

      const detailsMessage =
        "<b>📎 PDF Details:\n📄 Name:</b> " + fileName + "\n" +
        "<b>📃 Pages:</b> " + pageCount + "\n" +
        "<b>💾 Size:</b> " + sizeInMb + " <b>MB</b>\n\n" +
        "<b>Choose an action for your PDF:</b>\n\n" +
        "<i>File will be deleted in <b>10 minutes</b> for privacy.</i>";

      const sentMsg = await ctx.reply(detailsMessage, {
        parse_mode: "HTML",
        reply_markup: buildActionKeyboard().reply_markup,
      });

      // Auto-delete after 10 minutes
      const timeoutHandle = setTimeout(async () => {
        fs.unlink(filePath, () => {});
        clearSession(userId);

        // Delete the menu message
        ctx.telegram.deleteMessage(ctx.chat.id, sentMsg.message_id).catch(() => {});

        // Send expiry notification
        ctx.telegram.sendMessage(
          ctx.chat.id,
          "⏳ <b>Time's up!</b> The file took a coffee break and left. Please upload a fresh PDF.",
          { parse_mode: "HTML" }
        ).catch(() => {});
      }, FILE_TTL_MS);

      setSession(userId, {
        filePath,
        fileName,
        fileId: doc.file_id,
        timeoutHandle,
        menuMessageId: sentMsg.message_id,
        chatId: ctx.chat.id,
      });
    } catch (err) {
      console.error("PDF upload error:", err);
      ctx.reply("⚠️ Something went wrong while downloading/processing this file. Please try again.");
    }
  });
};
