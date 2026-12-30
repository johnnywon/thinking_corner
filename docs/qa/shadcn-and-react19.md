# shadcn and React 19

December 30, 2026. Next.js 16.5.3 App Router with Cache Components, React and React DOM 19.3.1, strict TypeScript, and shadcn 4.24.1. The fresh app used `/private/tmp` with 233 GiB free because the agent-builds volume was unavailable.

| Install | Result |
| --- | --- |
| `npx shadcn@latest add https://johnnywon.github.io/thinking_corner/r/thinking-corner.json` | Created the shadcn config and installed the component and AI SDK helper. The component and provider rendered in development. Strict TypeScript inferred `useCorner()` as `never` and treated optional corner props as required. |
| `npm install thinking-corner` | npm returned `E404`. The package has no public npm registry entry. |
| `npm install https://github.com/johnnywon/thinking_corner/releases/download/v0.2.0/thinking-corner-0.2.0.tgz` | Installed the package and its declarations. The component and provider rendered, and Next.js reported a prerender error for `Date.now()` in the component's state initializer. |

The copied source now carries JSDoc types. The elapsed timer samples the clock in its client effect, and provider actions capture timestamps before updating state.

The regenerated shadcn item and a locally packed npm tarball both passed the Next.js production build, including TypeScript and static prerendering. Chromium showed the direct corner and the provider's start, update and finish states on both routes with zero browser errors.

The public v0.2.0 release tarball still contains the original clock code.
