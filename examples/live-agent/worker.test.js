import assert from "node:assert/strict";
import { test } from "node:test";
import worker from "./worker.js";

const DEMO = "https://demo.test";
const GATEWAY = "https://ai.johnnywon.com/chat";

function request(body = { city: "Tokyo" }, headers = {}) {
  return new Request(`${DEMO}/api/run`, {
    method: "POST",
    headers: { "content-type": "application/json", "cf-connecting-ip": "192.0.2.1", ...headers },
    body: JSON.stringify(body),
  });
}

function environment(gateway = async () => { throw new Error("Unexpected model request"); }) {
  return {
    GATEWAY_KEY: "test-gateway-key",
    GATEWAY: { fetch: gateway },
    RATE_LIMITER: { limit: async () => ({ success: true }) },
    RUN_BUDGET: { limit: async () => ({ success: true }) },
  };
}

function tools(...names) {
  return Response.json({
    content: names.map((name) => ({ type: "tool_use", id: `id-${name}`, name, input: {} })),
  });
}

async function events(response) {
  assert.match(response.headers.get("content-type"), /^application\/x-ndjson/);
  const text = await response.text();
  assert.ok(text.endsWith("\n"));
  return text.trimEnd().split("\n").map(JSON.parse);
}

const weather = {
  current: { temperature_2m: 12.5, wind_speed_10m: 8, weather_code: 1 },
};

test("runs both real tools in at most three model turns using the gateway binding", async (t) => {
  const requests = [];
  const replies = [
    tools("getTime"),
    tools("getWeather"),
    Response.json({ content: [{ type: "text", text: "Tokyo is 12.5 °C with wind at 8 km/h." }] }),
  ];
  const env = environment(async (url, init) => {
    assert.equal(url, GATEWAY);
    assert.equal(init.headers["x-app-name"], "thinking-corner");
    assert.equal(init.headers.authorization, "Bearer test-gateway-key");
    requests.push(JSON.parse(init.body));
    return replies.shift();
  });
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input);
    assert.equal(url.origin + url.pathname, "https://api.open-meteo.com/v1/forecast");
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      latitude: "35.6762",
      longitude: "139.6503",
      current: "temperature_2m,wind_speed_10m,weather_code",
      temperature_unit: "celsius",
      wind_speed_unit: "kmh",
    });
    return Response.json(weather);
  });

  const response = await worker.fetch(request(), env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(requests.length, 1);
  const stream = await events(response);
  assert.deepEqual(stream.map(({ type, name, state }) => [type, name, state]), [
    ["thinking", undefined, undefined],
    ["tool", "getTime", "running"],
    ["tool", "getTime", "done"],
    ["tool", "getWeather", "running"],
    ["tool", "getWeather", "done"],
    ["answer", undefined, undefined],
  ]);
  assert.match(stream[2].result.localTime, /^\d{1,2}:\d{2}\s[AP]M$/);
  assert.equal(stream[2].result.timeZone, "Asia/Tokyo");
  assert.deepEqual(stream[4].result, {
    city: "Tokyo", temperatureC: 12.5, windKmh: 8, weatherCode: 1,
  });
  assert.equal(stream[5].text, "Tokyo is 12.5 °C with wind at 8 km/h.");
  assert.equal(requests.length, 3);
  assert.ok(requests.every((body) => body.max_tokens === 256 && body.stream === false));
  assert.deepEqual(requests[0].tools.map(({ name }) => name), ["getTime", "getWeather"]);
  assert.deepEqual(requests[1].tools.map(({ name }) => name), ["getWeather"]);
  assert.deepEqual(requests[2].tool_choice, { type: "none" });
  assert.deepEqual(requests[2].messages.at(-1).content, [{
    type: "tool_result",
    tool_use_id: "id-getWeather",
    content: JSON.stringify(stream[4].result),
  }]);
});

