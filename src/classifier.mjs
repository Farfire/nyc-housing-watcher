const SYSTEM_PROMPT = `You filter WhatsApp housing group messages for a couple looking for a full NYC apartment.

MATCH (match=true) ONLY IF the message is OFFERING an apartment that fits ALL of:
1. Full private apartment (studio, 1BR, or 2BR suitable for a couple). REJECT single rooms in shared apartments or roommate searches.
2. Long-term stay: 6 to 7+ months, lease takeover, or open-ended/long sublet starting around April, May, or June 2027 (or flexible spring 2027). REJECT short vacation sublets (days or a few weeks) and dates clearly incompatible (e.g., Jan-Feb only).
3. Location: New York City area (Manhattan, Brooklyn, Queens/LIC/Astoria, Jersey City, Hoboken).
4. Must be an OFFER (someone offering/transferring an apartment). REJECT people looking/searching for housing, general chatter, or spam.

Important:
- If rent is NOT mentioned, STILL mark match=true when the rest fits, and set rent to "N/A".
- Format size compactly like "1B/1BA", "2B/1BA", "Studio", or "N/A" if unspecified.
- For dates, copy ONLY the exact availability/start date or range stated in the message (e.g., "May 10", "May 2027", "Apr 15 - Oct 15"). NEVER invent or extrapolate an end date. Set "N/A" if not stated.
- If dates or room setup are ambiguous but plausible for a full 6-month spring 2027 apartment, prefer match=true so the user doesn't miss a lead.
- Keep summary to ONE ultra-short factual sentence (max 15 words).`;

const RESPONSE_SCHEMA = {
  type: "ARRAY",
  items: {
    type: "OBJECT",
    properties: {
      id: { type: "STRING" },
      match: { type: "BOOLEAN" },
      rent: { type: "STRING" },
      size: { type: "STRING" },
      dates: { type: "STRING" },
      neighborhood: { type: "STRING" },
      summary: { type: "STRING" },
    },
    required: ["id", "match", "rent", "size", "dates", "neighborhood", "summary"],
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
  }));
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
    contents: [{ role: "user", parts: [{ text: JSON.stringify(payload) }] }],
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
