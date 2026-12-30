import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

let server;
let ThinkingCorner;
let ThinkingCornerProvider;

before(async () => {
  server = await createServer({
    appType: "custom",
    server: { middlewareMode: true, ws: false, watch: null },
  });
  ({ default: ThinkingCorner, ThinkingCornerProvider } = await server.ssrLoadModule("/src/ThinkingCorner.jsx"));
});

after(async () => server?.close());

test("an empty provider keeps its children visible and the queue trigger hidden", () => {
  const html = renderToStaticMarkup(createElement(ThinkingCornerProvider, {
    theme: "glass",
    showQueue: true,
  }, createElement("main", null, "Workspace")));

  assert.equal(html, "<main>Workspace</main>");
});

test("a settled glass corner renders an action alongside the status", () => {
  const html = renderToStaticMarkup(createElement(ThinkingCorner, {
    status: "Export ready",
    theme: "glass",
    position: "bottom-left",
    action: { label: "Download", onClick() {} },
  }));

  assert.match(html, /class="tc-shell [^"]*tc-glass" data-position="bottom-left"/);
  assert.match(html, /<button type="button" class="tc-control tc-action">Download<\/button>/);
});

test("a busy corner keeps the completion action hidden", () => {
  const html = renderToStaticMarkup(createElement(ThinkingCorner, {
    status: "Exporting",
    busy: true,
    action: { label: "Download", onClick() {} },
  }));

  assert.doesNotMatch(html, /<button/);
});
