const BATCH_SIZE = 20;

export async function processPending({ store, watchGroups, classify, sendSlack }) {
  const stats = { classified: 0, matched: 0, notified: 0, retriedSlack: 0, errors: 0 };

  // 1) Classify any pending or previously failed messages in batches (0 LLM tokens when empty)
  while (true) {
    const batch = store.getUnclassified(BATCH_SIZE);
    if (!batch.length) break;

    let results;
    try {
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

  // 2) Deliver all matched messages that lack a verified Slack delivery timestamp
  const unsent = store.getUnsentMatches(50);
  for (const msg of unsent) {
    const info = JSON.parse(msg.match_json || "{}");
    try {
      const slackTs = await sendSlack(msg, info);
      store.markNotified(msg.id, slackTs);
      stats.notified += 1;
    } catch (err) {
      store.markFailed(msg.id, "slack_failed", err);
      stats.errors += 1;
    }
  }

  store.touchWatermarks(watchGroups);
  return stats;
}
