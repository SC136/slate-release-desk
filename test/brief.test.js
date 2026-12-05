import test from "node:test";
import assert from "node:assert/strict";

import {
  draftFromBrief,
  normalizeBrief,
  normalizeResult,
  parseModelJson,
} from "../src/brief.js";

const brief = {
  type: "song",
  topic: "Neon Tide — a synth-pop single about leaving a city at 4am",
  genre: "synth-pop",
  tone: "plainspoken",
  audience: "late-night listeners",
  details: "Out 12 December. Mixed by Theo Lune.",
};

test("normalizeBrief keeps known values and rejects an empty topic", () => {
  const good = normalizeBrief(brief);
  assert.deepEqual(good.errors, []);
  assert.equal(good.brief.type, "song");
  assert.equal(good.brief.tone, "plainspoken");

  const bad = normalizeBrief({ topic: "  " });
  assert.equal(bad.errors.length, 1);
  assert.equal(bad.brief.type, "song");
});

test("normalizeBrief drops unknown type and tone back to defaults", () => {
  const { brief: cleaned } = normalizeBrief({ topic: "A short film", type: "opera", tone: "shouty" });
  assert.equal(cleaned.type, "song");
  assert.equal(cleaned.tone, "plainspoken");
});

test("parseModelJson handles a fenced, chatty reply", () => {
  const raw = 'Here you go:\n```json\n{"titles":[{"title":"Leaving at 4am","angle":"story"}],"description":"x","hashtags":["#synthpop"],"thumbnailText":["4AM"]}\n```\nEnjoy.';
  const parsed = parseModelJson(raw);
  assert.equal(parsed.titles[0].title, "Leaving at 4am");
});

test("parseModelJson survives a trailing comma and returns null on junk", () => {
  assert.deepEqual(parseModelJson('{"titles":[],"description":"x",}'), { titles: [], description: "x" });
  assert.equal(parseModelJson("no json here"), null);
  assert.equal(parseModelJson('{"unterminated": '), null);
});

test("normalizeResult cleans hashtags, dedupes titles and caps the list", () => {
  const data = {
    titles: [
      { title: "  Neon Tide  ", angle: "name-first" },
      { title: "neon tide", angle: "dupe" },
      { title: "Why we drove to the coast at 4am", angle: "why" },
      "ab",
    ],
    description: "  Hook.\r\n\r\nBody.  ",
    hashtags: ["#Synth Pop", "synthpop", "#4am", "#", ""],
    thumbnailText: ["4AM", "", "NEON TIDE"],
  };
  const result = normalizeResult(data, brief);
  assert.equal(result.titles.length, 2);
  assert.equal(result.titles[0].title, "Neon Tide");
  assert.deepEqual(result.hashtags, ["#SynthPop", "#4am"]);
  assert.equal(result.description, "Hook.\n\nBody.");
  assert.deepEqual(result.thumbnailText, ["4AM", "NEON TIDE"]);
  assert.equal(normalizeResult({ titles: [] }, brief), null);
});

test("draft mode always returns a usable scaffold", () => {
  const draft = draftFromBrief(brief, 1);
  assert.equal(draft.titles.length, 10, "draft mode keeps the ten-title promise");
  assert.ok(draft.description.includes("Neon Tide"));
  assert.ok(draft.hashtags.length >= 12, "draft hashtags stay in the promised range");
  assert.ok(draft.hashtags.every((tag) => /^#[A-Za-z0-9]+$/.test(tag)));
  assert.equal(draft.thumbnailText.length, 3);

  const second = draftFromBrief(brief, 2);
  assert.notEqual(second.titles[0].title, draft.titles[0].title);
});

test("draft mode keeps every title within YouTube's limit, even for a rambling brief", () => {
  const long = {
    ...brief,
    topic:
      "A short film about the last ferry out of a flooded town, shot over one winter with a borrowed 16mm camera and a crew of three",
  };
  const draft = draftFromBrief(long, 1);
  for (const item of draft.titles) {
    assert.ok(item.title.length <= 70, `too long: ${item.title} (${item.title.length})`);
    assert.ok(item.title.length >= 12, `too short: ${item.title}`);
  }
  assert.equal(draft.title, undefined);
  assert.ok(!draft.titles[0].title.includes("flooded town, shot"), "should cut at the first clause");
});
