# WebMCP, August 2026: research notes

Compiled 2026-08-27 for the blog post `webmcp-live-in-chatgpt-and-codex-what-changed-august-2026`. Every item below was verified against the linked primary source on that date.

## Timeline

| Date | Event | Source |
|------|-------|--------|
| 2025-08 | Patrick Brosset (Microsoft Edge) proposes WebMCP; Microsoft and Google co-edit in the W3C Web Machine Learning CG | https://patrickbrosset.com/articles/2026-02-23-webmcp-updates-clarifications-and-next-steps/ |
| 2025-10-21 | ChatGPT Atlas launches (macOS) | https://en.wikipedia.org/wiki/ChatGPT_Atlas |
| 2026-02-10 | First W3C draft, Chrome 146 early preview | https://developer.chrome.com/blog/webmcp-epp |
| 2026-05-27 | Spec PR #184 moves the `modelContext` getter from `Navigator` to `Document` | https://github.com/webmachinelearning/webmcp/pull/184 |
| 2026-06-09 | Chrome origin trial announced (from Chrome 149) | https://developer.chrome.com/blog/ai-webmcp-origin-trial |
| 2026-07-21 | `getTools()` specced | spec repo commit log |
| 2026-08-05 | Shopify: WebMCP live on every Liquid storefront and Hydrogen developer preview, no opt-in | https://shopify.dev/changelog/webmcp-liquid-hydrogen |
| 2026-08-06 | Cloudflare developer preview: edge-injected bridge registers tool packs on `document.modelContext` | https://blog.cloudflare.com/webmcp/ |
| 2026-08-09 | ChatGPT Atlas stops working; browser folded into the ChatGPT desktop app | https://help.openai.com/en/articles/20001371-evolving-atlas-into-chatgpt-for-browser-based-agentic-work |
| 2026-08-12 | Spec repo gains `implementation-status.md` | https://github.com/webmachinelearning/webmcp/blob/main/implementation-status.md |
| 2026-08-14 | `executeTool()` specced; 2026-08-19 `AbortSignal` integration | spec repo commit log |
| 2026-08-25 | OpenAI: "site tools" (WebMCP) in the ChatGPT desktop built-in browser for ChatGPT Work and Codex, plus ChatGPT Sites; WebMCP Challenge opens (deadline 3 Sep, winners 23 Sep) | https://learn.chatgpt.com/docs/webmcp, https://learn.chatgpt.com/docs/changelog, https://openai.com/webmcp-challenge/ |
| 2026-08-26 | Spec implementation status lists ChatGPT Desktop (PR #258) | spec repo commit log |

## OpenAI site tools: constraints

- Desktop app built-in browser only; ChatGPT Work and Codex; GPT-5.6 Sol and Terra (Luna disabled); not in Enterprise or Edu workspaces.
- "Site tools" entry in the address bar lists tool definitions and a recently-used log.
- Every invocation gets a safety review; consequential actions still require confirmation. Disable via Settings > Browser > Permissions.
- Docs quote: "Website-provided tool definitions and results are untrusted content."
- learn.chatgpt.com registers `search_openai_docs`, `lookup_page`, `lookup_context`, `navigate_to_page`, `generate_custom_guide`.

## Implementation status (spec repo, 2026-08-26)

Chrome: origin trial from 149. Edge: origin trial in 150. Brave: experimental in Leo. ChatGPT Desktop: supported. Firefox and Safari: standards-position issues open, no implementation.

## Scanner finding (checkpoint 4.1)

Production scans on the morning of 2026-08-27 returned "No WebMCP signals found" for learn.chatgpt.com, colourpop.com and allbirds.com, all of which register tools at runtime. Detection was fixed the same day (fallback-expression regex, Shopify adapter fingerprint, webmcp-named scripts fetched first). Verified passing afterwards with the checker: learn.chatgpt.com, colourpop.com, allbirds.com, and the Dutch/European Liquid stores tonyschocolonely.com, scotch-soda.com, patta.nl, seepje.com, kingsofindigo.com, rains.com, gimber.com, representclo.com (mudjeans.eu also carries it, but the company went bankrupt in August 2026, so do not cite it). Headless or non-Liquid stores (gymshark.com, loavies.com, daily-paper.com, ganni.com, skims.com) carry no adapter:

- Shopify Liquid stores ship an inline loader that checks `typeof (document.modelContext || navigator?.modelContext)?.registerTool == "function"` and only then loads `https://cdn.shopify.com/storefront/webmcp/webmcp-0.1.1.js` (65 KB). Tools: `search_catalog`, `browse_store`, `get_product`, `show_variant`, `get_cart`, `update_cart`, `cancel_cart`, `proceed_to_checkout`, `manage_orders`, `search_shop_policies_and_faqs`.
- learn.chatgpt.com registers from `/_astro/WebMcp.astro_*.js`, the 10th of 11 script tags, using `document?.modelContext ?? navigator?.modelContext`.
- gymshark.com is headless (no WebMCP); radar.cloudflare.com returned 403 to curl.

Discovery remains the structural point: none of these sites publish a manifest, and the tools are only observable from inside a WebMCP-capable browser after the page's scripts run.
