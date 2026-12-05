import test from "node:test";
import assert from "node:assert/strict";

import worker from "../src/worker.js";

const brief = {
  type: "song",
  topic: "Neon Tide — a synth-pop single about leaving a city at 4am",
  genre: "synth-pop",
  tone: "plainspoken",
  audience: "late-night listeners",
  details: "Out 12 December. Mixed by Theo Lune.",
};

const payload = {
  titles: [
    { title: "Leaving the city at 4am", angle: "story" },
    { title: "4am is the honest hour", angle: "quote" },
  ],
  description: "Neon Tide is a synth-pop single about the drive home.\n\nMixed by Theo Lune.",
  hashtags: ["#synthpop", "#neon tide"],
  thumbnailText: ["4AM", "NEON TIDE"],
};

function completion(content, status = 200) {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function withFetch(handler, run) {
  const original = globalThis.fetch;
  globalThis.fetch = handler;
  try {
    return await run();
  } finally {
    globalThis.fetch = original;
  }
}

let ip = 0;
function post(body) {
  ip += 1;
  return new Request("https://desk.test/api/generate", {
    method: "POST",
    headers: { "content-type": "application/json", "cf-connecting-ip": `198.51.100.${ip}` },
    body: JSON.stringify(body),
  });
}

const env = { AI_API_KEY: "test-key", AI_BASE_URL: "https://models.test/v1/", AI_MODEL: "test-model" };

test("status reports the configured model without leaking the key", async () => {
  const response = await worker.fetch(new Request("https://desk.test/api/status"), env);
  const data = await response.json();
  assert.equal(data.serverKey, true);
  assert.equal(data.model, "test-model");
  assert.equal(data.endpoint, "https://models.test/v1");
  assert.ok(!JSON.stringify(data).includes("test-key"));
});

test("model path sends the brief and normalizes a fenced reply", async () => {
  let seen;
  await withFetch(
    async (url, init) => {
      seen = { url: String(url), init };
      return completion(`\`\`\`json\n${JSON.stringify(payload)}\n\`\`\``);
    },
    async () => {
      const response = await worker.fetch(post({ brief, mode: "model" }), env);
      assert.equal(response.status, 200);
      const data = await response.json();
      assert.equal(data.source, "model");
      assert.equal(data.model, "test-model");
      assert.equal(data.result.titles.length, 2);
      assert.deepEqual(data.result.hashtags, ["#synthpop", "#neontide"]);
      assert.equal(data.result.thumbnailText.length, 2);
    }
  );

  assert.equal(seen.url, "https://models.test/v1/chat/completions");
  assert.equal(seen.init.method, "POST");
  assert.equal(seen.init.headers.authorization, "Bearer test-key");

  const sent = JSON.parse(seen.init.body);
  assert.equal(sent.model, "test-model");
  assert.match(sent.messages[0].content, /release desk/);
  assert.match(sent.messages[1].content, /Neon Tide/);
  assert.match(sent.messages[1].content, /Out 12 December/);
});

test("a key supplied by the browser is used when the server has none", async () => {
  let auth;
  await withFetch(
    async (url, init) => {
      auth = init.headers.authorization;
      return completion(JSON.stringify(payload));
    },
    async () => {
      const response = await worker.fetch(
        post({ brief, mode: "model", modelConfig: { apiKey: "browser-key", baseUrl: "https://other.test/v1", model: "mini" } }),
        {}
      );
      assert.equal(response.status, 200);
      const data = await response.json();
      assert.equal(data.model, "mini");
    }
  );
  assert.equal(auth, "Bearer browser-key");
});

test("no key returns a typed error the UI can act on", async () => {
  await withFetch(
    async () => {
      throw new Error("should not be called");
    },
    async () => {
      const response = await worker.fetch(post({ brief, mode: "model" }), {});
      assert.equal(response.status, 400);
      assert.equal((await response.json()).error, "no_key");
    }
  );
});

test("upstream failures surface as model_error, unusable output as bad_output", async () => {
  await withFetch(
    async () => new Response("nope", { status: 500 }),
    async () => {
      const response = await worker.fetch(post({ brief, mode: "model" }), env);
      assert.equal(response.status, 502);
      const data = await response.json();
      assert.equal(data.error, "model_error");
      assert.equal(data.upstreamStatus, 500);
    }
  );

  await withFetch(
    async () => completion("I'd be happy to help with that release!"),
    async () => {
      const response = await worker.fetch(post({ brief, mode: "model" }), env);
      assert.equal(response.status, 502);
      assert.equal((await response.json()).error, "bad_output");
    }
  );
});

test("an empty topic is rejected before any model call", async () => {
  await withFetch(
    async () => {
      throw new Error("should not be called");
    },
    async () => {
      const response = await worker.fetch(post({ brief: { topic: " " }, mode: "model" }), env);
      assert.equal(response.status, 400);
      assert.equal((await response.json()).error, "invalid_brief");
    }
  );
});

test("draft mode never touches the network", async () => {
  await withFetch(
    async () => {
      throw new Error("should not be called");
    },
    async () => {
      const response = await worker.fetch(post({ brief, mode: "draft" }), {});
      assert.equal(response.status, 200);
      const data = await response.json();
      assert.equal(data.source, "draft");
      assert.equal(data.result.titles.length, 10);
    }
  );
});

test("unknown api routes answer JSON, not the asset handler", async () => {
  const response = await worker.fetch(new Request("https://desk.test/api/nope"), {});
  assert.equal(response.status, 404);
  assert.equal((await response.json()).error, "not_found");
});
