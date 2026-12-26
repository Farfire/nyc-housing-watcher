import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { processPending } from "../src/processor.mjs";
import { formatAlert } from "../src/notify.mjs";
import { openStore } from "../src/store.mjs";

const WATCH_GROUPS = {
  "111@g.us": "Group A",
  "222@g.us": "Group B",
};

test("uses zero LLM calls when there are no pending messages", async () => {
  const store = openStore(":memory:");
  let llmCalls = 0;
  let alertCalls = 0;

  const stats = await processPending({
    store,
    watchGroups: WATCH_GROUPS,
    classify: async () => {
      llmCalls += 1;
      return [];
    },
    sendAlert: async () => {
      alertCalls += 1;
      return "ts";
    },
  });

  assert.equal(llmCalls, 0);
  assert.equal(alertCalls, 0);
  assert.deepEqual(stats, { classified: 0, matched: 0, notified: 0, markedRead: 0, errors: 0, capped: false });
  store.close();
});

test("classifies, notifies matching apartment (even without rent), skips non-matches, and deduplicates", async () => {
  const store = openStore(":memory:");
  assert.equal(
    store.enqueueMessage({
      id: "m1",
      groupJid: "111@g.us",
      groupName: "Group A",
      sender: "Alice",
      ts: 100,
      text: "Lease takeover 1BR full apartment in Williamsburg starting May 2027 for 6 months! DM for price.",
    }),
    true
  );
  // Duplicate ID must be ignored
  assert.equal(
    store.enqueueMessage({
      id: "m1",
      groupJid: "111@g.us",
      groupName: "Group A",
      sender: "Alice",
      ts: 100,
      text: "duplicate",
    }),
    false
  );
  store.enqueueMessage({
    id: "m2",
    groupJid: "222@g.us",
    groupName: "Group B",
    sender: "Bob",
    ts: 101,
    text: "Subletting my room with 2 roommates for 10 days while on vacation!",
  });

  const sent = [];
  const stats = await processPending({
    store,
    watchGroups: WATCH_GROUPS,
    classify: async (batch) =>
      batch.map((m) =>
        m.id === "m1"
          ? { id: "m1", match: true, rent: "N/A", size: "1B/1BA", dates: "May 2027 (6m)", neighborhood: "Williamsburg", summary: "Full 1BR lease takeover." }
          : { id: "m2", match: false, rent: "N/A", size: "1 room", dates: "10 days", neighborhood: "NYC", summary: "Short room sublet." }
      ),
    sendAlert: async (msg, info) => {
      sent.push({ id: msg.id, text: formatAlert(msg, info) });
      return "1700000000.000100";
    },
  });

  assert.equal(stats.classified, 2);
  assert.equal(stats.matched, 1);
  assert.equal(stats.notified, 1);
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /Group A/);
  assert.match(sent[0].text, /1 bed, 1 bath/);
  assert.equal(store.getUnclassified().length, 0);
  assert.equal(store.getUnsentMatches().length, 0);
  store.close();
});

test("retries a failed notification on next cycle without re-calling Gemini", async () => {
  const store = openStore(":memory:");
  store.enqueueMessage({
    id: "m1",
    groupJid: "111@g.us",
    groupName: "Group A",
    sender: "Clara",
    ts: 200,
    text: "Full 1BR in Brooklyn $3200/mo from April 2027, 6-month lease transfer.",
  });

  let llmCalls = 0;
  const classify = async (batch) => {
    llmCalls += 1;
    return batch.map((m) => ({
      id: m.id,
      match: true,
      rent: "$3,200/mo",
      dates: "April 2027, 6 months",
      neighborhood: "Brooklyn",
      summary: "Full 1BR lease transfer.",
    }));
  };

  // Cycle 1: sending fails
  const s1 = await processPending({
    store,
    watchGroups: WATCH_GROUPS,
    classify,
    sendAlert: async () => {
      throw new Error("HTTP 503");
    },
  });
  assert.equal(llmCalls, 1);
  assert.equal(s1.notified, 0);
  assert.equal(s1.errors, 1);
  assert.equal(store.getUnsentMatches().length, 1);

  // Cycle 2: sending recovers; Gemini must NOT be called again
  const s2 = await processPending({
    store,
    watchGroups: WATCH_GROUPS,
    classify,
    sendAlert: async () => "1700000000.000200",
  });
  assert.equal(llmCalls, 1);
  assert.equal(s2.notified, 1);
  assert.equal(s2.errors, 0);
  assert.equal(store.getUnsentMatches().length, 0);
  store.close();
});

