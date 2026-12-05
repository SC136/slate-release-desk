import {
  SYSTEM_PROMPT,
  buildUserPrompt,
  draftFromBrief,
  normalizeBrief,
  normalizeResult,
  parseModelJson,
} from "./brief.js";

const DEFAULT_BASE_URL = "https://freebuff.com/api/v1/paid";
const DEFAULT_MODEL = "gpt-4o-mini";
const MAX_BODY_BYTES = 8_000;
const MODEL_TIMEOUT_MS = 45_000;

const RATE_LIMIT = { limit: 30, windowMs: 60 * 60 * 1000 };
const hits = new Map();

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    },
  });
}

function rateLimited(key) {
  const now = Date.now();
  const entry = hits.get(key);
  if (!entry || now - entry.start > RATE_LIMIT.windowMs) {
    hits.set(key, { start: now, count: 1 });
    if (hits.size > 500) {
      for (const [k, v] of hits) if (now - v.start > RATE_LIMIT.windowMs) hits.delete(k);
    }
    return false;
  }
  entry.count += 1;
  return entry.count > RATE_LIMIT.limit;
}

function resolveModel(env, overrides) {
  const baseUrl = String(overrides?.baseUrl || env.AI_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, "");
  const model = String(overrides?.model || env.AI_MODEL || DEFAULT_MODEL);
  const key = env.AI_API_KEY || String(overrides?.apiKey || "");
  return { baseUrl, model, key };
}

async function callModel({ baseUrl, model, key, brief, variation }) {
  if (!/^https:\/\//i.test(baseUrl)) throw new HttpError(400, "bad_endpoint", "The model endpoint must be an https URL.");

  let response;
  try {
    response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.9,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: buildUserPrompt(brief, variation) },
        ],
      }),
      signal: AbortSignal.timeout(MODEL_TIMEOUT_MS),
    });
  } catch (error) {
    const timedOut = error?.name === "TimeoutError" || error?.name === "AbortError";
    throw new HttpError(
      504,
      timedOut ? "model_timeout" : "model_unreachable",
      timedOut ? "The model did not answer in time." : "Could not reach the model endpoint."
    );
  }

  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).slice(0, 300);
    const hint =
      response.status === 401 || response.status === 403
        ? "The model rejected that key."
        : response.status === 429
          ? "The model is rate-limiting us. Try again shortly."
          : "The model returned an error.";
    throw new HttpError(502, "model_error", hint, { upstreamStatus: response.status, detail });
  }

  const payload = await response.json().catch(() => null);
  const text = payload?.choices?.[0]?.message?.content;
  const content = Array.isArray(text) ? text.map((part) => part?.text ?? "").join("") : text;

  const parsed = parseModelJson(content);
  if (!parsed) throw new HttpError(502, "bad_output", "The model did not return usable JSON. Try again.");
  return parsed;
}

class HttpError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

async function generate(request, env) {
  const type = request.headers.get("content-type") || "";
  if (!type.includes("application/json")) {
    return json({ error: "bad_request", message: "Send JSON." }, 415);
  }

  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) {
    return json({ error: "too_large", message: "That brief is too long." }, 413);
  }

  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ error: "bad_request", message: "That body is not valid JSON." }, 400);
  }

  const { brief, errors } = normalizeBrief(body?.brief);
  if (errors.length) return json({ error: "invalid_brief", message: errors[0] }, 400);

  const variation = Math.min(Math.max(Number(body?.variation) || 1, 1), 20);
  const mode = body?.mode === "draft" ? "draft" : "model";
  const started = Date.now();

  if (mode === "draft") {
    return json({
      source: "draft",
      model: null,
      elapsedMs: Date.now() - started,
      result: draftFromBrief(brief, variation),
    });
  }

  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  if (rateLimited(ip)) {
    return json(
      { error: "rate_limited", message: "That is a lot of ideas in one hour. Try again later." },
      429,
      { "retry-after": "600" }
    );
  }

  const config = resolveModel(env, body?.modelConfig);
  if (!config.key) {
    return json(
      {
        error: "no_key",
        message: "No model connected. Add a key, or write a draft scaffold instead.",
      },
      400
    );
  }

  try {
    const parsed = await callModel({ ...config, brief, variation });
    const result = normalizeResult(parsed, brief);
    if (!result) throw new HttpError(502, "bad_output", "The model's answer was missing titles. Try again.");
    return json({ source: "model", model: config.model, elapsedMs: Date.now() - started, result });
  } catch (error) {
    if (error instanceof HttpError) {
      return json(
        { error: error.code, message: error.message, ...error.extra },
        error.status
      );
    }
    throw error;
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    try {
      if (url.pathname === "/api/status") {
        const config = resolveModel(env, null);
        return json({
          ok: true,
          model: config.model,
          endpoint: config.baseUrl,
          serverKey: Boolean(env.AI_API_KEY),
        });
      }

      if (url.pathname === "/api/generate") {
        if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
        return await generate(request, env);
      }

      if (url.pathname.startsWith("/api/")) return json({ error: "not_found" }, 404);
    } catch (error) {
      console.error("slate: unhandled", error?.stack || error);
      return json(
        { error: "server_error", message: "The desk hit an unexpected error." },
        500
      );
    }

    return env.ASSETS.fetch(request);
  },
};
