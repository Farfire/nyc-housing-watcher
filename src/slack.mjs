function historyLine(seen) {
  if (!seen) return "🆕 First time seen";
  if (!seen.isRepost) return "🆕 First seen less than 12 h ago";
  const since = new Date(seen.firstTs * 1000).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" });
  const ago = seen.days > 1 ? `${seen.days} days ago` : "1 day ago";
  const price = seen.oldRent ? ` · price was ${seen.oldRent}` : "";
  return `*History:* posted ${seen.posts} times since ${since} (${ago})${price}`;
}

export function formatSlackAlert(msg, info, { groups = [msg.group_name], seen = null } = {}) {
  const isEvent = info.category === "event";
  const isExtra = isEvent || info.category === "deal";
  const price = info.rent && info.rent !== "Not mentioned" && info.rent !== "N/A" ? info.rent : isExtra ? "Price N/A" : "Rent N/A";
  const size = info.size && info.size !== "N/A" ? info.size : isEvent ? "Event" : isExtra ? "Offer" : "Size N/A";
  const area = info.neighborhood && info.neighborhood !== "N/A" ? info.neighborhood : "NYC";
  const icon = isEvent ? "🎉" : isExtra ? "🏷️" : "🏠";
  const prefix = seen?.isRepost ? "🔁 *Repost:* " : "";

  const lines = [`${prefix}${icon} *${price} · ${size} · ${area}*`];

  const avail = info.dates && info.dates !== "N/A" && info.dates !== "Not mentioned" ? info.dates : "";
  if (avail) lines.push(`*${isExtra ? "Date" : "Available"}:* ${avail}`);

  lines.push(info.summary);

  const hasName = msg.sender && msg.sender !== "Unknown" && !msg.sender.endsWith("@lid") && !msg.sender.startsWith("+");
  if (hasName) lines.push(`*By:* ${msg.sender}`);

  const uniqueGroups = [...new Set(groups.filter(Boolean))];
  if (uniqueGroups.length <= 1) {
    lines.push(`*Group:* ${uniqueGroups[0] || msg.group_name}`);
  } else {
    lines.push("*Groups:*", ...uniqueGroups.map((g) => `• ${g}`));
  }

  if (!isExtra || seen?.isRepost) lines.push(historyLine(seen));

  return lines.join("\n");
}

export async function postRawSlackText(text, { token, channelId, fetchImpl = fetch }) {
  const res = await fetchImpl("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json; charset=utf-8",
    },
    body: JSON.stringify({ channel: channelId, text, unfurl_links: false, unfurl_media: false }),
  });
  if (!res.ok) throw new Error(`Slack HTTP ${res.status}`);
  const data = await res.json();
  if (!data.ok || !data.ts) throw new Error(`Slack API error: ${data.error || "missing ts"}`);
  return data.ts;
}

export async function postSlackAlert(msg, info, { token, channelId, groups, seen = null, fetchImpl = fetch }) {
  return postRawSlackText(formatSlackAlert(msg, info, { groups, seen }), { token, channelId, fetchImpl });
}