test("catches up automatically after a Gemini outage", async () => {
  const store = openStore(":memory:");
  store.enqueueMessage({
    id: "m1",
    groupJid: "111@g.us",
    groupName: "Group A",
    sender: "Dan",
    ts: 300,
    text: "Full 1BR in Midtown East, May-Nov 2027, $3500/mo.",
  });

  // Cycle 1: Gemini down
  const s1 = await processPending({
    store,
    watchGroups: WATCH_GROUPS,
    classify: async () => {
      throw new Error("Gemini 503");
    },
    sendAlert: async () => "ts",
  });
  assert.equal(s1.errors, 1);
  assert.equal(store.getUnclassified().length, 1);

  // Cycle 2: Gemini back up
  const s2 = await processPending({
    store,
    watchGroups: WATCH_GROUPS,
    classify: async (batch) =>
      batch.map((m) => ({
        id: m.id,
        match: true,
        rent: "$3,500/mo",
        dates: "May-Nov 2027",
        neighborhood: "Midtown East",
        summary: "Full 1BR for 6 months.",
      })),
    sendAlert: async () => "1700000000.000300",
  });
  assert.equal(s2.classified, 1);
  assert.equal(s2.notified, 1);
  assert.equal(store.getUnclassified().length, 0);
  store.close();
});

test("merges cross-posts within one batch with bulleted groups and tags later similar posts as Repost", async () => {
  const store = openStore(":memory:");
  const listing = "Furnished studio available in Midtown West starting May 2027 for 6 months, $2800/mo.";
  store.enqueueMessage({ id: "c1", groupJid: "111@g.us", groupName: "Group A", sender: "Unknown", senderPhone: "19175551234", ts: 400, text: listing });
  store.enqueueMessage({ id: "c2", groupJid: "222@g.us", groupName: "Group B", sender: "Unknown", senderPhone: "19175551234", ts: 401, text: listing });

  const sent = [];
  const classify = async (batch) =>
    batch.map((m) => ({
      id: m.id,
      match: true,
      rent: "$2,800/mo",
      size: "Studio",
      dates: "May 10, 2027",
      neighborhood: "Midtown West",
      summary: "Furnished studio available in Midtown West.",
    }));

  // Cycle 1: 2 cross-posts -> 1 merged notification naming the first group, exact date, no phone link or Unknown
  const s1 = await processPending({
    store,
    watchGroups: WATCH_GROUPS,
    classify,
    sendAlert: async (msg, info, opts) => {
      sent.push(formatAlert(msg, info, opts));
      return "1700000000.000400";
    },
  });
  assert.equal(s1.notified, 1);
  assert.equal(sent.length, 1);
  assert.doesNotMatch(sent[0], /Unknown/);
  assert.doesNotMatch(sent[0], /wa\.me/);
  assert.equal(sent[0], "Studio in Midtown West, $2,800/mo\nMay 10, 2027. Furnished studio available in Midtown West.\nIn Group A");
  assert.doesNotMatch(sent[0], /Again/);

  // Cycle 2: later very similar repost -> sends again tagged Repost
  store.enqueueMessage({
    id: "c3",
    groupJid: "111@g.us",
    groupName: "Group A",
    sender: "Emma",
    ts: 400 + 3 * 86_400,
    text: "Furnished studio available in Midtown West starting May 2027 for 6 months, $2800/mo! Still available.",
  });
  const s2 = await processPending({
    store,
    watchGroups: WATCH_GROUPS,
    classify,
    sendAlert: async (msg, info, opts) => {
      sent.push(formatAlert(msg, info, opts));
      return "1700000000.000500";
    },
  });
  assert.equal(s2.notified, 1);
  assert.equal(sent.length, 2);
  assert.equal(sent[1], "Again: Studio in Midtown West, $2,800/mo\nMay 10, 2027. Furnished studio available in Midtown West.\nPosted 2 times since Dec 31\nEmma in Group A");
  store.close();
});

