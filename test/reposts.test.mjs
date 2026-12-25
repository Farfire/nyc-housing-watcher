import assert from "node:assert/strict";
import test from "node:test";
import { processPending } from "../src/processor.mjs";
import { formatAlert } from "../src/notify.mjs";
import { openStore } from "../src/store.mjs";

const DAY = 86_400;
const T0 = 1_790_000_000;
const adText = (area, beds, price) =>
  `Insta @agency\n📍 ${area}\n✨ ${beds} chambres\n🛁 1 salle de bain\n🧺 Laundry\n💰 ${price} $ / mois\n🛍️ proche des commerces, cafés, restaurants et supermarchés\n🏙️ quartier vivant, résidentiel et bien desservi`;

/** Runs one cycle per batch of posts and returns the notifications. */
async function run(batches) {
  const store = openStore(":memory:");
  const sent = [];
  for (const batch of batches) {
    const byId = new Map(batch.map((p) => [p.id, p]));
    for (const p of batch) {
      store.enqueueMessage({ id: p.id, groupJid: "1@g.us", groupName: p.group || "Group A", sender: "Ana", ts: p.ts, text: p.text });
    }
    await processPending({
      store,
      watchGroups: { "1@g.us": "Group A" },
      classify: async (msgs) =>
        msgs.map(({ id }) => {
          const { rent = "N/A", size = "N/A", area = "N/A", category = "housing", match = true } = byId.get(id);
          return { id, match, category, rent, size, dates: "N/A", neighborhood: area, summary: "Listing." };
        }),
      sendAlert: async (msg, info, opts) => {
        sent.push(formatAlert(msg, info, opts));
        return `ts${sent.length}`;
      },
    });
  }
  store.close();
  return sent;
}

const harlem = { rent: "$1600", size: "2B/1BA", area: "Harlem" };

test("reworded ad with the same price, size and area is a repost, counted across weeks", async () => {
  const sent = await run([
    [{ id: "a", ts: T0, text: adText("Harlem", 2, 1600), ...harlem }],
    [{ id: "b", ts: T0 + 10 * DAY, text: "Still looking for a tenant, two bedrooms uptown", ...harlem, rent: "$1,600/mo", size: "2BR" }],
    [{ id: "c", ts: T0 + 24 * DAY, text: "Harlem flat, message me for a visit", ...harlem }],
  ]);
  assert.match(sent[0], /^New · \$1600 · 2 beds, 1 bath · Harlem\nNo dates\nAna in /);
  assert.match(sent[1], /^Repost · .*Posted 2 times since Sep 21\nAna in /s);
  assert.match(sent[2], /^Repost · .*Posted 3 times since Sep 21\nAna in /s);
});

test("same agency template for another apartment is not a repost and is not merged away", async () => {
  const sent = await run([
    [{ id: "a", ts: T0, text: adText("Harlem", 2, 1600), ...harlem }],
    [
      { id: "b", ts: T0 + 5 * DAY, text: adText("Astoria", 2, 1600), ...harlem, area: "Astoria" },
      { id: "c", ts: T0 + 5 * DAY + 5, text: adText("Harlem", 3, 1600), ...harlem, size: "3B/1BA" },
    ],
  ]);
  assert.equal(sent.length, 3);
  for (const s of sent) assert.match(s, /^New · /);
});

test("price cut on the same ad is a repost and shows the old price", async () => {
  const sent = await run([
    [{ id: "a", ts: T0, text: adText("Harlem", 2, 1800), ...harlem, rent: "$1800" }],
    [{ id: "b", ts: T0 + 7 * DAY, text: adText("Harlem", 2, 1600), ...harlem }],
  ]);
  assert.match(sent[1], /^Repost · .*Posted 2 times since Sep 21, was \$1800\nAna in /s);
});

test("an earlier copy the filter skipped still counts", async () => {
  const sent = await run([
    [{ id: "a", ts: T0, text: adText("Harlem", 2, 1600), match: false, category: "skip" }],
    [{ id: "b", ts: T0 + 3 * DAY, text: adText("Harlem", 2, 1600), ...harlem }],
  ]);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /^Repost · /);
});

test("a copy sent to another group minutes later is not a repost", async () => {
  const sent = await run([
    [{ id: "a", ts: T0, text: adText("Harlem", 2, 1600), ...harlem }],
    [{ id: "b", ts: T0 + 300, text: adText("Harlem", 2, 1600), group: "Group B", ...harlem }],
  ]);
  assert.match(sent[1], /^New · .*Seen less than 12 h ago\nAna in /s);
});

test("photo-only posts and unknown details never look like reposts", async () => {
  const sent = await run([
    [{ id: "a", ts: T0, text: "(image)", size: "Studio" }],
    [
      { id: "b", ts: T0 + 3 * DAY, text: "(image)", size: "Studio" },
      { id: "c", ts: T0 + 3 * DAY + 5, text: "(image)", size: "1B/1BA" },
    ],
  ]);
  assert.equal(sent.length, 3);
  for (const s of sent) assert.doesNotMatch(s, /Repost/);
});

test("ads for two street addresses in one batch are both alerted", async () => {
  const at = (street) => `2BR in Harlem $1600, ${street} West 125th Street`;
  const sent = await run([
    [
      { id: "a", ts: T0, text: at(123), ...harlem },
      { id: "b", ts: T0 + 60, text: at(500), ...harlem },
    ],
  ]);
  assert.equal(sent.length, 2);
});

test("a repost caught up in the same batch after an outage is still flagged", async () => {
  const text = adText("Harlem", 2, 1600);
  const sent = await run([
    [
      { id: "a", ts: T0, text, ...harlem },
      { id: "b", ts: T0 + 13 * 3600, text, ...harlem },
    ],
  ]);
  assert.equal(sent.length, 2);
  assert.match(sent[1], /^Repost · .*Posted 2 times/s);
});
