/**
 * Customer-style flows: several inbound messages at once (text + fake photos),
 * then assert read receipts and Slack match the rules Fabian expects on his phone.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { classifyBatch } from "../src/classifier.mjs";
import { addCommunityGroups } from "../src/groups.mjs";
import { processPending } from "../src/processor.mjs";
import { formatSlackAlert } from "../src/slack.mjs";
import { openStore } from "../src/store.mjs";

const WATCH = { "120363111111111111@g.us": "NY HOUSING 2026" };

// Minimal valid JPEG (1×1), stand-in for listing photos — no network, no secrets.
const FAKE_JPEG_B64 =
  "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDAREAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AL+AAf/Z";

function key(id) {
  return { remoteJid: "120363111111111111@g.us", id, fromMe: false };
}

function enqueueBurst(store) {
  store.enqueueMessage({
    id: "offer-text",
    groupJid: "120363111111111111@g.us",
    groupName: "NY HOUSING 2026",
    sender: "Lister",
    msgKey: key("offer-text"),
    ts: 1_700_000_100,
    text: "Lease takeover 1BR Chelsea May–Nov 2027, full apartment, $3400.",
  });
  for (const id of ["pic-a", "pic-b", "pic-c"]) {
    store.enqueueMessage({
      id,
      groupJid: "120363111111111111@g.us",
      groupName: "NY HOUSING 2026",
      sender: "Lister",
      msgKey: key(id),
      ts: 1_700_000_101,
      text: "(image)",
      imageB64: FAKE_JPEG_B64,
    });
  }
  store.enqueueMessage({
    id: "noise-1",
    groupJid: "120363111111111111@g.us",
    groupName: "NY HOUSING 2026",
    sender: "Someone",
    msgKey: key("noise-1"),
    ts: 1_700_000_102,
    text: "Anyone know a good ramen place?",
  });
  store.enqueueMessage({
    id: "noise-vid",
    groupJid: "120363111111111111@g.us",
    groupName: "NY HOUSING 2026",
    sender: "Someone",
    msgKey: key("noise-vid"),
    ts: 1_700_000_103,
    text: "(video)",
  });
}

test("customer burst: only the housing offer stays unread; photos + chatter marked read", async () => {
  const store = openStore(":memory:");
  enqueueBurst(store);

  const readIds = [];
  const slackBodies = [];

  const stats = await processPending({
    store,
    watchGroups: WATCH,
    classify: async (batch) =>
      batch.map((m) => {
        if (m.id === "offer-text") {
          return {
            id: m.id,
            match: true,
            category: "housing",
            rent: "$3,400",
            size: "1B/1BA",
            dates: "May–Nov 2027",
            neighborhood: "Chelsea",
            summary: "Full 1BR lease takeover Chelsea.",
          };
        }
        return {
          id: m.id,
          match: false,
          category: "skip",
          rent: "N/A",
          size: "N/A",
          dates: "N/A",
          neighborhood: "NYC",
          summary: "Not a spring 2027 housing offer.",
        };
      }),
    sendSlack: async (msg, info) => {
      slackBodies.push({ id: msg.id, info });
      return "1700000000.customer1";
    },
    markRead: async (keys) => {
      for (const k of keys) readIds.push(k.id);
    },
  });

  assert.equal(stats.classified, 6);
  assert.equal(stats.matched, 1);
  assert.equal(stats.notified, 1);
  assert.equal(stats.markedRead, 5);
  assert.ok(!readIds.includes("offer-text"));
  assert.deepEqual(
    [...readIds].sort(),
    ["noise-1", "noise-vid", "pic-a", "pic-b", "pic-c"].sort()
  );
  assert.equal(slackBodies.length, 1);
  assert.equal(slackBodies[0].id, "offer-text");
  store.close();
});

test("customer burst: all irrelevant → every message marked read, no Slack", async () => {
  const store = openStore(":memory:");
  for (const id of ["img-only-1", "img-only-2"]) {
    store.enqueueMessage({
      id,
      groupJid: "120363111111111111@g.us",
      groupName: "NY HOUSING 2026",
      sender: "Spam",
      msgKey: key(id),
      ts: 1_700_000_200,
      text: "(image)",
      imageB64: FAKE_JPEG_B64,
    });
  }

  const readIds = [];
  const stats = await processPending({
    store,
    watchGroups: WATCH,
    classify: async (batch) =>
      batch.map((m) => ({
        id: m.id,
        match: false,
        category: "skip",
        rent: "N/A",
        size: "N/A",
        dates: "N/A",
        neighborhood: "NYC",
        summary: "Skip.",
      })),
    sendSlack: async () => {
      throw new Error("should not notify");
    },
    markRead: async (keys) => {
      for (const k of keys) readIds.push(k.id);
    },
  });

  assert.equal(stats.classified, 2);
  assert.equal(stats.matched, 0);
  assert.equal(stats.notified, 0);
  assert.equal(stats.markedRead, 2);
  assert.deepEqual(readIds.sort(), ["img-only-1", "img-only-2"]);
  store.close();
});

test("customer classifier path sends fake image bytes to Gemini payload (mocked HTTP)", async () => {
  let capturedBody;
  const messages = [
    {
      id: "z1",
      group_name: "NY HOUSING 2026",
      sender: "A",
      text: "(image)",
      image_b64: FAKE_JPEG_B64,
    },
  ];

  await classifyBatch(messages, {
    apiKey: "test-key",
    model: "gemini-test",
    fetchImpl: async (_url, init) => {
      capturedBody = JSON.parse(init.body);
      return {
        ok: true,
        async json() {
          return {
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify([
                        {
                          id: "z1",
                          match: false,
                          category: "skip",
                          rent: "N/A",
                          size: "N/A",
                          dates: "N/A",
                          neighborhood: "NYC",
                          summary: "Image not a listing.",
                        },
                      ]),
                    },
                  ],
                },
              },
            ],
          };
        },
      };
    },
  });

  const parts = capturedBody.contents[0].parts;
  assert.ok(parts.some((p) => p.text?.includes("has_image")));
  assert.ok(parts.some((p) => p.inlineData?.data === FAKE_JPEG_B64));
});

test("customer burst across a newly joined community group: event alerts once, album photos and chatter marked read", async () => {
  const watch = { "111@g.us": "Known" };
  const joined = [
    { id: "111@g.us", subject: "Renamed", linkedParent: "900@g.us" },
    { id: "222@g.us", subject: "Events", linkedParent: "900@g.us" },
    { id: "333@g.us", subject: "NYC", linkedParent: "900@g.us", isCommunityAnnounce: true },
    { id: "444@g.us", subject: "Other city", linkedParent: "901@g.us" },
    { id: "900@g.us", subject: "NYC", isCommunity: true },
  ];
  assert.deepEqual(addCommunityGroups(watch, ["900@g.us"], joined), ["Events", "NYC Announcements"]);
  assert.deepEqual(watch, { "111@g.us": "Known", "222@g.us": "Events", "333@g.us": "NYC Announcements" });
  assert.deepEqual(addCommunityGroups(watch, ["900@g.us"], joined), []);

  const store = openStore(":memory:");
  const texts = { ev: "Rooftop party Friday 9 PM in Bushwick, free entry!", p1: "(image)", p2: "(image)", chat: "Anyone out tonight?" };
  for (const [id, text] of Object.entries(texts)) {
    store.enqueueMessage({
      id, groupJid: "222@g.us", groupName: watch["222@g.us"], sender: "Host",
      msgKey: { remoteJid: "222@g.us", id }, ts: 1_700_000_300, text,
      imageB64: text === "(image)" ? FAKE_JPEG_B64 : null,
    });
  }
  const read = [];
  const sent = [];
  await processPending({
    store,
    watchGroups: watch,
    classify: async (batch) => batch.map((m) => ({
      id: m.id, match: m.id === "ev", category: m.id === "ev" ? "event" : "skip",
      rent: "Free", size: "Party", dates: "Friday 9 PM", neighborhood: "Bushwick", summary: "Rooftop party.",
    })),
    sendSlack: async (msg, info, opts) => {
      sent.push(formatSlackAlert(msg, info, opts));
      return "1700000000.event";
    },
    markRead: async (keys) => read.push(...keys.map((k) => k.id)),
  });
  assert.deepEqual(sent, ["🎉 *Free · Party · Bushwick*\n*Date:* Friday 9 PM\nRooftop party.\n*By:* Host\n*Group:* Events"]);
  assert.deepEqual(read.sort(), ["chat", "p1", "p2"]);
  store.close();
});
