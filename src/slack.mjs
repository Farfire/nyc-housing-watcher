export function formatSlackAlert(msg, info) {
  const rent = info.rent && info.rent !== "Not mentioned" ? info.rent : "Rent N/A";
  const size = info.size || "Size N/A";
  const area = info.neighborhood || "NYC";
  const dates = info.dates || "Dates N/A";
  return [
    `🏠 *${rent} · ${size} · ${area}*`,
    `*Dates:* ${dates} | *Group:* ${msg.group_name} (${msg.sender})`,
    info.summary,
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
