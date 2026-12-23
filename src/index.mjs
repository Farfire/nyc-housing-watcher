import fs from "node:fs";
import path from "node:path";
import makeWASocket, { DisconnectReason, fetchLatestBaileysVersion, useMultiFileAuthState } from "@whiskeysockets/baileys";
import pino from "pino";
import qrcode from "qrcode-terminal";
import { classifyBatch } from "./classifier.mjs";
import { addCommunityGroups, listCommunityGroups } from "./groups.mjs";
import { describeInbound, downloadImageBase64 } from "./message-content.mjs";
import { processPending } from "./processor.mjs";
import { postRawSlackText, postSlackAlert } from "./slack.mjs";
import { openStore } from "./store.mjs";

// Load local .env if present (production uses Fly secrets directly)
if (fs.existsSync(".env")) {
  for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }
}

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
const SLACK_BOT_TOKEN = process.env.SLACK_BOT_TOKEN;
const SLACK_CHANNEL_ID = process.env.SLACK_CHANNEL_ID;
const POLL_INTERVAL_MS = Number(process.env.POLL_INTERVAL_MS || 300_000);
const DEBOUNCE_MS = Number(process.env.DEBOUNCE_MS || 45_000);
const DATA_DIR = process.env.DATA_DIR || "./data";
const DECISIONS_LOG = path.join(DATA_DIR, "decisions.jsonl");
const WATCH_GROUPS = JSON.parse(process.env.WATCH_GROUPS_JSON || "{}");
const WATCH_COMMUNITIES = (process.env.WATCH_COMMUNITIES || "").split(",").map((s) => s.trim()).filter(Boolean);

for (const [k, v] of Object.entries({ GEMINI_API_KEY, SLACK_BOT_TOKEN, SLACK_CHANNEL_ID })) {
  if (!v) throw new Error(`Missing required environment variable: ${k}`);
}
if (!Object.keys(WATCH_GROUPS).length) {
  throw new Error("WATCH_GROUPS_JSON must contain at least one group JID");
}

fs.mkdirSync(path.join(DATA_DIR, "auth"), { recursive: true });
const store = openStore(path.join(DATA_DIR, "state.db"));

export { describeInbound as extractText } from "./message-content.mjs";

let activeSock = null;
let debounceTimer = null;
let running = false;
const joinedGroupIds = new Set();

function appendDecisionLog(entry) {
  const line = JSON.stringify(entry);
  console.log(`[decision] ${line}`);
  try {
    fs.appendFileSync(DECISIONS_LOG, line + "\n");
  } catch {}
}

function scheduleDebouncedCycle() {
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    runCycle("event");
  }, DEBOUNCE_MS);
}

async function runCycle(reason) {
  if (running) return;
  running = true;
  try {
    const stats = await processPending({
      store,
      watchGroups: WATCH_GROUPS,
      classify: (batch) => classifyBatch(batch, { apiKey: GEMINI_API_KEY, model: GEMINI_MODEL }),
      sendSlack: (msg, info, opts) => postSlackAlert(msg, info, { token: SLACK_BOT_TOKEN, channelId: SLACK_CHANNEL_ID, ...opts }),
      sendRawSlack: (text) => postRawSlackText(text, { token: SLACK_BOT_TOKEN, channelId: SLACK_CHANNEL_ID }),
      markRead: async (msgKeys) => {
        const keys = Array.isArray(msgKeys) ? msgKeys : [msgKeys];
        if (activeSock && keys.length) await activeSock.readMessages(keys);
      },
      onDecision: appendDecisionLog,
    });
    if (stats.classified || stats.notified || stats.errors) {
      console.log(`[${new Date().toISOString()}] cycle(${reason}):`, JSON.stringify(stats));
    }
  } finally {
    running = false;
  }
}

async function refreshGroups(sock) {
  if (!WATCH_COMMUNITIES.length) return;
  try {
    const first = !joinedGroupIds.size;
    const joined = Object.values(await sock.groupFetchAllParticipating());
    for (const g of joined) joinedGroupIds.add(g.id);
    const added = addCommunityGroups(WATCH_GROUPS, WATCH_COMMUNITIES, joined);
    if (added.length) console.log(`[groups] Now also watching: ${added.join(" | ")}`);
    if (!first) return;
    console.log(`[groups] Watching ${Object.keys(WATCH_GROUPS).length}: ${Object.values(WATCH_GROUPS).join(" | ")}`);
    console.log(`[groups] Joined, not watched: ${joined.filter((g) => !(g.id in WATCH_GROUPS)).map((g) => g.subject).join(" | ")}`);
    for (const community of WATCH_COMMUNITIES) {
      const open = (await listCommunityGroups(sock, community)).filter((g) => !joinedGroupIds.has(g.id));
      console.log(`[groups] Not joined in ${community}: ${open.map((g) => g.subject).join(" | ")}`);
    }
  } catch (err) {
    console.warn(`[groups] refresh failed: ${err?.message || err}`);
  }
}

