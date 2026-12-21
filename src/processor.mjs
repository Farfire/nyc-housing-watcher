const BATCH_SIZE = 20;

async function markSkippedKeysInBatch(batchMsgs, resultsById, markRead, stats) {
  if (!markRead) return;
  const skippedKeys = [];
  for (const msg of batchMsgs) {
    const r = resultsById.get(msg.id);
    if (!r || r.match || !msg.msg_key_json) continue;
    skippedKeys.push(JSON.parse(msg.msg_key_json));
  }
  if (!skippedKeys.length) return;
  try {
    await markRead(skippedKeys);
    stats.markedRead += skippedKeys.length;
  } catch {}
}

function tokenSet(text) {
  return new Set(
    String(text || "")
      .toLowerCase()
      .replace(/https?:\/\/\S+/g, "")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim()
      .split(/\s+/)
      .filter((w) => w.length > 1)
  );
}

export function isSimilarText(a, b, threshold = 0.75) {
  const sa = tokenSet(a);
  const sb = tokenSet(b);
  if (!sa.size || !sb.size) return false;
  let inter = 0;
  for (const w of sa) if (sb.has(w)) inter += 1;
  return inter / (sa.size + sb.size - inter) >= threshold;
}

export async function processPending({
  store,
  watchGroups,
  classify,
  sendSlack,
  sendRawSlack,
  markRead,
  onDecision,
  maxLlmCallsPerDay = 60,
  maxSlackAlertsPerDay = 40,
  maxAttempts = 5,
}) {
  const stats = { classified: 0, matched: 0, notified: 0, markedRead: 0, errors: 0, capped: false };
  const today = new Date().toISOString().slice(0, 10);
  const log = (entry) => onDecision?.({ at: new Date().toISOString(), ...entry });

  async function tripCap(reason) {
    stats.capped = true;
    log({ decision: "capped", reason });
    const u = store.getDailyUsage(today);
    if (!u.cap_notified && sendRawSlack) {
      try {
        await sendRawSlack(`⚠️ *NYC Housing Watcher safety cap reached* (${reason}). Paused until tomorrow UTC.`);
        store.markCapNotified(today);
      } catch {}
    }
  }

  // 1) Classify any pending or previously failed messages in batches (0 LLM tokens when empty)
  while (true) {
    const batch = store.getUnclassified(BATCH_SIZE, maxAttempts);
    if (!batch.length) break;

    if (store.getDailyUsage(today).llm_calls >= maxLlmCallsPerDay) {
      await tripCap(`${maxLlmCallsPerDay} Gemini calls today`);
      break;
    }

    let results;
    try {
      store.recordLlmCall(today);
      results = await classify(batch);
    } catch (err) {
      for (const msg of batch) {
        store.markFailed(msg.id, "classify_failed", err);
        log({ id: msg.id, group: msg.group_name, decision: "classify_failed", error: String(err) });
      }
      stats.errors += batch.length;
      break;
    }

    const byId = new Map(results.map((r) => [r.id, r]));
    await markSkippedKeysInBatch(batch, byId, markRead, stats);

    for (const msg of batch) {
      const r = byId.get(msg.id);
      if (!r) {
        store.markFailed(msg.id, "classify_failed", "missing from classifier output");
        log({ id: msg.id, group: msg.group_name, decision: "classify_failed", error: "missing from classifier output" });
        stats.errors += 1;
        continue;
      }
      stats.classified += 1;
      if (r.match) {
        // Matched -> never mark as read; leave unread in WhatsApp and queue for Slack delivery.
        store.markMatched(msg.id, r);
        stats.matched += 1;
        log({
          id: msg.id,
          group: msg.group_name,
          category: r.category || "housing",
          decision: "matched",
          marked_read: false,
          reason: r.summary,
          snippet: msg.text.slice(0, 120),
        });
      } else {
        store.markSkipped(msg.id);
        log({
          id: msg.id,
          group: msg.group_name,
          category: r.category || "skip",
          decision: "skipped",
          marked_read: Boolean(msg.msg_key_json && markRead),
          reason: r.summary,
          snippet: msg.text.slice(0, 120),
        });
      }
    }
  }

  // 2) Merge cross-posts within the current unsent batch, and flag later reposts with 🔁
  const unsent = store.getUnsentMatches(50, maxAttempts);
  if (unsent.length) {
    const priorNotified = store.getRecentNotified(200);
    const clusters = [];
    for (const msg of unsent) {
      const existing = clusters.find((c) => isSimilarText(c.lead.text, msg.text));
      if (existing) {
        existing.msgs.push(msg);
      } else {
        clusters.push({ lead: msg, msgs: [msg] });
      }
    }

    for (const cluster of clusters) {
      if (store.getDailyUsage(today).slack_alerts >= maxSlackAlertsPerDay) {
        await tripCap(`${maxSlackAlertsPerDay} Slack alerts today`);
        break;
      }
      const lead = cluster.lead;
      const info = JSON.parse(lead.match_json || "{}");
      const groups = [...new Set(cluster.msgs.map((m) => m.group_name))];
      const isRepost = priorNotified.some((p) => isSimilarText(p.text, lead.text));
      try {
        const slackTs = await sendSlack(lead, info, { groups, isRepost });
        store.recordSlackAlert(today);
        for (const m of cluster.msgs) store.markNotified(m.id, slackTs);
        stats.notified += 1;
        log({
          ids: cluster.msgs.map((m) => m.id),
          groups,
          category: info.category || "housing",
          decision: "notified",
          repost: isRepost,
          marked_read: false,
          slack_ts: slackTs,
          summary: info.summary,
        });
      } catch (err) {
        for (const m of cluster.msgs) store.markFailed(m.id, "slack_failed", err);
        stats.errors += cluster.msgs.length;
        log({
          ids: cluster.msgs.map((m) => m.id),
          groups,
          category: info.category || "housing",
          decision: "slack_failed",
          marked_read: false,
          error: String(err),
          summary: info.summary,
        });
      }
    }
  }

  store.touchWatermarks(watchGroups);
  return stats;
}
