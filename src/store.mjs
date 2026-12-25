import { DatabaseSync } from "node:sqlite";

export function openStore(dbPath) {
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      group_jid TEXT NOT NULL,
      group_name TEXT NOT NULL,
      sender TEXT NOT NULL,
      sender_phone TEXT,
      msg_key_json TEXT,
      ts INTEGER NOT NULL,
      text TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      is_match INTEGER DEFAULT 0,
      match_json TEXT,
      slack_ts TEXT, -- when the alert was sent; the slack_ names date from the Slack version
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_messages_status ON messages(status, ts);

    CREATE TABLE IF NOT EXISTS watermarks (
      group_jid TEXT PRIMARY KEY,
      group_name TEXT NOT NULL,
      last_msg_ts INTEGER NOT NULL DEFAULT 0,
      last_checked_at INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS daily_usage (
      day TEXT PRIMARY KEY,
      llm_calls INTEGER NOT NULL DEFAULT 0,
      slack_alerts INTEGER NOT NULL DEFAULT 0,
      cap_notified INTEGER NOT NULL DEFAULT 0
    );
  `);

  // Safe migrations for existing SQLite volumes.
  for (const col of ["sender_phone TEXT", "msg_key_json TEXT", "image_b64 TEXT"]) {
    try {
      db.exec(`ALTER TABLE messages ADD COLUMN ${col}`);
    } catch {}
  }

  const insertMsg = db.prepare(`
    INSERT OR IGNORE INTO messages (id, group_jid, group_name, sender, sender_phone, msg_key_json, ts, text, image_b64, status, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
  `);
  const upsertWmOnMsg = db.prepare(`
    INSERT INTO watermarks (group_jid, group_name, last_msg_ts, last_checked_at)
    VALUES (?, ?, ?, 0)
    ON CONFLICT(group_jid) DO UPDATE SET
      group_name = excluded.group_name,
      last_msg_ts = MAX(watermarks.last_msg_ts, excluded.last_msg_ts)
  `);
  const touchWm = db.prepare(`
    INSERT INTO watermarks (group_jid, group_name, last_msg_ts, last_checked_at)
    VALUES (?, ?, 0, ?)
    ON CONFLICT(group_jid) DO UPDATE SET
      group_name = excluded.group_name,
      last_checked_at = excluded.last_checked_at
  `);
  const selectUnclassified = db.prepare(`
    SELECT id, group_jid, group_name, sender, sender_phone, msg_key_json, ts, text, image_b64
    FROM messages
    WHERE status IN ('pending', 'classify_failed') AND attempts < ?
    ORDER BY ts ASC
    LIMIT ?
  `);
  const selectUnsentMatches = db.prepare(`
    SELECT id, group_jid, group_name, sender, sender_phone, msg_key_json, ts, text, match_json
    FROM messages
    WHERE is_match = 1 AND (slack_ts IS NULL OR status = 'slack_failed') AND attempts < ?
    ORDER BY ts ASC
    LIMIT ?
  `);
  // shortcut: compares against the full history in memory, add a time limit past ~50k messages.
  const selectHistory = db.prepare(`SELECT id, ts, text, match_json FROM messages ORDER BY ts ASC`);
  const getDaily = db.prepare(`SELECT llm_calls, slack_alerts, cap_notified FROM daily_usage WHERE day = ?`);
  const incLlm = db.prepare(`
    INSERT INTO daily_usage (day, llm_calls) VALUES (?, 1)
    ON CONFLICT(day) DO UPDATE SET llm_calls = llm_calls + 1
  `);
  const incSlack = db.prepare(`
    INSERT INTO daily_usage (day, slack_alerts) VALUES (?, 1)
    ON CONFLICT(day) DO UPDATE SET slack_alerts = slack_alerts + 1
  `);
  const setCapNotified = db.prepare(`
    INSERT INTO daily_usage (day, cap_notified) VALUES (?, 1)
    ON CONFLICT(day) DO UPDATE SET cap_notified = 1
  `);
  const updateSkipped = db.prepare(`
    UPDATE messages SET status = 'skipped', is_match = 0, last_error = NULL, image_b64 = NULL, updated_at = ?
    WHERE id = ?
  `);
  const updateMatchedPendingSlack = db.prepare(`
    UPDATE messages SET status = 'slack_failed', is_match = 1, match_json = ?, image_b64 = NULL, updated_at = ?
    WHERE id = ?
  `);
  const updateNotified = db.prepare(`
    UPDATE messages SET status = 'notified', is_match = 1, slack_ts = ?, last_error = NULL, updated_at = ?
    WHERE id = ?
  `);
  const updateError = db.prepare(`
    UPDATE messages SET status = ?, attempts = attempts + 1, last_error = ?, updated_at = ?
    WHERE id = ?
  `);

  return {
    db,
    enqueueMessage({ id, groupJid, groupName, sender, senderPhone = null, msgKey = null, ts, text, imageB64 = null }) {
      const now = Date.now();
      const keyJson = msgKey ? JSON.stringify(msgKey) : null;
      const info = insertMsg.run(id, groupJid, groupName, sender, senderPhone, keyJson, ts, text, imageB64, now);
      upsertWmOnMsg.run(groupJid, groupName, ts);
      return info.changes > 0;
    },
    getUnclassified(limit = 50, maxAttempts = 5) {
      return selectUnclassified.all(maxAttempts, limit);
    },
    getUnsentMatches(limit = 50, maxAttempts = 5) {
      return selectUnsentMatches.all(maxAttempts, limit);
    },
    getHistory() {
      return selectHistory.all();
    },
    getDailyUsage(day = new Date().toISOString().slice(0, 10)) {
      return getDaily.get(day) || { llm_calls: 0, slack_alerts: 0, cap_notified: 0 };
    },
    recordLlmCall(day = new Date().toISOString().slice(0, 10)) {
      incLlm.run(day);
    },
    recordSlackAlert(day = new Date().toISOString().slice(0, 10)) {
      incSlack.run(day);
    },
    markCapNotified(day = new Date().toISOString().slice(0, 10)) {
      setCapNotified.run(day);
    },
    markSkipped(id) {
      updateSkipped.run(Date.now(), id);
    },
    markMatched(id, matchObj) {
      updateMatchedPendingSlack.run(JSON.stringify(matchObj), Date.now(), id);
    },
    markNotified(id, slackTs) {
      updateNotified.run(slackTs, Date.now(), id);
    },
    markFailed(id, status, err) {
      updateError.run(status, String(err).slice(0, 500), Date.now(), id);
    },
    touchWatermarks(watchGroups) {
      const now = Date.now();
      for (const [jid, name] of Object.entries(watchGroups)) {
        touchWm.run(jid, name, now);
      }
    },
    close() {
      db.close();
    },
  };
}
