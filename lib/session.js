// Simple in-memory session store.
// Maps userId -> { filePath, fileName, fileId, timeoutHandle, awaiting }
const sessions = new Map();

function setSession(userId, data) {
  const existing = sessions.get(String(userId)) || {};
  sessions.set(String(userId), { ...existing, ...data });
}

function getSession(userId) {
  return sessions.get(String(userId));
}

function clearSession(userId) {
  sessions.delete(String(userId));
}

// Mark that we're waiting for a text reply from the user for a specific action
function setAwaiting(userId, awaitingType) {
  const s = sessions.get(String(userId));
  if (s) s.awaiting = awaitingType;
}

function clearAwaiting(userId) {
  const s = sessions.get(String(userId));
  if (s) s.awaiting = null;
}

module.exports = {
  setSession,
  getSession,
  clearSession,
  setAwaiting,
  clearAwaiting,
};
