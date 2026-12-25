function historyText(seen) {
  if (!seen) return "🆕 First time seen";
  if (!seen.isRepost) return "🆕 First seen less than 12 h ago";
  const since = new Date(seen.firstTs * 1000).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" });
  return `Posted ${seen.posts} times since ${since}${seen.oldRent ? `, was ${seen.oldRent}` : ""}`;
}

const known = (value) => (value && value !== "N/A" && value !== "Not mentioned" ? value : "");

/** WhatsApp gives an internal id or a phone number when it has no name for the sender. */
const personName = (sender) => (sender && sender !== "Unknown" && !sender.endsWith("@lid") && !sender.startsWith("+") ? sender : "");

/** The text of one iPhone notification, most important first because long texts are cut at the end. The full post is unread in WhatsApp. */
export function formatAlert(msg, info, { groups = [msg.group_name], seen = null } = {}) {
  const isEvent = info.category === "event";
  const isExtra = isEvent || info.category === "deal";
  const icon = `${seen?.isRepost ? "🔁 " : ""}${isEvent ? "🎉" : isExtra ? "🏷️" : "🏠"}`;
  const headline = [
    known(info.rent) || (isExtra ? "Price N/A" : "Rent N/A"),
    known(info.size?.replace(/\/N\/A$/, "")) || (isEvent ? "Event" : isExtra ? "Offer" : "Size N/A"),
    known(info.neighborhood) || "NYC",
  ].join(" · ");
  const [group = msg.group_name, ...otherGroups] = new Set(groups.filter(Boolean));
  const person = personName(msg.sender);
  const dates = known(info.dates) || (isExtra ? "" : "No dates given");
  return [
    `${icon} ${headline}`,
    [dates, !isExtra || seen?.isRepost ? historyText(seen) : ""].filter(Boolean).join(" · "),
    person ? `${person} in ${group}` : `In ${group}`,
    known(info.unclear) && `❓ ${info.unclear}`,
    known(info.summary),
    otherGroups.length && `Also in ${otherGroups.join(", ")}`,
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