test("enforces daily LLM call cap and stops retrying poison messages after maxAttempts", async () => {
  const store = openStore(":memory:");
  store.enqueueMessage({ id: "p1", groupJid: "111@g.us", groupName: "Group A", sender: "A", ts: 1, text: "Full 1BR May 2027" });
  store.enqueueMessage({ id: "p2", groupJid: "111@g.us", groupName: "Group A", sender: "B", ts: 2, text: "Full 2BR June 2027" });

  let llmCalls = 0;
  const warnings = [];
  const s1 = await processPending({
    store,
    watchGroups: WATCH_GROUPS,
    maxLlmCallsPerDay: 0,
    classify: async () => {
      llmCalls += 1;
      return [];
    },
    sendAlert: async () => "ts",
    sendNotice: async (t) => warnings.push(t),
  });
  assert.equal(llmCalls, 0);
  assert.equal(s1.capped, true);
  assert.equal(warnings.length, 1);

  // Second run same day does not spam the cap warning
  await processPending({
    store,
    watchGroups: WATCH_GROUPS,
    maxLlmCallsPerDay: 0,
    classify: async () => [],
    sendAlert: async () => "ts",
    sendNotice: async (t) => warnings.push(t),
  });
  assert.equal(warnings.length, 1);

  // Poison message stops retrying after maxAttempts=2
  for (let i = 0; i < 2; i++) {
    await processPending({
      store,
      watchGroups: WATCH_GROUPS,
      maxAttempts: 2,
      classify: async () => {
        throw new Error("bad");
      },
      sendAlert: async () => "ts",
    });
  }
  assert.equal(store.getUnclassified(50, 2).length, 0);
  store.close();
});

test("marks only skipped messages as read, notifies deals with 🏷️, and logs every decision", async () => {
  const store = openStore(":memory:");
  store.enqueueMessage({
    id: "d1",
    groupJid: "111@g.us",
    groupName: "Group A",
    sender: "Lea",
    msgKey: { remoteJid: "111@g.us", id: "d1" },
    ts: 500,
    text: "Selling 2 Knicks tickets for Friday night, $90 each!",
  });
  store.enqueueMessage({
    id: "s1",
    groupJid: "222@g.us",
    groupName: "Group B",
    sender: "Tom",
    msgKey: { remoteJid: "222@g.us", id: "s1" },
    ts: 501,
    text: "Anyone know a good dentist in Brooklyn?",
  });

  const marked = [];
  const sent = [];
  const decisions = [];

  const stats = await processPending({
    store,
    watchGroups: WATCH_GROUPS,
    classify: async () => [
      { id: "d1", match: true, category: "deal", rent: "$90", size: "Tickets", dates: "Friday night", neighborhood: "NYC", summary: "Selling 2 Knicks tickets for $90 each." },
      { id: "s1", match: false, category: "skip", rent: "N/A", size: "N/A", dates: "N/A", neighborhood: "Brooklyn", summary: "Asking for dentist recommendation." },
    ],
    sendAlert: async (msg, info, opts) => {
      sent.push(formatAlert(msg, info, opts));
      return "1700000000.000900";
    },
    markRead: async (keys) => {
      for (const key of Array.isArray(keys) ? keys : [keys]) marked.push(key.id);
    },
    onDecision: (d) => decisions.push(d),
  });

  assert.equal(stats.notified, 1);
  assert.equal(stats.markedRead, 1);
  assert.deepEqual(marked, ["s1"]);
  assert.match(sent[0], /^Tickets in NYC, \$90 🏷️\n/);
  assert.equal(decisions.length, 3);
  assert.equal(decisions.find((d) => d.id === "s1").marked_read, true);
  assert.equal(decisions.find((d) => d.decision === "notified").alert_ts, "1700000000.000900");
  assert.equal(decisions.find((d) => d.decision === "notified").marked_read, false);
  store.close();
});

