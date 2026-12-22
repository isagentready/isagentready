/** Hostile texts of a scanned site, for the tests of the report and the scan page. */
import * as Str from "effect/String";

const longValue = Str.repeat(50_000)("A");

/** Every text a scanned site can control, with markup, a script URL and invisible characters. */
export const hostileText = {
  markup: '<img src=x onerror="alert(1)"><script>alert(2)</script>',
  scriptUrl: "javascript:alert(3)",
  dataUrl: "data:text/html,<script>alert(4)</script>",
  long: longValue,
  controls: "before\u0000\u0007\u001b[31mafter",
  bidi: "safe‮txt.exe",
  placeholder: "%{domain} and %{count}",
} as const;
