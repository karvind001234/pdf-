const fs = require("fs");
const {
  getSession,
  setAwaiting,
  clearAwaiting,
  setSession,
} = require("../lib/session");
const { ACTIONS } = require("../lib/actions");
const tools = require("../lib/pdfTools");
const statsStore = require("../lib/statsStore");

// Prompts shown when an action needs a text reply from the user
const PROMPTS = {
  rename: "📛 Enter new filename (without .pdf).\n(Type /cancel to abort)",
  protect: "🔒 Enter a password to protect your PDF.\n(Type /cancel to abort)",
  split: "🔪 Enter page ranges to split (e.g. <code>1-3,4-6</code>), or type <code>each</code> for one page per file.\n(Type /cancel to abort)",
  rotate: "🔄 Enter rotation angle: 90, 180, or 270.\n(Type /cancel to abort)",
  watermark: "💧 Enter the watermark text.\n(Type /cancel to abort)",
  extract_pages: "📄 Enter page numbers/ranges to extract (e.g. <code>1,3,5-7</code>).\n(Type /cancel to abort)",
  delete_pages: "🗑 Enter page numbers/ranges to delete (e.g. <code>2,4-5</code>).\n(Type /cancel to abort)",
  add_link: "🔗 Enter the URL to add as a link.\n(Type /cancel to abort)",
};

