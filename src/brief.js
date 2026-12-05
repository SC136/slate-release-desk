/**
 * The copy logic lives here, away from the HTTP layer: what we ask the model,
 * how we sanity-check what comes back, and the no-model fallback.
 */

export const TYPES = ["song", "album", "short film", "music video"];
export const TONES = ["plainspoken", "cinematic", "playful", "deadpan", "hyped"];

export const LIMITS = {
  topic: 280,
  genre: 60,
  audience: 80,
  details: 600,
};

const SYSTEM_PROMPT = `You are the release desk at a small independent film and music studio. You have heard the song, or you sat in the edit. You write the copy that goes under the upload.

HOUSE STYLE
- Concrete over clever. Name the thing, the place, the hour, the instrument, the mistake that stayed in.
- Short sentences. Verbs first. Banned: "dive into", "journey", "unleash", "in today's world", "we're thrilled to announce", "link in bio".
- At most two emoji in the whole description, and only when the tone asks for playful.
- Never invent facts. If a date, name, format or link is missing from the brief, write a bracketed placeholder such as [release date], [director], [link]. Never invent a collaborator, award, venue or number.
- Write for someone scrolling: the hook has to land before the "…more" cut.

TITLES — exactly 10
- 12 to 70 characters, hook front-loaded.
- Cover a spread of angles: story, question, number, place, quote, contrast, name-first, series. Label each with a 1-3 word "angle".
- Sound like a person, not a brand. Sentence case unless the title is a proper noun.

DESCRIPTION
- Three short paragraphs, then a credits block, then a footer.
- Paragraph 1, the hook: what this is and why it exists, 220 characters or fewer.
- Paragraph 2, the making of it: one specific detail from the brief. If the brief gives no detail, describe the form (length, format, where it was recorded or shot) without inventing specifics.
- Paragraph 3, optional and one sentence: who it is for.
- Credits: label lines only for names that appear in the brief ("Directed by: …"). Never leave a label without a name; drop the label instead.
- Footer: a line with only an em dash, then "Links: [link]" and "Next: [link]".
- Under 1,200 characters total. Real line breaks. Plain text, no markdown, no headings.

HASHTAGS — 14 to 18
- Mix roughly five broad genre or format tags, seven niche topic, mood or scene tags, and three studio or series tags.
- Lowercase, no spaces, letters and numbers only, each starting with #.

THUMBNAIL TEXT — exactly 3
- Two to four words each, readable at 120px wide, no punctuation.

Return ONLY a JSON object, no code fence, no commentary:
{"titles":[{"title":"","angle":""}],"description":"","hashtags":["#example"],"thumbnailText":[""]}`;

export { SYSTEM_PROMPT };

function clean(value, max) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** Validate and trim an incoming brief. Returns { brief, errors }. */
export function normalizeBrief(input) {
  const raw = input && typeof input === "object" ? input : {};
  const errors = [];

  const topic = clean(raw.topic, LIMITS.topic);
  if (topic.length < 3) errors.push("A topic of at least 3 characters is required.");

  const type = TYPES.includes(raw.type) ? raw.type : "song";
  const tone = TONES.includes(raw.tone) ? raw.tone : "plainspoken";

  return {
    errors,
    brief: {
      topic,
      type,
      tone,
      genre: clean(raw.genre, LIMITS.genre),
      audience: clean(raw.audience, LIMITS.audience),
      details: clean(raw.details, LIMITS.details),
    },
  };
}

export function buildUserPrompt(brief, variation = 1) {
  const lines = [
    `Format: ${brief.type}`,
    `Topic: ${brief.topic}`,
  ];
  if (brief.genre) lines.push(`Genre / visual language: ${brief.genre}`);
  if (brief.audience) lines.push(`Audience: ${brief.audience}`);
  lines.push(`Tone: ${brief.tone}`);
  if (brief.details) lines.push(`Details and credits from the studio: ${brief.details}`);
  lines.push("");
  lines.push(
    variation > 1
      ? `Take ${variation}. The first ideas a writer reaches for are the obvious ones: avoid them, keep the facts, change the angles.`
      : "Write the first honest pass. Do not pad it."
  );
  lines.push("Return the JSON object now.");
  return lines.join("\n");
}

/** Pull a JSON object out of a model reply that may be chatty or fenced. */
export function parseModelJson(text) {
  if (typeof text !== "string" || !text.trim()) return null;

  let source = text.trim();
  const fence = source.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) source = fence[1].trim();

  const start = source.indexOf("{");
  const end = source.lastIndexOf("}");
  if (start === -1 || end <= start) return null;

  const candidate = source.slice(start, end + 1);
  const attempts = [candidate, candidate.replace(/,\s*([}\]])/g, "$1")];

  for (const attempt of attempts) {
    try {
      const parsed = JSON.parse(attempt);
      if (parsed && typeof parsed === "object") return parsed;
    } catch {
      /* try the next cleanup */
    }
  }
  return null;
}

function asList(value) {
  return Array.isArray(value) ? value : [];
}

