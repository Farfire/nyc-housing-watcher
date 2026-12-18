const BATCH_SIZE = 20;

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
  maxLlmCallsPerDay = 60,
  maxSlackAlertsPerDay = 40,
  maxAttempts = 5,
}) {
  const stats = { classified: 0, matched: 0, notified: 0, retriedSlack: 0, errors: 0, capped: false };
  const today = new Date().toISOString().slice(0, 10);

  async function tripCap(reason) {
    stats.capped = true;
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
      for (const msg of batch) store.markFailed(msg.id, "classify_failed", err);
      stats.errors += batch.length;
      break;
    }

    const byId = new Map(results.map((r) => [r.id, r]));
    for (const msg of batch) {
      const r = byId.get(msg.id);
      if (!r) {
        store.markFailed(msg.id, "classify_failed", "missing from classifier output");
        stats.errors += 1;
        continue;
      }
      stats.classified += 1;
      if (r.match) {
        store.markMatched(msg.id, r);
        stats.matched += 1;
      } else {
        store.markSkipped(msg.id);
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
      } catch (err) {
        for (const m of cluster.msgs) store.markFailed(m.id, "slack_failed", err);
        stats.errors += cluster.msgs.length;
      }
    }
  }

  store.touchWatermarks(watchGroups);
  return stats;
}
