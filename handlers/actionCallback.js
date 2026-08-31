const fs = require("fs");
const path = require("path");
const https = require("https");
const {
  getSession,
  setAwaiting,
  clearAwaiting,
  setSession,
  setPromptMessageId,
} = require("../lib/session");
const { ACTIONS } = require("../lib/actions");
const tools = require("../lib/pdfTools");
const statsStore = require("../lib/statsStore");

const TEMP_DIR = path.join(__dirname, "..", "temp");

// Formatted prompts
const PROMPTS = {
  rename:        "<b>📛 Enter new filename</b> (without .pdf)\n<i>(Type /cancel to abort)</i>",
  protect:       "<b>🔒 Enter a password to protect your PDF.</b>\n<i>(Type /cancel to abort)</i>",
  split:         "<b>🔪 Enter page ranges to split</b> (e.g. <code>1-3,4-6</code>), or type <code>each</code> for one page per file.\n<i>(Type /cancel to abort)</i>",
  watermark:     "<b>💧 Enter watermark text.</b>\n<i>(Type /cancel to abort)</i>",
  extract_pages: "<b>📄 Enter page numbers/ranges to extract</b> (e.g. <code>1,3,5-7</code>)\n<i>(Type /cancel to abort)</i>",
  delete_pages:  "<b>🗑 Enter page numbers/ranges to delete</b> (e.g. <code>2,4-5</code>)\n<i>(Type /cancel to abort)</i>",
  add_link:      "<b>🔗 Enter the URL to add as a link.</b>\n<i>(Type /cancel to abort)</i>",
};

const FIELD_LABELS = {
  title:    "📝 Title",
  author:   "👤 Author",
  subject:  "📌 Subject",
  keywords: "🔑 Keywords",
};

const COMPRESS_LEVEL_LABEL = {
  low:    "🟢 Low",
  medium: "🟡 Medium",
  high:   "🔴 High",
};

// Helper: delete a message silently
async function del(telegram, chatId, msgId) {
  if (!msgId || !chatId) return;
  await telegram.deleteMessage(chatId, msgId).catch(() => {});
}

// Send ⏳ → edit to 🤚 → run task → delete processing msg
async function sendProcessingFlow(ctx, task) {
  const processingMsg = await ctx.reply("⏳ <b>Processing your PDF...</b>", { parse_mode: "HTML" });

  await ctx.telegram.editMessageText(
    ctx.chat.id,
    processingMsg.message_id,
    null,
    "🤚 <b>Please wait.</b>",
    { parse_mode: "HTML" }
  ).catch(() => {});

  await task();

  await del(ctx.telegram, ctx.chat.id, processingMsg.message_id);
}

// Delete prompt + user message, then run processing
async function sendProcessingFlowWithCleanup(ctx, promptMessageId, task) {
  await del(ctx.telegram, ctx.chat.id, promptMessageId);
  await del(ctx.telegram, ctx.chat.id, ctx.message.message_id);
  await sendProcessingFlow(ctx, task);
}