test("uses fixed HTTPS for local development and ignores extra model tool input", async (t) => {
  const env = environment();
  delete env.GATEWAY;
  const requests = [];
  t.mock.method(globalThis, "fetch", async (input, init) => {
    const url = new URL(input);
    if (url.href === GATEWAY) {
      requests.push(JSON.parse(init.body));
      if (requests.length === 1) {
        return Response.json({ content: [
          { type: "tool_use", id: "weather", name: "getWeather", input: { url: "https://example.invalid", city: "Other" } },
          { type: "tool_use", id: "time", name: "getTime", input: {} },
        ] });
      }
      return Response.json({ content: [{ type: "text", text: "Cleveland has mild weather." }] });
    }
    assert.equal(url.origin, "https://api.open-meteo.com");
    assert.equal(url.searchParams.get("latitude"), "41.4993");
    return Response.json(weather);
  });
  const result = await events(await worker.fetch(request({ city: "Cleveland" }), env));
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[1].messages[1].content[0], { type: "tool_use", id: "weather", name: "getWeather", input: {} });
  assert.equal(result.at(-1).type, "answer");
});

test("rejects invalid requests before consuming the run budget", async () => {
  const env = environment();
  env.RATE_LIMITER.limit = async () => assert.fail("Rate limiter should not be called");
  const cases = [
    [new Request(`${DEMO}/api/run`), 405],
    [request({ city: "Tokyo" }, { origin: "https://other.test" }), 403],
    [request({ city: "Tokyo" }, { "sec-fetch-site": "cross-site" }), 403],
    [request({ city: "Tokyo" }, { "content-type": "text/plain" }), 415],
    [request({ city: "tokyo" }), 400],
    [request({ city: "Tokyo", prompt: "other input" }), 400],
    [request({ city: "Tokyo", ignored: "x".repeat(300) }), 413],
    [request({ city: "Tokyo" }, { "content-length": "999" }), 413],
    [new Request(`${DEMO}/api/run`, {
      method: "POST", headers: { "content-type": "application/json" }, body: "{invalid",
    }), 400],
  ];

  for (const [input, status] of cases) {
    const response = await worker.fetch(input, env);
    assert.equal(response.status, status);
    assert.equal((await events(response))[0].type, "error");
  }
});

test("applies the IP limit before the colocated budget and fails closed", async () => {
  const env = environment();
  const keys = [];
  env.RATE_LIMITER.limit = async ({ key }) => {
    keys.push(key);
    return { success: false };
  };
  env.RUN_BUDGET.limit = async () => assert.fail("Budget should not be called");
  let response = await worker.fetch(request(), env);
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("retry-after"), "60");
  assert.deepEqual(keys, ["192.0.2.1"]);

  env.RATE_LIMITER.limit = async () => ({ success: true });
  env.RUN_BUDGET.limit = async ({ key }) => {
    keys.push(key);
    return { success: false };
  };
  response = await worker.fetch(request(), env);
  assert.equal(response.status, 429);
  assert.deepEqual(keys, ["192.0.2.1", "thinking-corner"]);

  delete env.RUN_BUDGET;
  response = await worker.fetch(request(), env);
  assert.equal(response.status, 503);
});

test("fails a malformed or unsupported tool request without executing a tool", async (t) => {
  t.mock.method(globalThis, "fetch", async () => assert.fail("Unexpected outbound call"));
  const env = environment(async () => tools("fetchUrl"));
  const result = await events(await worker.fetch(request(), env));
  assert.equal(result.length, 2);
  assert.deepEqual(result[0], { type: "thinking" });
  assert.equal(result[1].type, "error");
});

test("reports upstream failures without exposing the gateway response", async () => {
  const env = environment(async () => new Response("private upstream diagnostic", { status: 500 }));
  const result = await events(await worker.fetch(request(), env));
  assert.deepEqual(result, [
    { type: "thinking" },
    { type: "error", message: "The model gateway is unavailable. Try again." },
  ]);
});

test("sends thinking before the model responds and cancels the upstream request", async () => {
  let signal;
  const env = environment(async (_url, init) => {
    signal = init.signal;
    return new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
  });
  const response = await worker.fetch(request(), env);
  const reader = response.body.getReader();
  const first = await reader.read();
  assert.equal(new TextDecoder().decode(first.value), '{"type":"thinking"}\n');
  await reader.cancel();
  assert.equal(signal.aborted, true);
});

test("passes other paths to the assets binding", async () => {
  const home = new Request(DEMO);
  const env = { ASSETS: { fetch: async (value) => {
    assert.equal(value, home);
    return new Response("Demo assets");
  } } };
  assert.equal(await (await worker.fetch(home, env)).text(), "Demo assets");
});
