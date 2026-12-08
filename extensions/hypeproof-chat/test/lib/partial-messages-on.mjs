// UX W1 (REQ-0445) — preload (`node --import`) that runs test/orchestrator-switch.smoke.mjs with partial-text streaming
// on, as the chat panel runs the coach. The smoke file itself is not changed: its one import of ../src/sdkCoach.ts is
// pointed at partial-messages-on-shim.mjs, which calls the real runSdkCoach with `partialMessages: true`.
// Every other module (the smoke's helpers, sdkCoach's own siblings) resolves as usual.

import { registerHooks } from "node:module";

const SHIM = new URL("./partial-messages-on-shim.mjs", import.meta.url).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "../src/sdkCoach.ts" && context.parentURL?.endsWith("/test/orchestrator-switch.smoke.mjs")) {
      return { url: SHIM, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
