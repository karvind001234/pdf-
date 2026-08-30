const statsStore = require("../lib/statsStore");
const supabase = require("../lib/supabaseClient");
const fs = require("fs");
const path = require("path");

// ---- Admin check via Supabase ----
async function isAdmin(userId) {
  const { data } = await supabase
    .from("admins")
    .select("id")
    .eq("id", String(userId))
    .single();
  return !!data;
}

async function isFirstAdmin() {
  const { count } = await supabase
    .from("admins")
    .select("*", { count: "exact", head: true });
  return count === 0;
}

async function addAdmin(userId) {
  await supabase.from("admins").insert({ id: String(userId) });
}

// Admin panel main menu keyboard
function adminKeyboard() {
  return {
    reply_markup: {
      inline_keyboard: [
        [
          { text: "📊 Full Stats", callback_data: "adm:stats" },
          { text: "👥 All Users", callback_data: "adm:users" },
        ],
        [
          { text: "🗑 Clear Temp Files", callback_data: "adm:clear_temp" },
          { text: "📢 Broadcast", callback_data: "adm:broadcast" },
        ],
        [
          { text: "🔄 Reset Global Stats", callback_data: "adm:reset_stats", style: "danger" },
        ],
        [
          { text: "❌ Close Panel", callback_data: "adm:close", style: "danger" },
        ],
      ],
    },
  };
}

// Notify all admins about a new user
async function notifyAdminsNewUser(telegram, user, totalUsers) {
  const { data: admins } = await supabase.from("admins").select("id");
  if (!admins || admins.length === 0) return;

  const name = [user.first_name, user.last_name].filter(Boolean).join(" ") || "Unknown";
  const profileLink = `<a href="tg://user?id=${user.id}">${name}</a>`;

  const msg =
    "➕<b>New User Notification!</b>➕\n\n" +
    `👤 <b>Name:</b> ${profileLink}\n` +
    `🆔 <b>Telegram ID:</b> <code>${user.id}</code>\n\n` +
    `👥 <b>Total Users:</b> ${totalUsers}`;

  for (const admin of admins) {
    await telegram.sendMessage(admin.id, msg, { parse_mode: "HTML" }).catch(() => {});
  }
}

module.exports = { notifyAdminsNewUser };

