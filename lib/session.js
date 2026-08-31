// In-memory session store.
// Maps userId -> { filePath, fileName, fileId, timeoutHandle, awaiting, promptMessageId, chatId, menuMessageId, mergeStatusMsgIds }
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

function setPromptMessageId(userId, messageId) {
  const s = sessions.get(String(userId));
  if (s) s.promptMessageId = messageId;
}

// Track merge status messages (Added X files...) so we can delete them
function addMergeStatusMsgId(userId, messageId) {
  const s = sessions.get(String(userId));
  if (s) {
    if (!s.mergeStatusMsgIds) s.mergeStatusMsgIds = [];
    s.mergeStatusMsgIds.push(messageId);
  }
}

module.exports = {
  setSession,
  getSession,
  clearSession,
  setAwaiting,
  clearAwaiting,
  setPromptMessageId,
  addMergeStatusMsgId,
};
