export function formatSlackAlert(msg, info) {
  const snippet = msg.text.replace(/\s+/g, " ").trim().slice(0, 350);
  return [
    `*NYC Apartment Lead* (${msg.group_name})`,
    `• *Posted by:* ${msg.sender}`,
    `• *Rent:* ${info.rent || "Not mentioned"}`,
    `• *Dates / Duration:* ${info.dates || "Not mentioned"}`,
    `• *Area:* ${info.neighborhood || "Not mentioned"}`,
    `• *Summary:* ${info.summary}`,
    `> ${snippet}${msg.text.length > 350 ? "…" : ""}`,
  ].join("\n");
}

export async function postSlackAlert(msg, info, { token, channelId, fetchImpl = fetch }) {
  const res = await fetchImpl("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json; charset=utf-8",
    },
    body: JSON.stringify({
      channel: channelId,
      text: formatSlackAlert(msg, info),
      unfurl_links: false,
      unfurl_media: false,
    }),
  });

  if (!res.ok) throw new Error(`Slack HTTP ${res.status}`);
  const data = await res.json();
  if (!data.ok || !data.ts) {
    throw new Error(`Slack API error: ${data.error || "missing ts"}`);
  }
  return data.ts;
}