function forceReply() {
  return { reply_markup: { force_reply: true, selective: true } };
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

module.exports = (bot) => {

  // ============================================================
  // MAIN ACTION HANDLER
  // ============================================================
  bot.action(/action:(.+)/, async (ctx) => {
    const actionId = ctx.match[1];
    const action = ACTIONS.find((a) => a.id === actionId);
    const session = getSession(ctx.from.id);

    await ctx.answerCbQuery();

    if (!session) {
      return ctx.reply("⚠️ <b>File expired!</b> Please upload the PDF again.", { parse_mode: "HTML" });
    }

    // ---- Actions needing text reply ----
    if (PROMPTS[actionId]) {
      setAwaiting(ctx.from.id, actionId);
      const sent = await ctx.reply(PROMPTS[actionId], { parse_mode: "HTML", ...forceReply() });
      setPromptMessageId(ctx.from.id, sent.message_id);
      return;
    }

    // ---- ROTATE ----
    if (actionId === "rotate") {
      setAwaiting(ctx.from.id, "rotate");
      return ctx.reply("🔄 <b>Select the rotation angle (clockwise):</b>", {
        parse_mode: "HTML",
        reply_markup: {
          inline_keyboard: [
            [
              { text: "90°",  callback_data: "rotate_angle:90"  },
              { text: "180°", callback_data: "rotate_angle:180" },
              { text: "270°", callback_data: "rotate_angle:270" },
            ],
            [{ text: "❌ Cancel", callback_data: "rotate_angle:cancel", style: "danger" }],
          ],
        },
      });
    }

    // ---- MERGE ----
    if (actionId === "merge") {
      setSession(ctx.from.id, { mergeFiles: [session.filePath], lastMergeStatusMsgId: null });
      setAwaiting(ctx.from.id, "merge_collect");
      const sent = await ctx.reply(
        "<b>🧩 Merge mode ON. Send all the PDFs you want to merge.</b>\n<i>Type /done when finished. (/cancel to abort)</i>",
        { parse_mode: "HTML" }
      );
      setPromptMessageId(ctx.from.id, sent.message_id);
      return;
    }

    // ---- UNLOCK ----
    if (actionId === "unlock") {
      try {
        await sendProcessingFlow(ctx, async () => {
          const outPath = await tools.unlockPdf(session.filePath, ctx.from.id);
          await ctx.reply("✅ <b>PDF unlocked successfully!</b>", { parse_mode: "HTML" });
          await ctx.replyWithDocument({ source: outPath, filename: "unlocked_" + session.fileName });
          fs.unlink(outPath, () => {});
        });
        await statsStore.incrementProcessed(ctx.from.id);
      } catch (e) {
        console.error("❌ unlock error:", e);
        await ctx.reply(
          "❌ <b>Could not unlock this PDF.</b>\n<i>It may use a user password that requires a key to remove.</i>",
          { parse_mode: "HTML" }
        );
      }
      return;
    }

    // ---- COMPRESS: show level selector ----
    if (actionId === "compress") {
      return ctx.reply("🗜 <b>Select compression level:</b>", {
        parse_mode: "HTML",
        reply_markup: {
          inline_keyboard: [
            [
              { text: "🟢 Low",    callback_data: "compress_level:low"    },
              { text: "🟡 Medium", callback_data: "compress_level:medium" },
              { text: "🔴 High",   callback_data: "compress_level:high"   },
            ],
            [{ text: "❌ Cancel", callback_data: "compress_level:cancel", style: "danger" }],
          ],
        },
      });
    }

    // ---- METADATA: show field selector ----
    if (actionId === "metadata") {
      return ctx.reply("✏️ <b>Edit PDF Metadata</b>\n<i>Select which field to edit:</i>", {
        parse_mode: "HTML",
        reply_markup: {
          inline_keyboard: [
            [
              { text: "📝 Title",    callback_data: "metadata_field:title"    },
              { text: "👤 Author",   callback_data: "metadata_field:author"   },
            ],
            [
              { text: "📌 Subject",  callback_data: "metadata_field:subject"  },
              { text: "🔑 Keywords", callback_data: "metadata_field:keywords" },
            ],
            [{ text: "❌ Cancel", callback_data: "metadata_field:cancel", style: "danger" }],
          ],
        },
      });
    }

    // ---- Instant actions ----
    try {
      if (actionId === "info") {
        await sendProcessingFlow(ctx, async () => {
          const info = await tools.getPdfInfo(session.filePath);
          const message =
            "<b>📊 PDF Statistics:</b>\n" +
            `<b>📄 Name:</b> ${session.fileName}\n` +
            `<b>📃 Pages:</b> ${info.pageCount}\n` +
            `<b>💾 Size:</b> ${info.sizeMb} MB\n` +
            `<b>🖊️ Creator:</b> ${info.creator}\n` +
            `<b>📅 Creation Date:</b> ${info.creationDate}`;
          await ctx.reply(message, { parse_mode: "HTML" });
        });
        await statsStore.incrementProcessed(ctx.from.id);
        return;
      }

      if (actionId === "to_images") {
        await sendProcessingFlow(ctx, async () => {
          const images = await tools.pdfToImages(session.filePath, ctx.from.id);
          await ctx.reply(`✅ <b>PDF converted to ${images.length} images!</b>`, { parse_mode: "HTML" });
          for (let i = 0; i < images.length; i++) {
            await ctx.replyWithPhoto({ source: images[i] }, { caption: `🖼️ Page ${i + 1}` });
            fs.unlink(images[i], () => {});
          }
        });
        await statsStore.incrementProcessed(ctx.from.id);
        return;
      }

      if (actionId === "extract_text") {
        await sendProcessingFlow(ctx, async () => {
          const text = await tools.extractText(session.filePath);
          if (!text.trim()) {
            await ctx.reply("⚠️ No extractable text found (may be a scanned image).");
          } else if (text.length <= 3500) {
            await ctx.reply(`✅ <b>Text extracted:</b>\n\n<code>${escapeHtml(text)}</code>`, { parse_mode: "HTML" });
          } else {
            const txtPath = session.filePath.replace(/\.pdf$/i, "") + "_extracted.txt";
            fs.writeFileSync(txtPath, text);
            await ctx.reply("✅ <b>Text extracted</b> <i>(sending as file — it's long):</i>", { parse_mode: "HTML" });
            await ctx.replyWithDocument({ source: txtPath, filename: "extracted_text.txt" });
            fs.unlink(txtPath, () => {});
          }
        });
        await statsStore.incrementProcessed(ctx.from.id);
        return;
      }

      if (actionId === "grayscale") {
        await sendProcessingFlow(ctx, async () => {
          const outPath = await tools.toGrayscale(session.filePath, ctx.from.id);
          await ctx.reply("✅ <b>PDF converted to grayscale!</b>", { parse_mode: "HTML" });
          await ctx.replyWithDocument({ source: outPath, filename: "grayscale_" + session.fileName });
          fs.unlink(outPath, () => {});
        });
        await statsStore.incrementProcessed(ctx.from.id);
        return;
      }

      if (actionId === "dark_mode") {
        await sendProcessingFlow(ctx, async () => {
          const outPath = await tools.toDarkMode(session.filePath, ctx.from.id);
          await ctx.reply("✅ <b>PDF converted to dark mode!</b>", { parse_mode: "HTML" });
          await ctx.replyWithDocument({ source: outPath, filename: "darkmode_" + session.fileName });
          fs.unlink(outPath, () => {});
        });
        await statsStore.incrementProcessed(ctx.from.id);
        return;
      }

      if (actionId === "remove_link") {
        await sendProcessingFlow(ctx, async () => {
          const outPath = await tools.removeLinks(session.filePath, ctx.from.id);
          await ctx.reply("✅ <b>Links removed from PDF!</b>", { parse_mode: "HTML" });
          await ctx.replyWithDocument({ source: outPath, filename: "nolinks_" + session.fileName });
          fs.unlink(outPath, () => {});
        });
        await statsStore.incrementProcessed(ctx.from.id);
        return;
      }

      if (actionId === "pdf_to_doc") {
        await sendProcessingFlow(ctx, async () => {
          const outPath = await tools.pdfToDoc(session.filePath, ctx.from.id);
          await ctx.reply("✅ <b>PDF converted to Word document!</b>", { parse_mode: "HTML" });
          await ctx.replyWithDocument({
            source: outPath,
            filename: session.fileName.replace(/\.pdf$/i, "") + ".docx",
          });
          fs.unlink(outPath, () => {});
        });
        await statsStore.incrementProcessed(ctx.from.id);
        return;
      }

    } catch (e) {
      console.error(`❌ ${actionId} error:`, e);
      return ctx.reply("⚠️ Something went wrong while processing this PDF. Please try again.");
    }

    await ctx.reply(
      `🔧 <b>${action ? action.label : actionId}</b> is still being built. It'll be ready soon!`,
      { parse_mode: "HTML" }
    );
  });

  // ============================================================
  // ROTATE ANGLE HANDLER
  // ============================================================
  bot.action(/rotate_angle:(.+)/, async (ctx) => {
    await ctx.answerCbQuery();
    const val = ctx.match[1];

    if (val === "cancel") {
      clearAwaiting(ctx.from.id);
      await ctx.deleteMessage().catch(() => {});
      return ctx.reply("❌ <b>Cancelled.</b>", { parse_mode: "HTML" });
    }

    const deg = parseInt(val, 10);
    const session = getSession(ctx.from.id);
    if (!session) return ctx.reply("⚠️ Session expired. Please send the PDF again.");

    clearAwaiting(ctx.from.id);
    await ctx.deleteMessage().catch(() => {});

    try {
      await sendProcessingFlow(ctx, async () => {
        const outPath = await tools.rotatePdf(session.filePath, deg, ctx.from.id);
        await ctx.reply(`✅ <b>PDF rotated!</b> <i>(${deg}° clockwise)</i>`, { parse_mode: "HTML" });
        await ctx.replyWithDocument({ source: outPath, filename: "rotated_" + session.fileName });
        fs.unlink(outPath, () => {});
      });
      await statsStore.incrementProcessed(ctx.from.id);
    } catch (e) {
      console.error("❌ rotate error:", e);
      await ctx.reply("⚠️ Something went wrong while rotating. Please try again.");
    }
  });

  // ============================================================
  // COMPRESS LEVEL HANDLER
  // ============================================================
  bot.action(/compress_level:(.+)/, async (ctx) => {
    await ctx.answerCbQuery();
    const level = ctx.match[1];

    if (level === "cancel") {
      await ctx.deleteMessage().catch(() => {});
      return ctx.reply("❌ <b>Cancelled.</b>", { parse_mode: "HTML" });
    }

    const session = getSession(ctx.from.id);
    if (!session) return ctx.reply("⚠️ Session expired. Please send the PDF again.");

    await ctx.deleteMessage().catch(() => {});

    const levelArgs = {
      low:    ["--compress-streams=y", "--object-streams=generate"],
      medium: ["--compress-streams=y", "--recompress-flate", "--object-streams=generate"],
      high:   ["--compress-streams=y", "--recompress-flate", "--compression-level=9", "--object-streams=generate"],
    };

    try {
      await sendProcessingFlow(ctx, async () => {
        const beforeKb = (fs.statSync(session.filePath).size / 1024).toFixed(1);
        const outPath = await tools.compressPdfLevel(session.filePath, ctx.from.id, levelArgs[level]);
        const afterKb = (fs.statSync(outPath).size / 1024).toFixed(1);
        const savedPct = Math.max(0, (((parseFloat(beforeKb) - parseFloat(afterKb)) / parseFloat(beforeKb)) * 100)).toFixed(0);
        await ctx.reply(
          `✅ <b>PDF compressed!</b> <i>(${COMPRESS_LEVEL_LABEL[level]})</i>\n📦 <code>${beforeKb} KB → ${afterKb} KB</code> <i>(${savedPct}% smaller)</i>`,
          { parse_mode: "HTML" }
        );
        await ctx.replyWithDocument({ source: outPath, filename: "compressed_" + session.fileName });
        fs.unlink(outPath, () => {});
      });
      await statsStore.incrementProcessed(ctx.from.id);
    } catch (e) {
      console.error("❌ compress error:", e);
      await ctx.reply("⚠️ Something went wrong while compressing. Please try again.");
    }
  });

  // ============================================================
  // METADATA FIELD SELECTOR HANDLER
  // ============================================================
  bot.action(/metadata_field:(.+)/, async (ctx) => {
    await ctx.answerCbQuery();
    const field = ctx.match[1];

    if (field === "cancel") {
      await ctx.deleteMessage().catch(() => {});
      return ctx.reply("❌ <b>Cancelled.</b>", { parse_mode: "HTML" });
    }

    const session = getSession(ctx.from.id);
    if (!session) return ctx.reply("⚠️ Session expired. Please send the PDF again.");

    await ctx.deleteMessage().catch(() => {});

    setSession(ctx.from.id, { metadataField: field });
    setAwaiting(ctx.from.id, "metadata_input");

    const sent = await ctx.reply(
      `<b>${FIELD_LABELS[field]}</b>\n<b>Enter new value:</b>\n<i>(Type /cancel to abort)</i>`,
      { parse_mode: "HTML", ...forceReply() }
    );
    setPromptMessageId(ctx.from.id, sent.message_id);
  });

  // ============================================================
  // MERGE: DOCUMENT HANDLER
  // ============================================================
  bot.on("document", async (ctx, next) => {
    const session = getSession(ctx.from.id);
    if (!session || session.awaiting !== "merge_collect") return next();

    const doc = ctx.message.document;
    const isPdf =
      doc.mime_type === "application/pdf" ||
      (doc.file_name && doc.file_name.toLowerCase().endsWith(".pdf"));
    if (!isPdf) return next();

    function downloadFile(url, destPath) {
      return new Promise((resolve, reject) => {
        const file = fs.createWriteStream(destPath);
        https.get(url, (response) => {
          if (response.statusCode !== 200) { reject(new Error(`Download failed: ${response.statusCode}`)); return; }
          response.pipe(file);
          file.on("finish", () => file.close(resolve));
        }).on("error", (err) => { fs.unlink(destPath, () => {}); reject(err); });
      });
    }

    try {
      const fileLink = await ctx.telegram.getFileLink(doc.file_id);
      const safeName = `${ctx.from.id}_merge_${Date.now()}_${doc.file_name || "file.pdf"}`;
      const filePath = path.join(TEMP_DIR, safeName);
      await downloadFile(fileLink.href, filePath);

      session.mergeFiles.push(filePath);

      // Delete user's PDF message
      await del(ctx.telegram, ctx.chat.id, ctx.message.message_id);

      // Delete previous status message
      if (session.lastMergeStatusMsgId) {
        await del(ctx.telegram, ctx.chat.id, session.lastMergeStatusMsgId);
      }

      const statusMsg = await ctx.reply(
        `✅ <b>Added!</b> <i>(${session.mergeFiles.length} files so far)</i>\n<i>Send more PDFs or type /done when finished.</i>`,
        { parse_mode: "HTML" }
      );
      session.lastMergeStatusMsgId = statusMsg.message_id;
    } catch (e) {
      console.error("merge collect error:", e);
      await ctx.reply("⚠️ Error adding this PDF. Please try again.");
    }
  });

  // ============================================================
  // TEXT REPLY HANDLER
  // ============================================================
  bot.on("text", async (ctx, next) => {
    if (ctx.message.text.startsWith("/")) return next();

    const session = getSession(ctx.from.id);
    if (!session || !session.awaiting) return next();

    const awaiting = session.awaiting;
    if (awaiting === "merge_collect") return next();

    const input = ctx.message.text.trim();
    const promptMessageId = session.promptMessageId;
    clearAwaiting(ctx.from.id);

    try {
      await sendProcessingFlowWithCleanup(ctx, promptMessageId, async () => {

        if (awaiting === "rename") {
          const { newPath, newFileName } = tools.renamePdf(session.filePath, input);
          await ctx.reply("✅ <b>PDF renamed successfully!</b>", { parse_mode: "HTML" });
          await ctx.replyWithDocument(
            { source: newPath, filename: newFileName },
            { caption: `📛 Renamed to: <b>${newFileName}</b>`, parse_mode: "HTML" }
          );
          fs.unlink(newPath, () => {});
        }

        else if (awaiting === "protect") {
          const outPath = await tools.protectPdf(session.filePath, input, ctx.from.id);
          await ctx.reply("✅ <b>PDF password protected!</b>", { parse_mode: "HTML" });
          await ctx.replyWithDocument({ source: outPath, filename: "protected_" + session.fileName });
          fs.unlink(outPath, () => {});
        }

        else if (awaiting === "watermark") {
          const outPath = await tools.addWatermark(session.filePath, input, ctx.from.id);
          await ctx.reply("✅ <b>Watermark added!</b>", { parse_mode: "HTML" });
          await ctx.replyWithDocument({ source: outPath, filename: "watermarked_" + session.fileName });
          fs.unlink(outPath, () => {});
        }

        else if (awaiting === "extract_pages") {
          const outPath = await tools.extractPages(session.filePath, input, ctx.from.id);
          await ctx.reply("✅ <b>Pages extracted!</b>", { parse_mode: "HTML" });
          await ctx.replyWithDocument({ source: outPath, filename: "extracted_pages_" + session.fileName });
          fs.unlink(outPath, () => {});
        }

        else if (awaiting === "delete_pages") {
          const outPath = await tools.deletePages(session.filePath, input, ctx.from.id);
          await ctx.reply("✅ <b>Pages deleted!</b>", { parse_mode: "HTML" });
          await ctx.replyWithDocument({ source: outPath, filename: "pages_deleted_" + session.fileName });
          fs.unlink(outPath, () => {});
        }

        else if (awaiting === "add_link") {
          if (!/^https?:\/\//i.test(input)) {
            await ctx.reply("⚠️ <b>Invalid URL!</b> Please enter a valid link starting with <code>http://</code> or <code>https://</code>", { parse_mode: "HTML" });
            return;
          }
          const outPath = await tools.addLink(session.filePath, input, ctx.from.id);
          await ctx.reply("✅ <b>Link added to PDF!</b>", { parse_mode: "HTML" });
          await ctx.replyWithDocument({ source: outPath, filename: "linked_" + session.fileName });
          fs.unlink(outPath, () => {});
        }

        else if (awaiting === "split") {
          const outputs = await tools.splitPdf(session.filePath, input, ctx.from.id);
          await ctx.reply(`✅ <b>PDF split into ${outputs.length} files!</b>`, { parse_mode: "HTML" });
          for (let i = 0; i < outputs.length; i++) {
            await ctx.replyWithDocument({ source: outputs[i], filename: `split_${i + 1}.pdf` });
            fs.unlink(outputs[i], () => {});
          }
        }

        else if (awaiting === "metadata_input") {
          const field = session.metadataField;
          const metadata = {};
          metadata[field] = input;
          const outPath = await tools.editMetadata(session.filePath, metadata, ctx.from.id);
          await ctx.reply(
            `✅ <b>Metadata updated!</b>\n${FIELD_LABELS[field]}: <code>${escapeHtml(input)}</code>`,
            { parse_mode: "HTML" }
          );
          await ctx.replyWithDocument({ source: outPath, filename: "edited_" + session.fileName });
          fs.unlink(outPath, () => {});
        }

      });

      await statsStore.incrementProcessed(ctx.from.id);
    } catch (e) {
      console.error(`❌ ${awaiting} error:`, e);
      await ctx.reply("⚠️ Something went wrong. Please check your input and try again.");
    }
  });

  // ============================================================
  // /done FOR MERGE
  // ============================================================
  bot.command("done", async (ctx) => {
    const session = getSession(ctx.from.id);
    if (!session || session.awaiting !== "merge_collect") {
      return ctx.reply("⚠️ No merge process is currently running.");
    }
    if (!session.mergeFiles || session.mergeFiles.length < 2) {
      return ctx.reply("⚠️ <b>At least 2 PDFs needed</b> to merge. Send more files or /cancel.", { parse_mode: "HTML" });
    }

    const promptMessageId = session.promptMessageId;
    const lastStatusMsgId = session.lastMergeStatusMsgId;
    clearAwaiting(ctx.from.id);

    await del(ctx.telegram, ctx.chat.id, promptMessageId);
    await del(ctx.telegram, ctx.chat.id, lastStatusMsgId);
    await del(ctx.telegram, ctx.chat.id, ctx.message.message_id);

    try {
      await sendProcessingFlow(ctx, async () => {
        const outPath = await tools.mergePdfs(session.mergeFiles, ctx.from.id);
        await ctx.reply(`✅ <b>${session.mergeFiles.length} PDFs merged successfully!</b>`, { parse_mode: "HTML" });
        await ctx.replyWithDocument({ source: outPath, filename: "merged.pdf" });
        fs.unlink(outPath, () => {});
      });
      await statsStore.incrementProcessed(ctx.from.id);
    } catch (e) {
      console.error("❌ merge error:", e);
      await ctx.reply("⚠️ An error occurred while merging the PDFs.");
    }
  });

  // ============================================================
  // /cancel
  // ============================================================
  bot.command("cancel", async (ctx) => {
    const session = getSession(ctx.from.id);
    const promptMessageId = session && session.promptMessageId;
    const lastStatusMsgId = session && session.lastMergeStatusMsgId;

    await del(ctx.telegram, ctx.chat.id, promptMessageId);
    await del(ctx.telegram, ctx.chat.id, lastStatusMsgId);
    await del(ctx.telegram, ctx.chat.id, ctx.message.message_id);

    clearAwaiting(ctx.from.id);
    await ctx.reply("❌ <b>Cancelled.</b>", { parse_mode: "HTML" });
  });

};
