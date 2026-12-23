// Watch every joined group that belongs to a watched community, so groups joined later need no config change.
export function addCommunityGroups(watchGroups, communities, joinedGroups) {
  const added = [];
  for (const g of joinedGroups) {
    if (g.id in watchGroups || g.isCommunity || !communities.includes(g.linkedParent)) continue;
    watchGroups[g.id] = g.isCommunityAnnounce ? `${g.subject} Announcements` : g.subject;
    added.push(watchGroups[g.id]);
  }
  return added;
}

// Names of all groups listed in a community, including ones not joined yet.
export async function listCommunityGroups(sock, communityJid) {
  const res = await sock.query({
    tag: "iq",
    attrs: { to: communityJid, xmlns: "w:g2", type: "get" },
    content: [{ tag: "sub_groups", attrs: {} }],
  });
  const list = res.content?.find?.((n) => n.tag === "sub_groups")?.content || [];
  return list.filter((n) => n.tag === "group").map((n) => ({
    id: n.attrs.id.includes("@") ? n.attrs.id : `${n.attrs.id}@g.us`,
    subject: n.attrs.subject,
  }));
}
