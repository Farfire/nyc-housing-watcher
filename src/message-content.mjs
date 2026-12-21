import { downloadMediaMessage } from "@whiskeysockets/baileys";

export function unwrapMessage(message) {
  if (!message) return null;
  return message.ephemeralMessage?.message || message.viewOnceMessage?.message || message;
}

/** Text + media flags for watched-group ingestion. */
export function describeInbound(message) {
  const m = unwrapMessage(message);
  if (!m) return null;

  const caption = (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.documentMessage?.caption ||
    ""
  ).trim();

  const hasImage = Boolean(m.imageMessage);
  const hasVideo = Boolean(m.videoMessage);
  if (!caption && !hasImage && !hasVideo) return null;

  let text = caption;
  if (!text && hasImage) text = "(image)";
  if (!text && hasVideo) text = "(video)";

  return {
    text,
    hasImage,
    hasVideo,
    kind: hasImage ? "image" : hasVideo ? "video" : "text",
  };
}

// shortcut: caps downloaded image bytes; raise if vision misses large listing photos.
const MAX_IMAGE_BYTES = 400_000;

export async function downloadImageBase64(sock, waMessage, logger) {
  const inner = unwrapMessage(waMessage.message);
  if (!inner?.imageMessage) return null;
  try {
    const buf = await downloadMediaMessage(
      waMessage,
      "buffer",
      {},
      { logger, reuploadRequest: sock.updateMediaMessage }
    );
    if (!buf || buf.length > MAX_IMAGE_BYTES) return null;
    return buf.toString("base64");
  } catch {
    return null;
  }
}