module.exports = (bot) => {
  bot.action(/action:(.+)/, async (ctx) => {
    const actionId = ctx.match[1];
    const action = ACTIONS.find((a) => a.id === actionId);
    const session = getSession(ctx.from.id);

    await ctx.answerCbQuery();

    if (!session) {
      return ctx.reply("⚠️ This file has expired (10 min limit). Please send the PDF again.");
    }

    // ---- Actions that need a text reply first ----
    if (PROMPTS[actionId]) {
      setAwaiting(ctx.from.id, actionId);
      return ctx.reply(PROMPTS[actionId], { parse_mode: "HTML" });
    }

    // ---- MERGE: special multi-file collection flow ----
    if (actionId === "merge") {
      setSession(ctx.from.id, { mergeFiles: [session.filePath] });
      setAwaiting(ctx.from.id, "merge_collect");
      return ctx.reply(
        "🧩 Merge mode ON. Send all the PDFs you want to merge.\nType /done when finished. (/cancel to abort)"
      );
    }

    // ---- Instant actions (no input needed) ----
    try {
      if (actionId === "info") {
        await ctx.reply("⏳ Processing your PDF... Please wait.");
        const info = await tools.getPdfInfo(session.filePath);
        const message =
          "<b>📊 PDF Statistics:</b>\n" +
          `<b>📄 Name:</b> ${session.fileName}\n` +
          `<b>📃 Pages:</b> ${info.pageCount}\n` +
          `<b>💾 Size:</b> ${info.sizeMb} MB\n` +
          `<b>🖊️ Creator:</b> ${info.creator}\n` +
          `<b>⚙️ Producer:</b> ${info.producer}\n` +
          `<b>📅 Creation Date:</b> ${info.creationDate}`;
        await ctx.reply(message, { parse_mode: "HTML" });
        await statsStore.incrementProcessed(ctx.from.id);
        return;
      }

      if (actionId === "to_images") {
        await ctx.reply("⏳ Processing your PDF... Please wait.");
        const images = await tools.pdfToImages(session.filePath, ctx.from.id);
        await ctx.reply(`✅ PDF converted to ${images.length} images!`);
        for (let i = 0; i < images.length; i++) {
          await ctx.replyWithPhoto({ source: images[i] }, { caption: `🖼️ Page ${i + 1} as image.` });
          fs.unlink(images[i], () => {});
        }
        await statsStore.incrementProcessed(ctx.from.id);
        return;
      }

      if (actionId === "compress") {
        await ctx.reply("⏳ Processing your PDF... Please wait.");
        const outPath = await tools.compressPdf(session.filePath, ctx.from.id);
        const beforeKb = (fs.statSync(session.filePath).size / 1024).toFixed(1);
        const afterKb = (fs.statSync(outPath).size / 1024).toFixed(1);
        await ctx.reply(`✅ PDF compressed! (${beforeKb} KB → ${afterKb} KB)`);
        await ctx.replyWithDocument({ source: outPath, filename: "compressed_" + session.fileName });
        fs.unlink(outPath, () => {});
        await statsStore.incrementProcessed(ctx.from.id);
        return;
      }

      if (actionId === "extract_text") {
        await ctx.reply("⏳ Processing your PDF... Please wait.");
        const text = await tools.extractText(session.filePath);
        if (!text.trim()) {
          await ctx.reply("⚠️ No extractable text was found in this PDF (it may be a scanned image).");
        } else if (text.length <= 3500) {
          await ctx.reply(`✅ Text extracted:\n\n<code>${escapeHtml(text)}</code>`, { parse_mode: "HTML" });
        } else {
          const txtPath = session.filePath.replace(/\.pdf$/i, "") + "_extracted.txt";
          fs.writeFileSync(txtPath, text);
          await ctx.reply("✅ Text extracted (sending as a text file since it's long):");
          await ctx.replyWithDocument({ source: txtPath, filename: "extracted_text.txt" });
          fs.unlink(txtPath, () => {});
        }
        await statsStore.incrementProcessed(ctx.from.id);
        return;
      }

      if (actionId === "grayscale") {
        await ctx.reply("⏳ Processing your PDF... Please wait.");
        const outPath = await tools.toGrayscale(session.filePath, ctx.from.id);
        await ctx.reply("✅ PDF converted to grayscale!");
        await ctx.replyWithDocument({ source: outPath, filename: "grayscale_" + session.fileName });
        fs.unlink(outPath, () => {});
        await statsStore.incrementProcessed(ctx.from.id);
        return;
      }

      if (actionId === "dark_mode") {
        await ctx.reply("⏳ Processing your PDF... Please wait.");
        const outPath = await tools.toDarkMode(session.filePath, ctx.from.id);
        await ctx.reply("✅ PDF converted to dark mode!");
        await ctx.replyWithDocument({ source: outPath, filename: "darkmode_" + session.fileName });
        fs.unlink(outPath, () => {});
        await statsStore.incrementProcessed(ctx.from.id);
        return;
      }

      if (actionId === "remove_link") {
        await ctx.reply("⏳ Processing your PDF... Please wait.");
        const outPath = await tools.removeLinks(session.filePath, ctx.from.id);
        await ctx.reply("✅ Links removed from PDF!");
        await ctx.replyWithDocument({ source: outPath, filename: "nolinks_" + session.fileName });
        fs.unlink(outPath, () => {});
        await statsStore.incrementProcessed(ctx.from.id);
        return;
      }

      if (actionId === "pdf_to_doc") {
        await ctx.reply("⏳ Processing your PDF... Please wait.");
        const outPath = await tools.pdfToDoc(session.filePath, ctx.from.id);
        await ctx.reply("✅ PDF converted to Word document!");
        await ctx.replyWithDocument({
          source: outPath,
          filename: session.fileName.replace(/\.pdf$/i, "") + ".docx",
        });
        fs.unlink(outPath, () => {});
        await statsStore.incrementProcessed(ctx.from.id);
        return;
      }
    } catch (e) {
      console.error(`❌ ${actionId} error:`, e);
      return ctx.reply("⚠️ Something went wrong while processing this PDF. Please try again.");
    }

    // ---- Fallback (shouldn't normally hit) ----
    await ctx.reply(
      `🔧 <b>${action ? action.label : actionId}</b> is still being built. It'll be ready soon!`,
      { parse_mode: "HTML" }
    );
  });

  // ---- Handles text replies for actions awaiting input ----
  bot.on("text", async (ctx, next) => {
    if (ctx.message.text.startsWith("/")) return next();

    const session = getSession(ctx.from.id);
    if (!session || !session.awaiting) return next();

    const awaiting = session.awaiting;
    const input = ctx.message.text.trim();
    clearAwaiting(ctx.from.id);

    try {
      await ctx.reply("⏳ Processing your PDF... Please wait.");

      if (awaiting === "rename") {
        const { newPath, newFileName } = tools.renamePdf(session.filePath, input);
        await ctx.reply("✅ PDF renamed successfully!");
        await ctx.replyWithDocument({ source: newPath, filename: newFileName }, { caption: `📛 Renamed PDF to: ${newFileName}` });
        fs.unlink(newPath, () => {});
      }

      else if (awaiting === "protect") {
        const outPath = await tools.protectPdf(session.filePath, input, ctx.from.id);
        await ctx.reply("✅ PDF password protected!");
        await ctx.replyWithDocument({ source: outPath, filename: "protected_" + session.fileName });
        fs.unlink(outPath, () => {});
      }

      else if (awaiting === "rotate") {
        const deg = parseInt(input, 10);
        if (![90, 180, 270].includes(deg)) {
          return ctx.reply("⚠️ Only 90, 180, or 270 are allowed. Please tap the button again.");
        }
        const outPath = await tools.rotatePdf(session.filePath, deg, ctx.from.id);
        await ctx.reply(`✅ PDF rotated by ${deg}°!`);
        await ctx.replyWithDocument({ source: outPath, filename: "rotated_" + session.fileName });
        fs.unlink(outPath, () => {});
      }

      else if (awaiting === "watermark") {
        const outPath = await tools.addWatermark(session.filePath, input, ctx.from.id);
        await ctx.reply("✅ Watermark added!");
        await ctx.replyWithDocument({ source: outPath, filename: "watermarked_" + session.fileName });
        fs.unlink(outPath, () => {});
      }

      else if (awaiting === "extract_pages") {
        const outPath = await tools.extractPages(session.filePath, input, ctx.from.id);
        await ctx.reply("✅ Pages extracted!");
        await ctx.replyWithDocument({ source: outPath, filename: "extracted_pages_" + session.fileName });
        fs.unlink(outPath, () => {});
      }

      else if (awaiting === "delete_pages") {
        const outPath = await tools.deletePages(session.filePath, input, ctx.from.id);
        await ctx.reply("✅ Pages deleted!");
        await ctx.replyWithDocument({ source: outPath, filename: "pages_deleted_" + session.fileName });
        fs.unlink(outPath, () => {});
      }

      else if (awaiting === "add_link") {
        if (!/^https?:\/\//i.test(input)) {
          return ctx.reply("⚠️ Please provide a valid URL starting with http:// or https://. Tap the button again.");
        }
        const outPath = await tools.addLink(session.filePath, input, ctx.from.id);
        await ctx.reply("✅ Link added to PDF!");
        await ctx.replyWithDocument({ source: outPath, filename: "linked_" + session.fileName });
        fs.unlink(outPath, () => {});
      }

      else if (awaiting === "split") {
        const outputs = await tools.splitPdf(session.filePath, input, ctx.from.id);
        await ctx.reply(`✅ PDF split into ${outputs.length} files!`);
        for (let i = 0; i < outputs.length; i++) {
          await ctx.replyWithDocument({ source: outputs[i], filename: `split_${i + 1}.pdf` });
          fs.unlink(outputs[i], () => {});
        }
      }

      await statsStore.incrementProcessed(ctx.from.id);
    } catch (e) {
      console.error(`❌ ${awaiting} error:`, e);
      await ctx.reply("⚠️ Something went wrong. Please check your input/range and try again.");
    }
  });

  // ---- /done finishes merge collection ----
  bot.command("done", async (ctx) => {
    const session = getSession(ctx.from.id);
    if (!session || session.awaiting !== "merge_collect") {
      return ctx.reply("⚠️ No merge process is currently running.");
    }
    if (!session.mergeFiles || session.mergeFiles.length < 2) {
      return ctx.reply("⚠️ You need to send at least 2 PDFs to merge.");
    }

    clearAwaiting(ctx.from.id);
    await ctx.reply("⏳ Processing your PDF... Please wait.");
    try {
      const outPath = await tools.mergePdfs(session.mergeFiles, ctx.from.id);
      await ctx.reply(`✅ ${session.mergeFiles.length} PDFs merged successfully!`);
      await ctx.replyWithDocument({ source: outPath, filename: "merged.pdf" });
      fs.unlink(outPath, () => {});
      await statsStore.incrementProcessed(ctx.from.id);
    } catch (e) {
      console.error("❌ merge error:", e);
      await ctx.reply("⚠️ An error occurred while merging the PDFs.");
    }
  });

  // ---- /cancel aborts any pending action ----
  bot.command("cancel", (ctx) => {
    clearAwaiting(ctx.from.id);
    ctx.reply("❌ Cancelled.");
  });
};

function escapeHtml(str) {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
