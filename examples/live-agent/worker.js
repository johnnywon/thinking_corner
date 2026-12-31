const GATEWAY_URL = "https://ai.johnnywon.com/chat";
const WEATHER_URL = "https://api.open-meteo.com/v1/forecast";
const MAX_BODY_BYTES = 256;
const BODY_TIMEOUT_MS = 5000;
const RUN_TIMEOUT_MS = 25000;
const MAX_TURNS = 3;
const MAX_TOKENS = 256;

const CITIES = {
  Cleveland: { latitude: 41.4993, longitude: -81.6944, timeZone: "America/New_York" },
  "New York": { latitude: 40.7128, longitude: -74.006, timeZone: "America/New_York" },
  Tokyo: { latitude: 35.6762, longitude: 139.6503, timeZone: "Asia/Tokyo" },
  London: { latitude: 51.5072, longitude: -0.1276, timeZone: "Europe/London" },
};

const TOOLS = [
  { name: "getTime", description: "Get the selected city's current local time. Takes no arguments." },
  { name: "getWeather", description: "Get the selected city's current weather. Takes no arguments." },
].map((tool) => ({
  ...tool,
  input_schema: { type: "object", properties: {}, additionalProperties: false },
}));

const EVENT_HEADERS = {
  "content-type": "application/x-ndjson; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
};

class DemoError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

function errorResponse(message, status, headers = {}) {
  return new Response(JSON.stringify({ type: "error", message }) + "\n", {
    status,
    headers: { ...EVENT_HEADERS, ...headers },
  });
}

function isCrossSite(request, origin) {
  const site = request.headers.get("sec-fetch-site");
  const assertedOrigin = request.headers.get("origin");
  return site === "cross-site" || site === "same-site" ||
    (assertedOrigin !== null && assertedOrigin !== origin);
}

async function readCity(request) {
  const mediaType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (mediaType !== "application/json") {
    throw new DemoError("Use application/json.", 415);
  }
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) {
    throw new DemoError("Request body is too large.", 413);
  }
  if (!request.body) throw new DemoError("Select a city.", 400);

  const reader = request.body.getReader();
  const buffer = new Uint8Array(MAX_BODY_BYTES);
  let length = 0;
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    void reader.cancel().catch(() => {});
  }, BODY_TIMEOUT_MS);
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (timedOut) throw new DemoError("Request body timed out.", 408);
      if (done) break;
      if (length + value.byteLength > MAX_BODY_BYTES) {
        throw new DemoError("Request body is too large.", 413);
      }
      buffer.set(value, length);
      length += value.byteLength;
    }
    const body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, length)));
    if (body && typeof body === "object" && Object.keys(body).length === 1 &&
        typeof body.city === "string" && Object.hasOwn(CITIES, body.city)) {
      return body.city;
    }
    throw new DemoError("Select a city.", 400);
  } catch (error) {
    if (error instanceof DemoError) throw error;
    throw new DemoError("Send a valid JSON city selection.", 400);
  } finally {
    clearTimeout(timeout);
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function getTime(city) {
  const { timeZone } = CITIES[city];
  const localTime = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format();
  return { city, localTime, timeZone };
}

async function getWeather(city, signal) {
  const { latitude, longitude } = CITIES[city];
  const url = new URL(WEATHER_URL);
  url.search = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    current: "temperature_2m,wind_speed_10m,weather_code",
    temperature_unit: "celsius",
    wind_speed_unit: "kmh",
  });
  const response = await fetch(url, { signal, redirect: "manual" });
  if (!response.ok) throw new DemoError("Weather is unavailable. Try again.");
  const { current } = await response.json();
  const temperatureC = current?.temperature_2m;
  const windKmh = current?.wind_speed_10m;
  const weatherCode = current?.weather_code;
  if (!Number.isFinite(temperatureC) || !Number.isFinite(windKmh) || !Number.isInteger(weatherCode)) {
    throw new DemoError("Weather is unavailable. Try again.");
  }
  return { city, temperatureC, windKmh, weatherCode };
}

async function modelTurn(env, messages, remaining, signal) {
  const tools = remaining.length ? remaining : TOOLS;
  const init = {
    method: "POST",
    headers: {
      authorization: `Bearer ${env.GATEWAY_KEY}`,
      "content-type": "application/json",
      "x-app-name": "thinking-corner",
    },
    body: JSON.stringify({
      system: "Use both tools for the selected city before answering. Use the actual tool results to give the local time and weather in two short sentences. The tools take empty arguments.",
      messages,
      stream: false,
      max_tokens: MAX_TOKENS,
      tools,
      tool_choice: { type: remaining.length ? "any" : "none" },
    }),
    signal,
    redirect: "manual",
  };
  const response = env.GATEWAY
    ? await env.GATEWAY.fetch(GATEWAY_URL, init)
    : await fetch(GATEWAY_URL, init);
  if (!response.ok) throw new DemoError("The model gateway is unavailable. Try again.");
  const { content } = await response.json();
  if (!Array.isArray(content)) throw new DemoError("The model returned an invalid response. Try again.");
  return content;
}

