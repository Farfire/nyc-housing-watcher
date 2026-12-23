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
  assert.match(
    describeInbound({ eventMessage: { name: "Rooftop drinks", startTime: 1_800_000_000, location: { name: "230 Fifth" } } }).text,
    /^Event invite: Rooftop drinks\nFriday, January 15, 2027.*3:00\sAM\n230 Fifth$/
  );
  assert.equal(describeInbound({ eventMessage: { name: "Off", isCanceled: true } }), null);
  assert.equal(describeInbound({ pollCreationMessageV3: { name: "Picnic?", options: [{ optionName: "Sat" }, { optionName: "Sun" }] } }).text, "Poll: Picnic?\nSat / Sun");
});