function cleanHashtag(value) {
  const body = String(value ?? "")
    .replace(/^#*/, "")
    .replace(/[^A-Za-z0-9_]/g, "")
    .trim();
  if (!body) return "";
  return `#${body}`.slice(0, 40);
}

/** Coerce model output into the shape the UI renders, dropping junk. */
export function normalizeResult(data, brief) {
  if (!data || typeof data !== "object") return null;

  const seenTitles = new Set();
  const titles = [];
  for (const item of asList(data.titles)) {
    const title = clean(typeof item === "string" ? item : item?.title, 100);
    if (title.length < 4) continue;
    const key = title.toLowerCase();
    if (seenTitles.has(key)) continue;
    seenTitles.add(key);
    titles.push({
      title,
      angle: clean(typeof item === "object" ? item?.angle : "", 24),
    });
    if (titles.length === 10) break;
  }
  if (!titles.length) return null;

  const description = String(data.description ?? "").replace(/\r\n/g, "\n").trim().slice(0, 5000);

  const seenTags = new Set();
  const hashtags = [];
  for (const item of asList(data.hashtags)) {
    const tag = cleanHashtag(item);
    if (!tag || seenTags.has(tag.toLowerCase())) continue;
    seenTags.add(tag.toLowerCase());
    hashtags.push(tag);
    if (hashtags.length === 24) break;
  }

  const thumbnailText = asList(data.thumbnailText)
    .map((item) => clean(item, 40))
    .filter(Boolean)
    .slice(0, 5);

  return {
    titles,
    description,
    hashtags,
    thumbnailText,
    brief,
  };
}

/* ------------------------------------------------------------------ */
/* Draft mode — no model connected. A real scaffold, clearly labelled. */

const STOP_WORDS = new Set([
  "the", "a", "an", "and", "about", "with", "from", "that", "this", "for", "into",
  "our", "new", "made", "song", "film", "single", "album", "music", "video",
]);

function coreSubject(topic) {
  const core = topic
    .split(/\s+[—–-]\s*|\s*[—–]\s*|\s*\|\s*|:\s+|,\s+/)[0]
    .replace(/[.!?]+$/, "")
    .trim();
  return core || topic.replace(/[.!?]+$/, "").trim();
}

/** Trim to a character budget on a word boundary. */
function fit(text, max) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.5 ? cut.slice(0, space) : cut).replace(/[,;:.–—-]+$/, "")}…`;
}

function hashtagFor(word) {
  return `#${word.toLowerCase().replace(/[^a-z0-9]/g, "")}`;
}

/** A labelled scaffold built only from the brief. Used when no key is present. */
export function draftFromBrief(brief, variation = 1) {
  const core = coreSubject(brief.topic);
  const short = fit(core, 66);
  const lead = fit(core, 44);
  const kind = brief.type;
  const genre = brief.genre ? fit(brief.genre.split(/[,/]/)[0].trim(), 24) : "";

  const titleBank = [
    short,
    `Inside ${lead}`,
    `Why we made ${lead}`,
    `${lead}, in one ${kind === "short film" ? "shot" : "take"}`,
    `The ${kind} we almost scrapped`,
    genre ? `${genre} for the drive home` : `For the drive home: ${lead}`,
    `${lead} — the whole take`,
    `Everything that went into ${lead}`,
    `${lead} — first look`,
    `A ${kind} called ${lead}`,
  ];
  const angles = [
    "name-first", "process", "why", "form", "story",
    "mood", "story", "process", "first-look", "name-first",
  ];
  const offset = (variation - 1) % titleBank.length;
  const titles = titleBank.map((title, index) => ({
    title: titleBank[(index + offset) % titleBank.length],
    angle: angles[(index + offset) % angles.length],
  }));

  const description = [
    `${short} — a ${genre ? `${genre} ` : ""}${kind}.`,
    "",
    "[Hook: one sentence on what this is and why it exists. The version you would say out loud, not the version a label would write.]",
    "",
    "[Second paragraph: the detail only you know — the hour, the room, the take that stayed in.]",
    "",
    brief.details || "Credits: [add names]",
    "",
    "—",
    "Links: [link]",
    "Next: [link]",
  ].join("\n");

  const topicTags = core
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 2 && !STOP_WORDS.has(word))
    .slice(0, 7)
    .map(hashtagFor);

  const genreTags = genre
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 2)
    .slice(0, 3)
    .map(hashtagFor);

  const formatTags = {
    song: ["#newmusic", "#independentartist", "#newrelease", "#songwriter", "#nowplaying"],
    album: ["#newalbum", "#albumrelease", "#newmusic", "#independentartist", "#nowplaying"],
    "short film": ["#shortfilm", "#indiefilm", "#filmmaking", "#shortfilmcommunity", "#filmmaker"],
    "music video": ["#musicvideo", "#filmmaking", "#newmusicvideo", "#independentartist", "#nowplaying"],
  }[kind] ?? ["#newmusic", "#independentartist", "#newrelease"];

  const hashtags = [
    ...new Set([
      ...formatTags,
      ...topicTags,
      ...genreTags,
      "#studiolife",
      "#behindthescenes",
      "#independentfilm",
      "#newrelease",
    ]),
  ].slice(0, 18);

  const thumbnailText = [
    short.split(" ").slice(0, 3).join(" ").toUpperCase(),
    {
      song: "OUT NOW",
      album: "ALBUM OUT NOW",
      "short film": "A SHORT FILM",
      "music video": "NEW VIDEO",
    }[kind] ?? `${kind.toUpperCase()} OUT NOW`,
    brief.tone === "playful" ? "MADE THIS MESS" : "WATCH IT LOUD",
  ];

  return {
    titles,
    description,
    hashtags,
    thumbnailText,
    brief,
  };
}
