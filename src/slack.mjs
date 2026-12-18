export function formatSlackAlert(msg, info, { groups = [msg.group_name], isRepost = false } = {}) {
  const rent = info.rent && info.rent !== "Not mentioned" ? info.rent : "Rent N/A";
  const size = info.size || "Size N/A";
  const area = info.neighborhood || "NYC";
  const dates = info.dates || "Dates N/A";
  const prefix = isRepost ? "🔁 *Repost* · " : "";

  const lines = [
    `${prefix}🏠 *${rent} · ${size} · ${area}*`,
    `*Dates:* ${dates}`,
    info.summary,
  ];

  const hasSender = msg.sender && msg.sender !== "Unknown" && !msg.sender.endsWith("@lid");
  if (msg.sender_phone) {
    const label = hasSender ? `DM ${msg.sender}` : `DM +${msg.sender_phone}`;
    lines.push(`<https://wa.me/${msg.sender_phone}|${label} on WhatsApp>`);
  } else if (hasSender) {
    lines.push(`*Posted by:* ${msg.sender}`);
  }

  const uniqueGroups = [...new Set(groups.filter(Boolean))];
  if (uniqueGroups.length <= 1) {
    lines.push(`*Group:* ${uniqueGroups[0] || msg.group_name}`);
  } else {
    lines.push("*Groups:*", ...uniqueGroups.map((g) => `• ${g}`));
  }

  return lines.join("\n");
}

export async function postSlackAlert(msg, info, { token, channelId, groups, isRepost = false, fetchImpl = fetch }) {
  const res = await fetchImpl("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json; charset=utf-8",
    },
    body: JSON.stringify({
      channel: channelId,
      text: formatSlackAlert(msg, info, { groups, isRepost }),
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
