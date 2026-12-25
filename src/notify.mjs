function historyText(seen) {
  if (!seen) return "";
  if (!seen.isRepost) return "Seen earlier today";
  const since = new Date(seen.firstTs * 1000).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" });
  return `Posted ${seen.posts} times since ${since}${seen.oldRent ? `, was ${seen.oldRent}` : ""}`;
}

const known = (value) => (value && value !== "N/A" && value !== "Not mentioned" ? value : "");

/** "2B/1BA" as "2 beds, 1 bath"; anything else stays as it is. */
function sizeText(size) {
  const [, beds, baths] = known(size).match(/^(\d+)B(?:\/(\d+(?:\.\d+)?)BA|\/N\/A)?$/) || [];
  if (!beds) return known(size);
  const count = (n, word) => `${n} ${word}${n === "1" ? "" : "s"}`;
  return [count(beds, "bed"), baths && count(baths, "bath")].filter(Boolean).join(", ");
}

/** WhatsApp gives an internal id or a phone number when it has no name for the sender. */
const personName = (sender) => (sender && sender !== "Unknown" && !sender.endsWith("@lid") && !sender.startsWith("+") ? sender : "");

/** One iPhone notification, short like a text message: what and how much, when and details, who. The full post is unread in WhatsApp. */
export function formatAlert(msg, info, { groups = [msg.group_name], seen = null } = {}) {
  const isEvent = info.category === "event";
  const isExtra = isEvent || info.category === "deal";
  const what = sizeText(info.size) || (isEvent ? "Event" : isExtra ? "Offer" : "Apartment, size not given,");
  const price = known(info.rent) || (isExtra ? "" : "no price given");
  const person = personName(msg.sender);
  const group = groups.find(Boolean) || msg.group_name;
  const sentence = (text) => text && `${text.replace(/[.\s]+$/, "")}.`;
  return [
    `${seen?.isRepost ? "Again: " : ""}${what} in ${known(info.neighborhood) || "NYC"}${price && `, ${price}`}${isEvent ? " 🎉" : isExtra ? " 🏷️" : ""}`,
    [known(info.dates) || (isExtra ? "" : "No dates given"), known(info.summary)].map(sentence).filter(Boolean).join(" "),
    known(info.unclear) && `❓ ${info.unclear}`,
    !isExtra || seen?.isRepost ? historyText(seen) : "",
    person ? `${person} in ${group}` : `In ${group}`,
  ].filter(Boolean).join("\n");
}

/** Sends one notification through the phone-notifications Worker. Returns when it was accepted; throws otherwise. */
export async function sendNotification(text, { url, token, fetchImpl = fetch }) {
  const res = await fetchImpl(`${url}/send`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    // WhatsApp has no link to one message or group, so a tap opens the app.
    body: JSON.stringify({ project: "nyc-housing-watcher", body: text, url: "whatsapp://" }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Notification HTTP ${res.status}`);
  return new Date().toISOString();
}
