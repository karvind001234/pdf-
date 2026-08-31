const fs = require("fs");
const path = require("path");
const https = require("https");
const { PDFDocument } = require("pdf-lib");
const { setSession, getSession, clearSession } = require("../lib/session");
const { buildActionKeyboard } = require("../lib/actions");
const tools = require("../lib/pdfTools");

const TEMP_DIR = path.join(__dirname, "..", "temp");
const FILE_TTL_MS = 10 * 60 * 1000; // 10 minutes

// Supported non-PDF extensions for conversion
const CONVERTIBLE_EXTS = [
  "jpg", "jpeg", "png", "gif", "bmp", "webp", "tiff", "tif", "heic", "svg",
  "doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "odp", "rtf",
  "txt", "html", "htm", "csv",
];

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

async function handlePdf(ctx, filePath, fileName) {
  const userId = ctx.from.id;
  const existingSession = getSession(userId);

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

  const sizeInMb = (fs.statSync(filePath).size / (1024 * 1024)).toFixed(2);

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

  const timeoutHandle = setTimeout(async () => {
    fs.unlink(filePath, () => {});
    clearSession(userId);
    ctx.telegram.deleteMessage(ctx.chat.id, sentMsg.message_id).catch(() => {});
    ctx.telegram.sendMessage(
      ctx.chat.id,
      "⏳ <b>Time's up!</b> The file took a coffee break and left. Please upload a fresh PDF.",
      { parse_mode: "HTML" }
    ).catch(() => {});
  }, FILE_TTL_MS);

  setSession(userId, {
    filePath,
    fileName,
    timeoutHandle,
    menuMessageId: sentMsg.message_id,
    chatId: ctx.chat.id,
  });
}

module.exports = (bot) => {
  // ---- PDF handler ----
  bot.on("document", async (ctx, next) => {
    const doc = ctx.message.document;
    const fileName = doc.file_name || "file";
    const ext = path.extname(fileName).toLowerCase().replace(".", "");
    const isPdf = doc.mime_type === "application/pdf" || ext === "pdf";

    // Check if in merge mode — let actionCallback handle it
    const session = getSession(ctx.from.id);
    if (session && session.awaiting === "merge_collect") return next();

    try {
      const userId = ctx.from.id;
      const fileLink = await ctx.telegram.getFileLink(doc.file_id);
      const safeName = `${userId}_${Date.now()}_${fileName}`;
      const filePath = path.join(TEMP_DIR, safeName);
      await downloadFile(fileLink.href, filePath);

      // ---- It's a PDF ----
      if (isPdf) {
        await handlePdf(ctx, filePath, fileName);
        return;
      }

      // ---- Non-PDF: try to convert ----
      if (CONVERTIBLE_EXTS.includes(ext)) {
        const processingMsg = await ctx.reply(
          `⏳ <b>Converting ${ext.toUpperCase()} to PDF...</b>`,
          { parse_mode: "HTML" }
        );

        await ctx.telegram.editMessageText(
          ctx.chat.id, processingMsg.message_id, null,
          "🤚 <b>Please wait.</b>", { parse_mode: "HTML" }
        ).catch(() => {});

        try {
          const pdfPath = await tools.convertToPdf(filePath, userId);
          fs.unlink(filePath, () => {}); // delete original

          await ctx.telegram.deleteMessage(ctx.chat.id, processingMsg.message_id).catch(() => {});

          // Delete user's original file message
          await ctx.telegram.deleteMessage(ctx.chat.id, ctx.message.message_id).catch(() => {});

          const pdfFileName = path.basename(fileName, path.extname(fileName)) + ".pdf";
          await ctx.reply(
            `✅ <b>${ext.toUpperCase()} converted to PDF!</b>`,
            { parse_mode: "HTML" }
          );

          await handlePdf(ctx, pdfPath, pdfFileName);
        } catch (convErr) {
          console.error("Conversion error:", convErr);
          await ctx.telegram.deleteMessage(ctx.chat.id, processingMsg.message_id).catch(() => {});
          fs.unlink(filePath, () => {});
          await ctx.reply(
            `⚠️ <b>Could not convert this ${ext.toUpperCase()} file to PDF.</b>\n<i>Please try another file.</i>`,
            { parse_mode: "HTML" }
          );
        }
        return;
      }

      // ---- Unsupported file type ----
      fs.unlink(filePath, () => {});
      await ctx.reply(
        `⚠️ <b>Unsupported file type (.${ext || "unknown"}).</b>\n\n` +
        `<i>Supported formats:\n` +
        `🖼 Images: JPG, PNG, GIF, BMP, WEBP, TIFF, SVG\n` +
        `📄 Documents: DOC, DOCX, XLS, XLSX, PPT, PPTX, ODT, RTF, TXT, HTML, CSV</i>`,
        { parse_mode: "HTML" }
      );
    } catch (err) {
      console.error("Upload handler error:", err);
      ctx.reply("⚠️ Something went wrong while processing this file. Please try again.");
    }
  });

  // ---- Photo handler (when user sends photo directly, not as file) ----
  bot.on("photo", async (ctx) => {
    try {
      const userId = ctx.from.id;
      const session = getSession(userId);
      if (session && session.awaiting === "merge_collect") return;

      // Get highest resolution photo
      const photos = ctx.message.photo;
      const photo = photos[photos.length - 1];

      const processingMsg = await ctx.reply(
        "⏳ <b>Converting photo to PDF...</b>",
        { parse_mode: "HTML" }
      );

      await ctx.telegram.editMessageText(
        ctx.chat.id, processingMsg.message_id, null,
        "🤚 <b>Please wait.</b>", { parse_mode: "HTML" }
      ).catch(() => {});

      const fileLink = await ctx.telegram.getFileLink(photo.file_id);
      const imgPath = path.join(TEMP_DIR, `${userId}_${Date.now()}_photo.jpg`);
      await downloadFile(fileLink.href, imgPath);

      const pdfPath = await tools.convertToPdf(imgPath, userId);
      fs.unlink(imgPath, () => {});

      await ctx.telegram.deleteMessage(ctx.chat.id, processingMsg.message_id).catch(() => {});
      await ctx.telegram.deleteMessage(ctx.chat.id, ctx.message.message_id).catch(() => {});

      await ctx.reply("✅ <b>Photo converted to PDF!</b>", { parse_mode: "HTML" });
      await handlePdf(ctx, pdfPath, "photo.pdf");
    } catch (err) {
      console.error("Photo handler error:", err);
      ctx.reply("⚠️ Could not convert this photo to PDF. Please try again.");
    }
  });
};
