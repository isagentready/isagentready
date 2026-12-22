/** A view without a layout. The browser test calls its bridge from outside. */
import { connectBridge, parentPort } from "../../src/bridge.ts";

const bridge = connectBridge({
  port: parentPort(window),
  appInfo: { name: "probe", version: "1.0.0" },
  displayModes: ["fullscreen"],
  handlers: {
    onHostContext: () => {
      document.body.dataset["state"] = "connected";
    },
    onToolResult: () => undefined,
  },
});
Reflect.set(window, "bridge", bridge);
