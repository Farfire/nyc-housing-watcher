export function formatSlackAlert(msg, info, { groups = [msg.group_name], isRepost = false } = {}) {
  const isEvent = info.category === "event";
  const isExtra = isEvent || info.category === "deal";
  const price = info.rent && info.rent !== "Not mentioned" && info.rent !== "N/A" ? info.rent : isExtra ? "Price N/A" : "Rent N/A";
  const size = info.size && info.size !== "N/A" ? info.size : isEvent ? "Event" : isExtra ? "Offer" : "Size N/A";
  const area = info.neighborhood && info.neighborhood !== "N/A" ? info.neighborhood : "NYC";
  const icon = isEvent ? "🎉" : isExtra ? "🏷️" : "🏠";
  const prefix = isRepost ? "🔁 *Repost* · " : "";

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

export async function postSlackAlert(msg, info, { token, channelId, groups, isRepost = false, fetchImpl = fetch }) {
  return postRawSlackText(formatSlackAlert(msg, info, { groups, isRepost }), { token, channelId, fetchImpl });
}
