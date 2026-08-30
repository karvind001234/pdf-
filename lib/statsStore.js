const supabase = require("./supabaseClient");

// Returns true if user is newly created (for new user notification)
async function ensureUser(userId) {
  const id = String(userId);

  // Check if user already exists
  const { data: existing } = await supabase
    .from("users")
    .select("id")
    .eq("id", id)
    .single();

  if (existing) return false; // already exists

  // Insert new user
  const { error } = await supabase
    .from("users")
    .insert({ id, pdfs_processed: 0 });

  if (error && error.code !== "23505") {
    console.error("⚠️ ensureUser error:", error.message);
    return false;
  }

  return true; // newly created
}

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

  return {
    totalUsers: usersCountRes.count || 0,
    globalProcessed: globalRes.data ? globalRes.data.total_pdfs_processed : 0,
    yourProcessed: yourRes.data ? yourRes.data.pdfs_processed : 0,
  };
}

module.exports = { ensureUser, incrementProcessed, getStats };
