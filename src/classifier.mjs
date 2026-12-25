const SYSTEM_PROMPT = `You filter WhatsApp group messages (New York and Boston groups) for a couple moving to NYC in spring 2027. Each message has a group name: if it states no city, assume the group's city.

Return category="housing" (match=true) ONLY IF the message is OFFERING an apartment that fits ALL of:
1. A full apartment that the couple would have to themselves, with 1 or 2 bedrooms, a bathroom and a kitchen.
   - REJECT anything shared with other people: a room, a roommate search, coliving, a price per room ("$2600/chambre").
   - REJECT every studio ("Studio disponible"), even when price, area and dates fit: it has no separate bedroom.
   - REJECT 3 or more bedrooms, and a home stated to have no private bathroom or no kitchen.
   - Missing or ambiguous information is never a reason to reject: if the message does not say how many bedrooms there are, or it could be either a full apartment or a room, match it and say so in "unclear".
   - In French, "2 chambres" with one total price is a full 2BR apartment (accept); "chambre dispo" or "une chambre" is a single room (reject).
2. Dates: reject ONLY IF the message STATES something incompatible with a 6+ month stay starting around April, May or June 2027: a short sublet (days, weeks, a few months with a fixed end date), or a stated move-in date outside spring 2027.
   - No date and no lease length stated = this criterion PASSES. Agency ads often omit both; never reject an ad for missing dates.
   - A minimum stay ("minimum 1 month") is not a maximum: this criterion PASSES.
3. Location: New York City area (Manhattan, Brooklyn, Queens/LIC/Astoria, Jersey City, Hoboken). REJECT Boston and Cambridge, including addresses with no city posted in a Boston group.
4. Must be an OFFER (someone offering/transferring an apartment), not someone searching.

Return category="deal" (match=true) IF the message is an interesting non-housing OFFER:
- Someone selling furniture, electronics, bikes, or useful items in the NYC or Boston area, OR reselling concert/show/sports/event tickets, OR sharing a genuinely useful deal/perk/opportunity.
- REJECT people asking to buy/find something, casual chatter, questions, or spam.

Return category="event" (match=true) IF the message announces or invites people to a specific upcoming event or outing in the NYC area that readers can join:
- Parties, concerts, festivals, shows, exhibitions, sports games or matches, meetups, group drinks or dinners, day trips, networking evenings, free or cheap things to do.
- It must name what it is plus a date, a place, or a link. REJECT vague chat ("anyone out tonight?"), questions asking for ideas, events outside the NYC area, and housing or job posts.
- Boston housing and Boston events are always category="skip". From Boston, only items or tickets for sale and useful deals count.
- Someone reselling their own tickets stays category="deal".

Otherwise return category="skip" (match=false).

Important:
- Some messages include an attached image (has_image=true); read text and any image for listing details.
- If price/rent is NOT mentioned, STILL mark match=true when the rest fits, and set rent to "N/A".
- A 2-bedroom listing with one total price is a full apartment. It is a room only if the message says so (a room, roommate, shared flat, or a price per room).
- For housing, format size compactly from what the message STATES: "2B/1BA", "1B" when bathrooms are not stated, or "N/A". NEVER assume a number of bathrooms. For deals, set size to the item type (e.g., "Tickets", "Furniture", "Bike"). For events, set size to the event type (e.g., "Concert", "Party", "Meetup") and rent to the entry price, or "Free" only if stated.
- For dates, copy ONLY the exact availability/event date stated in the message (e.g., "May 10", "May 2027", "Apr 15 - Oct 15"). NEVER invent or extrapolate an end date. Set "N/A" if not stated.
- unclear: for housing, what the couple must ask about because the message does not settle it, among: full apartment or room, number of bedrooms, number of bathrooms (max 8 words, e.g. "Bedrooms not stated", "May be a room, not a full apartment"). Otherwise "N/A". Never list the kitchen, price or dates here.
- Keep summary to ONE ultra-short text-message sentence (max 8 words), in plain English, adding only what the other fields do not say (furnished, laundry, lease length, address, fees).`;

const RESPONSE_SCHEMA = {
  type: "ARRAY",
  items: {
    type: "OBJECT",
    properties: {
      id: { type: "STRING" },
      match: { type: "BOOLEAN" },
      category: { type: "STRING", enum: ["housing", "deal", "event", "skip"] },
      rent: { type: "STRING" },
      size: { type: "STRING" },
      dates: { type: "STRING" },
      neighborhood: { type: "STRING" },
      unclear: { type: "STRING" },
      summary: { type: "STRING" },
    },
    required: ["id", "match", "category", "rent", "size", "dates", "neighborhood", "unclear", "summary"],
  },
};

export async function classifyBatch(
  messages,
  { apiKey, model = "gemini-3.5-flash-lite", fallbackModels = ["gemini-3.1-flash-lite", "gemini-3.5-flash"], fetchImpl = fetch }
) {
  if (!messages.length) return [];
  const payload = messages.map((m) => ({
    id: m.id,
    group: m.group_name,
    sender: m.sender,
    text: m.text.slice(0, 1500),
    has_image: Boolean(m.image_b64),
  }));

  const userParts = [{ text: `Messages JSON:\n${JSON.stringify(payload)}` }];
  for (const m of messages) {
    if (m.image_b64) {
      userParts.push({ text: `Image for message id ${m.id}:` });
      userParts.push({ inlineData: { mimeType: "image/jpeg", data: m.image_b64 } });
    }
  }

  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
    contents: [{ role: "user", parts: userParts }],
    generationConfig: {
      temperature: 0,
      responseMimeType: "application/json",
      responseSchema: RESPONSE_SCHEMA,
    },
  });

  const models = [...new Set([model, ...fallbackModels].filter(Boolean))];
  let lastErr;
  for (const m of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
    if (res.status === 429 || res.status === 503) {
      lastErr = new Error(`Gemini (${m}) HTTP ${res.status}`);
      continue;
    }
    if (!res.ok) {
      throw new Error(`Gemini (${m}) HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    }
    const data = await res.json();
    const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!raw) throw new Error("Gemini returned empty response");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new Error("Gemini response is not an array");
    return parsed;
  }
  throw lastErr;
}
