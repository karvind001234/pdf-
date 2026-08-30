// Simple in-memory session store.
// Maps userId -> { filePath, fileName, fileId, timeoutHandle, awaiting, promptMessageId, chatId, menuMessageId }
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

function setAwaiting(userId, awaitingType) {
  const s = sessions.get(String(userId));
  if (s) s.awaiting = awaitingType;
}

function clearAwaiting(userId) {
  const s = sessions.get(String(userId));
  if (s) {
    s.awaiting = null;
    s.promptMessageId = null;
  }
}

// Save the bot's prompt message id so we can delete it later
function setPromptMessageId(userId, messageId) {
  const s = sessions.get(String(userId));
  if (s) s.promptMessageId = messageId;
}

module.exports = {
  setSession,
  getSession,
  clearSession,
  setAwaiting,
  clearAwaiting,
  setPromptMessageId,
};
