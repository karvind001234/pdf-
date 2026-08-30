const supabase = require("./supabaseClient");

// Call on every user interaction to register them (no-op if already exists)
async function ensureUser(userId) {
  const id = String(userId);
  const { error } = await supabase
    .from("users")
    .upsert({ id }, { onConflict: "id", ignoreDuplicates: true });

  if (error) console.error("⚠️ ensureUser error:", error.message);
}

// Call whenever a PDF operation completes successfully
// Atomically increments both the user's count and the global count
async function incrementProcessed(userId) {
  const id = String(userId);
  const { error } = await supabase.rpc("increment_user_pdfs", { uid: id });
  if (error) console.error("⚠️ incrementProcessed error:", error.message);
}

async function getStats(userId) {
  const id = String(userId);

  const [usersCountRes, globalRes, yourRes] = await Promise.all([
    supabase.from("users").select("*", { count: "exact", head: true }),
    supabase.from("global_stats").select("total_pdfs_processed").eq("id", 1).single(),
    supabase.from("users").select("pdfs_processed").eq("id", id).single(),
  ]);

  if (usersCountRes.error) console.error("⚠️ getStats (users count):", usersCountRes.error.message);
  if (globalRes.error) console.error("⚠️ getStats (global):", globalRes.error.message);

  return {
    totalUsers: usersCountRes.count || 0,
    globalProcessed: globalRes.data ? globalRes.data.total_pdfs_processed : 0,
    yourProcessed: yourRes.data ? yourRes.data.pdfs_processed : 0,
  };
}

module.exports = { ensureUser, incrementProcessed, getStats };