module.exports.register = (bot) => {
  // ---- /pdadmin command ----
  bot.command("pdadmin", async (ctx) => {
    const userId = ctx.from.id;

    // Check if no admin exists yet → first user becomes owner
    const first = await isFirstAdmin();
    if (first) {
      await addAdmin(userId);
      return ctx.reply(
        "🎉 <b>You are now the Owner/Admin of this bot!</b>\n\n🛡 <b>Admin Panel</b>\n<i>Choose an action below:</i>",
        { parse_mode: "HTML", ...adminKeyboard() }
      );
    }

    // Check if current user is admin
    const admin = await isAdmin(userId);
    if (!admin) {
      // Silent deny — don't reveal the command exists to others
      return;
    }

    return ctx.reply(
      "🛡 <b>Admin Panel</b>\n<i>Welcome, Admin. Choose an action below:</i>",
      { parse_mode: "HTML", ...adminKeyboard() }
    );
  });

  // ---- Admin callback actions ----
  bot.action(/adm:(.+)/, async (ctx) => {
    await ctx.answerCbQuery();

    if (!(await isAdmin(ctx.from.id))) {
      return ctx.reply("🚫 <b>Access Denied.</b>", { parse_mode: "HTML" });
    }

    const action = ctx.match[1];

    // ---- Full Stats ----
    if (action === "stats") {
      try {
        const { totalUsers, globalProcessed } = await statsStore.getStats(ctx.from.id);

        const { data: topUsers } = await supabase
          .from("users")
          .select("id, pdfs_processed")
          .order("pdfs_processed", { ascending: false })
          .limit(5);

        const topList = topUsers && topUsers.length > 0
          ? topUsers.map((u, i) => `${i + 1}. <code>${u.id}</code> — ${u.pdfs_processed} PDFs`).join("\n")
          : "No data yet.";

        const msg =
          "<b>📊 Full Bot Statistics</b>\n\n" +
          `👥 <b>Total Users:</b> ${totalUsers}\n` +
          `📄 <b>Total PDFs Processed:</b> ${globalProcessed}\n\n` +
          "<b>🏆 Top 5 Users:</b>\n" + topList;

        await ctx.reply(msg, { parse_mode: "HTML", ...adminKeyboard() });
      } catch (e) {
        await ctx.reply("⚠️ Error fetching stats: " + e.message);
      }
      return;
    }

    // ---- All Users ----
    if (action === "users") {
      try {
        const { data: users } = await supabase
          .from("users")
          .select("id, pdfs_processed")
          .order("pdfs_processed", { ascending: false });

        if (!users || users.length === 0) {
          return ctx.reply("⚠️ No users found.", adminKeyboard());
        }

        const lines = users.map(
          (u, i) => `${i + 1}. <code>${u.id}</code> — ${u.pdfs_processed} PDFs`
        );

        for (let i = 0; i < lines.length; i += 50) {
          await ctx.reply(`<b>👥 All Users:</b>\n${lines.slice(i, i + 50).join("\n")}`, { parse_mode: "HTML" });
        }

        await ctx.reply("✅ <b>User list complete.</b>", { parse_mode: "HTML", ...adminKeyboard() });
      } catch (e) {
        await ctx.reply("⚠️ Error: " + e.message);
      }
      return;
    }

    // ---- Clear Temp Files ----
    if (action === "clear_temp") {
      try {
        const TEMP_DIR = path.join(__dirname, "..", "temp");
        const files = fs.readdirSync(TEMP_DIR).filter((f) => f !== ".gitkeep");
        let deleted = 0;
        for (const file of files) {
          try { fs.unlinkSync(path.join(TEMP_DIR, file)); deleted++; } catch (_) {}
        }
        await ctx.reply(
          `🗑 <b>Temp folder cleared.</b>\n<i>${deleted} file(s) deleted.</i>`,
          { parse_mode: "HTML", ...adminKeyboard() }
        );
      } catch (e) {
        await ctx.reply("⚠️ Error clearing temp: " + e.message);
      }
      return;
    }

    // ---- Broadcast ----
    if (action === "broadcast") {
      await ctx.reply(
        "<b>📢 Broadcast Mode</b>\n\nSend the message to broadcast to all users.\n<i>(Type /cancel to abort)</i>",
        { parse_mode: "HTML", reply_markup: { force_reply: true, selective: true } }
      );
      const admSessions = global._adminSessions || (global._adminSessions = new Map());
      admSessions.set(String(ctx.from.id), "broadcast");
      return;
    }

    // ---- Reset Global Stats ----
    if (action === "reset_stats") {
      await ctx.reply(
        "⚠️ <b>Are you sure?</b> This will reset ALL global PDF stats.\n\nType <code>CONFIRM RESET</code> to proceed, or /cancel to abort.",
        { parse_mode: "HTML", reply_markup: { force_reply: true, selective: true } }
      );
      const admSessions = global._adminSessions || (global._adminSessions = new Map());
      admSessions.set(String(ctx.from.id), "reset_stats");
      return;
    }

    // ---- Close Panel ----
    if (action === "close") {
      await ctx.deleteMessage().catch(() => {});
      return;
    }
  });

  // ---- Admin text input handler ----
  bot.on("text", async (ctx, next) => {
    const admSessions = global._adminSessions;
    if (!admSessions) return next();
    if (!(await isAdmin(ctx.from.id))) return next();

    const pendingAction = admSessions.get(String(ctx.from.id));
    if (!pendingAction) return next();

    const text = ctx.message.text.trim();

    if (text === "/cancel") {
      admSessions.delete(String(ctx.from.id));
      return ctx.reply("❌ Cancelled.", adminKeyboard());
    }

    // ---- Broadcast ----
    if (pendingAction === "broadcast") {
      admSessions.delete(String(ctx.from.id));
      try {
        const { data: users } = await supabase.from("users").select("id");
        if (!users || users.length === 0) {
          return ctx.reply("⚠️ No users to broadcast to.", adminKeyboard());
        }
        let sent = 0, failed = 0;
        for (const user of users) {
          try {
            await ctx.telegram.sendMessage(user.id, `📢 <b>Announcement:</b>\n\n${text}`, { parse_mode: "HTML" });
            sent++;
          } catch (_) { failed++; }
        }
        await ctx.reply(
          `📢 <b>Broadcast complete!</b>\n✅ Sent: ${sent}\n❌ Failed: ${failed}`,
          { parse_mode: "HTML", ...adminKeyboard() }
        );
      } catch (e) {
        await ctx.reply("⚠️ Broadcast error: " + e.message);
      }
      return;
    }

    // ---- Reset Stats ----
    if (pendingAction === "reset_stats") {
      admSessions.delete(String(ctx.from.id));
      if (text !== "CONFIRM RESET") {
        return ctx.reply("❌ Reset cancelled — confirmation text did not match.", adminKeyboard());
      }
      try {
        await supabase.from("global_stats").update({ total_pdfs_processed: 0 }).eq("id", 1);
        await ctx.reply("✅ <b>Global stats reset to 0.</b>", { parse_mode: "HTML", ...adminKeyboard() });
      } catch (e) {
        await ctx.reply("⚠️ Reset error: " + e.message);
      }
      return;
    }

    return next();
  });
};