function checkedToolCalls(blocks, remaining, usedIds) {
  const available = new Set(remaining.map(({ name }) => name));
  const calls = blocks.filter((block) => block?.type === "tool_use");
  if (!calls.length || calls.length > available.size) {
    throw new DemoError("The model did not request the expected tools. Try again.");
  }
  for (const call of calls) {
    if (!available.delete(call.name) || typeof call.id !== "string" || !call.id ||
        call.id.length > 128 || usedIds.has(call.id)) {
      throw new DemoError("The model requested an invalid tool. Try again.");
    }
    usedIds.add(call.id);
  }
  return calls;
}

async function runAgent(city, env, signal, emit) {
  const messages = [{ role: "user", content: `What are the current local time and weather in ${city}?` }];
  const completed = new Set();
  const usedIds = new Set();

  for (let turn = 0; turn < MAX_TURNS; turn += 1) {
    signal.throwIfAborted();
    const remaining = TOOLS.filter(({ name }) => !completed.has(name));
    const blocks = await modelTurn(env, messages, remaining, signal);
    if (!remaining.length) {
      if (blocks.some((block) => block?.type === "tool_use")) {
        throw new DemoError("The model requested an invalid tool. Try again.");
      }
      const text = blocks
        .filter((block) => block?.type === "text" && typeof block.text === "string")
        .map(({ text }) => text)
        .join("\n")
        .trim();
      if (!text) throw new DemoError("The model did not return an answer. Try again.");
      emit({ type: "answer", text });
      return;
    }

    const calls = checkedToolCalls(blocks, remaining, usedIds);
    const results = [];
    for (const { name, id } of calls) {
      signal.throwIfAborted();
      emit({ type: "tool", name, state: "running" });
      const result = name === "getTime" ? getTime(city) : await getWeather(city, signal);
      completed.add(name);
      emit({ type: "tool", name, state: "done", result });
      results.push({ type: "tool_result", tool_use_id: id, content: JSON.stringify(result) });
    }
    messages.push(
      { role: "assistant", content: calls.map(({ name, id }) => ({ type: "tool_use", name, id, input: {} })) },
      { role: "user", content: results },
    );
  }
  throw new DemoError("The model run reached its turn limit. Try again.");
}

function eventStream(request, city, env) {
  const encoder = new TextEncoder();
  const abort = new AbortController();
  const stop = () => abort.abort();
  let cancelled = false;

  const stream = new ReadableStream({
    start(controller) {
      const emit = (event) => {
        if (!cancelled) controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
      };
      request.signal.addEventListener("abort", stop, { once: true });
      if (request.signal.aborted) stop();
      const timeout = setTimeout(stop, RUN_TIMEOUT_MS);
      emit({ type: "thinking" });
      void runAgent(city, env, abort.signal, emit)
        .catch((error) => {
          if (!abort.signal.aborted && !(error instanceof DemoError)) {
            const category = error instanceof SyntaxError ? "invalid upstream JSON"
              : error instanceof TypeError ? "fetch or response type error"
                : "unexpected error";
            console.warn("thinking-corner run failed", category);
          }
          const message = abort.signal.aborted
            ? "The demo timed out. Try again."
            : error instanceof DemoError ? error.message : "The demo could not finish. Try again.";
          emit({ type: "error", message });
        })
        .finally(() => {
          clearTimeout(timeout);
          request.signal.removeEventListener("abort", stop);
          if (!cancelled) controller.close();
        });
    },
    cancel() {
      cancelled = true;
      stop();
    },
  });
  return new Response(stream, { headers: EVENT_HEADERS });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== "/api/run") {
      return env.ASSETS ? env.ASSETS.fetch(request) : new Response("Not found", { status: 404 });
    }
    if (request.method !== "POST") return errorResponse("Use POST.", 405, { allow: "POST" });
    if (isCrossSite(request, url.origin)) return errorResponse("Cross-site requests are blocked.", 403);

    let city;
    try {
      city = await readCity(request);
    } catch (error) {
      return errorResponse(error.message, error.status ?? 400);
    }
    if (!env.GATEWAY_KEY || !env.RATE_LIMITER || !env.RUN_BUDGET) {
      return errorResponse("The demo is unavailable.", 503);
    }

    try {
      const client = request.headers.get("cf-connecting-ip") || "unknown";
      const clientLimit = await env.RATE_LIMITER.limit({ key: client });
      if (!clientLimit.success) return errorResponse("Too many runs. Try again in a minute.", 429, { "retry-after": "60" });
      const totalLimit = await env.RUN_BUDGET.limit({ key: "thinking-corner" });
      if (!totalLimit.success) return errorResponse("The demo is busy. Try again in a minute.", 429, { "retry-after": "60" });
    } catch {
      return errorResponse("The demo is unavailable.", 503);
    }

    return eventStream(request, city, env);
  },
};
