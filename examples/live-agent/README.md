# Local time and weather

The [planned demo URL](https://thinking-corner.roguerobots.com/) serves the React app and its Worker together. The [GitHub Pages demo](https://johnnywon.github.io/thinking_corner/) still plays a recording.

Choose Cleveland, London, New York or Tokyo. The model requests the city's local time and current weather. The corner follows the two calls and the final answer.

## Run locally

Use Node 22 or later and Wrangler 4. From the repository root, install the locked dependencies and build the app.

```sh
npm ci
npm run build:agent
```

Put the shared gateway bearer in `examples/live-agent/.dev.vars` as `GATEWAY_KEY`. Keep it out of Vite variables. The local Worker sends model requests to the gateway. Runs use the gateway account's model allowance.

```sh
cd examples/live-agent
wrangler dev --local
```

Open the local URL printed by Wrangler. After changing the React app, rebuild it with `npm run build:agent` from the repository root. Run `npm test` there for offline tests.

## Deploy

Use the Cloudflare account that owns the `model-gateway` Worker and the demo hostname. From `examples/live-agent` with a fresh build, set the production secret and deploy.

```sh
wrangler secret put GATEWAY_KEY --env production
wrangler deploy --env production
```

The production Worker calls `model-gateway` through the `GATEWAY` service binding. Its rate limits allow three runs per IP and twelve total per minute at each Cloudflare location. These limits do not impose a global spending cap.

`POST /api/run` accepts JSON such as `{"city":"Tokyo"}` and streams newline-delimited JSON. The stream ends with an answer or an error. The client accepts no free-form prompts.

[Open-Meteo](https://open-meteo.com/) supplies the weather data under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The example uses its [noncommercial API](https://open-meteo.com/en/terms).