test("marks every skipped message in a batch read but leaves matches unread (e.g. photo album + text)", async () => {
  const store = openStore(":memory:");
  store.enqueueMessage({
    id: "hit",
    groupJid: "111@g.us",
    groupName: "Group A",
    sender: "Ann",
    msgKey: { remoteJid: "111@g.us", id: "hit" },
    ts: 600,
    text: "Full 1BR lease takeover in LIC from May 2027, 7 months, $3100.",
  });
  for (const id of ["img1", "img2", "img3"]) {
    store.enqueueMessage({
      id,
      groupJid: "111@g.us",
      groupName: "Group A",
      sender: "Ann",
      msgKey: { remoteJid: "111@g.us", id },
      ts: 601,
      text: "(image)",
    });
  }

  const marked = [];
  const stats = await processPending({
    store,
    watchGroups: WATCH_GROUPS,
    classify: async (batch) =>
      batch.map((m) =>
        m.id === "hit"
          ? { id: "hit", match: true, category: "housing", rent: "$3,100", size: "1B/1BA", dates: "May 2027", neighborhood: "LIC", summary: "Full 1BR lease takeover." }
          : { id: m.id, match: false, category: "skip", rent: "N/A", size: "N/A", dates: "N/A", neighborhood: "NYC", summary: "Photo attachment." }
      ),
    sendAlert: async () => "ts-album",
    markRead: async (keys) => {
      for (const key of keys) marked.push(key.id);
    },
  });

  assert.equal(stats.matched, 1);
  assert.equal(stats.markedRead, 3);
  assert.deepEqual(marked.sort(), ["img1", "img2", "img3"]);
  assert.ok(!marked.includes("hit"));
  store.close();
});

test("a notification names the person, the exact group, the missing details and what is unclear", () => {
  const msg = { sender: "Ana", group_name: "Group A" };
  const info = { category: "housing", rent: "$3,000", size: "1B/N/A", dates: "N/A", neighborhood: "Astoria", unclear: "Bathrooms not stated", summary: "Furnished, 12-month lease." };
  assert.equal(
    formatAlert(msg, info, { groups: ["Group A", "Group B", "Group C"] }),
    "1 bed in Astoria, $3,000\nNo dates given. Furnished, 12-month lease.\n❓ Bathrooms not stated\nAna in Group A"
  );
  for (const sender of ["123@lid", "+19175551234", "Unknown", null]) assert.match(formatAlert({ ...msg, sender }, info), /\nIn Group A$/);
});

test("an older database keeps its alerts when the columns are renamed", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "store-")), "old.db");
  const old = openStore(file);
  old.db.exec(`
    ALTER TABLE messages RENAME COLUMN alert_ts TO slack_ts;
    ALTER TABLE daily_usage RENAME COLUMN alerts_sent TO slack_alerts;
    INSERT INTO daily_usage (day, slack_alerts) VALUES ('2026-12-25', 3);
    INSERT INTO messages (id, group_jid, group_name, sender, ts, text, status, is_match, slack_ts, updated_at)
      VALUES ('sent', 'g', 'G', 's', 1, 't', 'notified', 1, '17', 1), ('failed', 'g', 'G', 's', 2, 't', 'slack_failed', 1, NULL, 1);
  `);
  old.close();
  for (let i = 0; i < 2; i++) {
    const store = openStore(file);
    assert.equal(store.getDailyUsage("2026-12-25").alerts_sent, 3);
    assert.deepEqual(store.getUnsentMatches().map((m) => m.id), ["failed"]);
    store.close();
  }
});
