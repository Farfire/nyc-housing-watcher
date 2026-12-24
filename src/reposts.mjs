const DAY = 86_400;
// Copies sent to several groups within this window are cross-posts, not reposts.
const CROSS_POST_WINDOW = DAY / 2;

function tokenSet(text) {
  const t = String(text || "");
  // Photo-only posts share a placeholder text that says nothing about the listing.
  if (/^\((image|video)\)$/.test(t)) return new Set();
  return new Set(
    t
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

function parsePrice(rent) {
  const m = String(rent || "").replace(/(\d)[ ,](?=\d{3}(?!\d))/g, "$1").match(/(\d+(?:\.\d+)?)(k\b)?/i);
  return m ? Number(m[1]) * (m[2] ? 1000 : 1) : null;
}

/** Comparable price, bedrooms, bathrooms and area; null where the ad does not say. */
function facts(msg) {
  const info = JSON.parse(msg.match_json || "null");
  if (!info) return null;
  const size = String(info.size || "").toLowerCase();
  const beds = /studio/.test(size) ? "0" : size.match(/(\d+)\s*b(?!a)/)?.[1];
  const area = String(info.neighborhood || "").toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  return {
    category: info.category || "housing",
    rent: info.rent,
    price: parsePrice(info.rent),
    beds: beds ?? null,
    baths: size.match(/(\d+(?:\.\d+)?)\s*ba/)?.[1] ?? null,
    area: /^(n a|not mentioned|nyc|new york( city)?)?$/.test(area.join(" ")) ? null : area,
  };
}

const differ = (a, b) => a !== null && b !== null && a !== b;
// "Midtown" and "Midtown West" count as the same area.
const sameArea = (a, b) => a.every((w) => b.includes(w)) || b.every((w) => a.includes(w));

function differentPlace(a, b) {
  return (
    a.category !== b.category ||
    differ(a.beds, b.beds) ||
    differ(a.baths, b.baths) ||
    Boolean(a.area && b.area && !sameArea(a.area, b.area))
  );
}

const numbers = (text) => [...new Set(String(text).match(/\d+/g))].sort().join();

/** Same ad sent to several groups at once. Agencies reuse one template, so the facts must agree too. */
export function isCrossPost(a, b) {
  return (
    Math.abs(a.ts - b.ts) <= CROSS_POST_WINDOW &&
    numbers(a.text) === numbers(b.text) &&
    isSimilarText(a.text, b.text) &&
    !differentPlace(facts(a), facts(b))
  );
}

function isSameListing(msg, prior) {
  const similar = isSimilarText(msg.text, prior.text);
  const a = facts(msg);
  const b = facts(prior);
  // Skipped posts have no extracted facts: require the same wording and the same numbers.
  if (!b) return similar && numbers(msg.text) === numbers(prior.text);
  if (differentPlace(a, b)) return false;
  if (similar) return true;
  return Boolean(
    a.category === "housing" && a.price !== null && a.price === b.price && a.beds !== null && a.beds === b.beds && a.area && b.area
  );
}

/** Earlier posts of the same listing, or null when it was never seen before. `history` is sorted oldest first. */
export function findHistory(msg, history) {
  const earlier = history.filter((p) => p.id !== msg.id && p.ts <= msg.ts && isSameListing(msg, p));
  if (!earlier.length) return null;

  // Copies in several groups count as one posting.
  let posts = 0;
  let last = -Infinity;
  for (const { ts } of [...earlier, msg]) {
    if (ts - last > CROSS_POST_WINDOW) {
      posts += 1;
      last = ts;
    }
  }
  const now = facts(msg);
  const oldRent = earlier.map(facts).find((f) => f && differ(f.price, now.price))?.rent ?? null;
  return { firstTs: earlier[0].ts, posts, days: Math.round((msg.ts - earlier[0].ts) / DAY), oldRent, isRepost: posts > 1 };
}
