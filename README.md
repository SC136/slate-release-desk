# Slate — release copy desk

**One brief in, a publishable YouTube release kit out.** Slate is a small internal tool for an
independent film and music studio: paste one line about the song or short film you are putting out,
and it writes ten titles, a description with credits and links, fourteen to eighteen hashtags, and
three thumbnail lines — each with its own copy button.

It is one Cloudflare Worker and one hand-written page. No framework, no build step for the UI, no
database.

- **Live:** https://slate-6n5y2t-preview.freebuff.site
- **Repo:** https://github.com/SC136/slate-release-desk
- **Demo:** [demo/slate-demo.webm](demo/slate-demo.webm) — a short pass over the deployed page: example brief, the sheet, the model panel

```
brief ──▶ POST /api/generate ──▶ model (any OpenAI-compatible API)
                                        │
                                        ▼
                        titles · description · hashtags · thumbnail text
```

## What it actually does

- **Ten titles, ten angles.** Story, question, number, place, quote, contrast, name-first, series.
  Each title carries its angle label and a live character count (turns amber past 70).
- **A description with structure.** Hook paragraph, a making-of paragraph, a credits block built only
  from names you supplied, then links. It writes `[release date]`-style placeholders instead of
  inventing facts.
- **Hashtags, mixed on purpose.** Roughly five broad, seven niche topic/mood, three studio/series.
- **Thumbnail text** that survives at phone size, two to four words.
- **Draft mode.** With no key connected, the desk still returns a labelled scaffold assembled from
  your brief, so the tool is useful before anyone has an API key.
- **Copy all**, **another pass** (same brief, deliberately different angles), and the last eight
  briefs kept in this browser's localStorage. Nothing is written to the server.

## Run it

```bash
npm install
npm run dev          # http://127.0.0.1:8787
```

Open the page and press **Use an example**, or type your own brief. With no key configured it writes
a draft scaffold and tells you so.

### Connect a real model

Two options, both already wired:

1. **Server key** (recommended for a team): put an `AI_API_KEY` in `.dev.vars` locally, or set the
   same name in the host's secret store. `AI_BASE_URL` and `AI_MODEL` default to
   `https://freebuff.com/api/v1/paid` and `gpt-4o-mini`; point them at OpenAI, Groq, OpenRouter,
   Together — anything that speaks `POST /chat/completions`.
2. **A key per person**: click the model chip, paste an endpoint, model and key. It is held in
   `sessionStorage` for that tab only and sent to `/api/generate` with each request.

```bash
cp .dev.vars.example .dev.vars   # then fill AI_API_KEY
```

### Checks

```bash
npm run check    # syntax + 15 tests: parsing, validation, draft mode, and the model path
npm run build    # wrangler dry-run bundle into dist/
```

The model-path tests stub `fetch`, so they run with no API key: they assert the outgoing request
(endpoint, bearer token, brief in the prompt) and the handling of a fenced reply, an upstream 500,
prose instead of JSON, and a missing key. What they cannot do is judge copy quality — that needs a
real key and a human.

### Deploy

```bash
npm run build && npm run deploy   # with your own Cloudflare account
```

`deploy.json` is a manifest for hosts that take prebuilt Worker code plus an asset directory
(`dist/worker.js` + `./public`). After the first deploy, add `AI_API_KEY` as a secret so server-side
generation works for everyone.

## API

```http
GET  /api/status
→ { "ok": true, "model": "gpt-4o-mini", "endpoint": "https://…", "serverKey": true }

POST /api/generate
{
  "brief":  { "topic": "…", "type": "song|album|short film|music video",
              "tone": "plainspoken|cinematic|playful|deadpan|hyped",
              "genre": "…", "audience": "…", "details": "…" },
  "mode":   "model" | "draft",
  "variation": 1,
  "modelConfig": { "baseUrl": "https://…", "model": "…", "apiKey": "…" }   // optional
}
→ { "source": "model", "model": "gpt-4o-mini", "elapsedMs": 9412,
    "result": { "titles": [{ "title": "…", "angle": "story" }],
                "description": "…", "hashtags": ["#…"], "thumbnailText": ["…"] } }
```

Guards that exist because this is a public endpoint: 280/600-character input caps, an 8 KB body
limit, 30 generations per IP per hour per isolate, a 45-second model timeout, and defensive JSON
extraction (models like to wrap answers in prose or code fences). Errors come back as
`{ "error": "no_key" | "model_error" | "bad_output" | "rate_limited" | …, "message": "…" }`.

## How I built it, and what I'd add next

I picked the idea machine over the release page and the release bot because it is the one that earns
its keep every week: the copy under an upload is the same four deliverables every time, it is the
slowest part of a release, and it is easy to get generically wrong.

**The build.** It started as a single Worker route plus a page, and stayed that way. The prompt is
the product, so it lives in `src/brief.js` as a house-style sheet — a banned-phrase list, a rule that
the model may never invent a fact and must emit `[placeholders]` instead, an explicit angle spread
for the ten titles, a description skeleton (hook / making-of / credits / links), and a hashtag mix
ratio. The response contract is strict JSON, but the parser tolerates code fences, chatter and
trailing commas, because models do all three. The front end is plain DOM with `textContent` only, so
nothing a model writes can become markup. Draft mode is not a demo afterthought: it is the honest
answer to "what does this do before we have a key", and it keeps the tool usable offline.

**Tools.** Wrangler/workerd for a real Workers runtime locally, the bundled Node test runner for the
parser and draft logic, GitHub CLI for the repo, and a Freebuff Sites deploy for the live link.
Model calls go through any OpenAI-compatible endpoint, with the Freebuff paid API as the default.

**Next, in the order I'd actually build it.**
1. **Title scoring** — a second cheap pass that rates each title for curiosity vs. clarity, so the
   desk can put three options on top instead of ten flat ones.
2. **Brief presets** — save the studio's own voice ("deadpan, no exclamation marks, always credit the
   mixer") per person, instead of retyping `details` each release.
3. **Thumbnail frames** — pipe the three lines into a still from the video with the actual type
   treatment, so you can judge them as thumbnails, not as text.
4. **YouTube Data API** — read the channel's last upload, draft the copy from its metadata, and post
   the description and tags with one approval click. That is where the eleven minutes actually go.
5. **Shared library** — move history from localStorage to D1 so the studio can reuse a title angle
   that worked instead of rediscovering it.

## Layout

```
src/worker.js     routes, model call, rate limit, error shapes
src/brief.js      prompt, validation, JSON extraction, draft generator
public/           index.html, styles.css, app.js  (no build step)
test/             parser / validation / draft-mode tests
```

Built for the Studio Tool brief.
