import assert from "node:assert/strict";
import test from "node:test";
import { describeInbound } from "../src/message-content.mjs";

test("describeInbound accepts text, captioned media, and bare image/video posts", () => {
  assert.deepEqual(describeInbound({ conversation: "hello" }), { text: "hello", hasImage: false, hasVideo: false, kind: "text" });
  assert.deepEqual(describeInbound({ imageMessage: { caption: "studio $2k" } }), {
    text: "studio $2k",
    hasImage: true,
    hasVideo: false,
    kind: "image",
  });
  assert.deepEqual(describeInbound({ imageMessage: {} }), { text: "(image)", hasImage: true, hasVideo: false, kind: "image" });
  assert.deepEqual(describeInbound({ videoMessage: {} }), { text: "(video)", hasImage: false, hasVideo: true, kind: "video" });
  assert.equal(describeInbound({ stickerMessage: {} }), null);
});