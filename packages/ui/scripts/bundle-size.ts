/**
 * Measures the browser bundle of a page with the atoms and one chart.
 *
 *     pnpm --filter @isagentready/ui bundle-size
 *
 * The script builds `test/fixtures/bundle/atoms-and-gauge.tsx` with minification and prints the
 * raw and gzip size of each chunk. The entry chunk loads first. The chart renderer is a separate
 * chunk that loads after the chart mounts.
 */
import path from "node:path";
import { gzipSync } from "node:zlib";
import viteReact from "@vitejs/plugin-react";
import { build, type Rolldown } from "vite-plus";

const entry = path.join(import.meta.dirname, "../test/fixtures/bundle/atoms-and-gauge.tsx");

const isOutput = (value: unknown): value is Rolldown.RolldownOutput =>
  typeof value === "object" && value !== null && "output" in value;

const kilobytes = (bytes: number): string => `${(bytes / 1024).toFixed(1)} KiB`;

const result = await build({
  configFile: false,
  logLevel: "silent",
  plugins: [viteReact()],
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: {
    write: false,
    minify: true,
    rollupOptions: { input: entry },
  },
});

const chunks = (Array.isArray(result) ? result : [result])
  .filter(isOutput)
  .flatMap((output) => output.output)
  .flatMap((chunk) => (chunk.type === "chunk" ? [chunk] : []));

let initialRaw = 0;
let initialGzip = 0;
for (const chunk of chunks) {
  const raw = Buffer.byteLength(chunk.code);
  const gzip = gzipSync(chunk.code, { level: 9 }).byteLength;
  if (chunk.isEntry) {
    initialRaw += raw;
    initialGzip += gzip;
  }
  process.stdout.write(
    `${chunk.isEntry ? "entry" : "lazy "} ${chunk.fileName}: ${kilobytes(raw)} raw, ${kilobytes(gzip)} gzip\n`,
  );
}
process.stdout.write(`first load: ${kilobytes(initialRaw)} raw, ${kilobytes(initialGzip)} gzip\n`);