async function connectWhatsApp() {
  const { state, saveCreds } = await useMultiFileAuthState(path.join(DATA_DIR, "auth"));
  const { version } = await fetchLatestBaileysVersion();

  const sock = makeWASocket({
    version,
    auth: state,
    logger: pino({ level: "warn" }),
    markOnlineOnConnect: false,
    syncFullHistory: false,
    generateHighQualityLinkPreview: false,
  });

  sock.ev.on("creds.update", saveCreds);

  sock.ev.on("connection.update", ({ connection, lastDisconnect, qr }) => {
    if (qr) {
      console.log("\n=== Scan this QR code in WhatsApp -> Linked Devices ===");
      qrcode.generate(qr, { small: true });
    }
    if (connection === "open") {
      activeSock = sock;
      console.log(`[${new Date().toISOString()}] WhatsApp connected (watching ${Object.keys(WATCH_GROUPS).length} groups).`);
      runCycle("connected");
      refreshGroups(sock);
    } else if (connection === "close") {
      activeSock = null;
      const code = lastDisconnect?.error?.output?.statusCode;
      if (code === DisconnectReason.loggedOut) {
        console.error("WhatsApp logged out. Clear /data/auth and re-scan QR.");
        process.exit(1);
      }
      console.warn(`WhatsApp disconnected (code=${code}); reconnecting in 5s...`);
      setTimeout(connectWhatsApp, 5_000);
    }
  });

  const mediaLogger = pino({ level: "silent" });

  sock.ev.on("messages.upsert", async ({ messages }) => {
    let added = 0;
    for (const msg of messages) {
      const jid = msg.key?.remoteJid;
      // A group unseen so far was joined after startup: check whether it belongs to a watched community.
      if (jid?.endsWith("@g.us") && !(jid in WATCH_GROUPS) && !joinedGroupIds.has(jid)) await refreshGroups(sock);
      if (!jid || !(jid in WATCH_GROUPS) || msg.key.fromMe) continue;
      const described = describeInbound(msg.message);
      if (!described) {
        // Stickers, voice notes, etc. can never match, so clear them too. Leave messages this device could not decrypt.
        if (msg.message && !msg.messageStubType && !msg.message.placeholderMessage) await sock.readMessages([msg.key]).catch(() => {});
        continue;
      }
      const id = msg.key.id;
      const pnJid = msg.key.participantAlt || msg.key.participant || "";
      const senderPhone = pnJid.endsWith("@s.whatsapp.net") ? pnJid.split("@")[0].replace(/\D/g, "") : null;
      const sender = msg.pushName || (senderPhone ? `+${senderPhone}` : "Unknown");
      const ts = Number(msg.messageTimestamp || Math.floor(Date.now() / 1000));
      let imageB64 = null;
      if (described.hasImage) {
        imageB64 = await downloadImageBase64(sock, msg, mediaLogger);
      }
      if (store.enqueueMessage({
        id,
        groupJid: jid,
        groupName: WATCH_GROUPS[jid],
        sender,
        senderPhone,
        msgKey: msg.key,
        ts,
        text: described.text,
        imageB64,
      })) {
        added += 1;
      }
    }
    if (added) {
      console.log(`[${new Date().toISOString()}] Queued ${added} new message(s); triggering in ${DEBOUNCE_MS / 1000}s.`);
      scheduleDebouncedCycle();
    }
  });
}

// Prevent transient Baileys retry/decrypt rejections from crashing the process.
process.on("unhandledRejection", (err) => {
  console.warn(`[${new Date().toISOString()}] unhandledRejection:`, err?.message || err);
});

// Run immediately on startup to catch up after any outage, then every 5 minutes.
runCycle("startup");
setInterval(() => runCycle("interval"), POLL_INTERVAL_MS);
connectWhatsApp();
