import { defineConfig } from "vite-plus";

/**
 * The parity lane: the transport against recordings of the Elixir transport
 * outside the repository. `tooling/test-parity.sh` starts it only when
 * `OUTBOUND_TRANSPORT_RECORDINGS` names a directory.
 */
export default defineConfig({
  test: {
    include: ["**/*.test.ts"],
    testTimeout: 600_000,
  },
});
