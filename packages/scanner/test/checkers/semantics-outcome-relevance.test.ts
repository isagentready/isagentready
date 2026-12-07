/**
 * The cases of `semantics_outcome_relevance_test.exs`, with the same names and
 * assertions. The parity test also compares the complete result of each page
 * with the Elixir result.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { checkSemantics } from "../../src/checkers/semantics.ts";
import { checkpointMetadata, retiredCheckpointIds, updatesBetween } from "../../src/methodology.ts";
import { checkpointCount } from "../../src/scoring.ts";
import { checkpoint, details } from "./semantics/support.ts";

describe("checkpoint 3.2 heading outcomes", () => {
  it("independent sections may each have a meaningful h1", () => {
    const html = `<main>
  <section><h1>Product overview</h1><h2>Capabilities</h2></section>
  <section><h1>Customer stories</h1><h2>Results</h2></section>
</main>
`;
    expect(checkpoint(html, "3.2").status).toBe("pass");
  });

  it("empty headings remain reportable", () => {
    expect(checkpoint("<main><h1>Product overview</h1><h2> </h2></main>", "3.2").status).toBe(
      "partial",
    );
  });

  it("a genuine downward level skip remains reportable", () => {
    expect(
      checkpoint("<main><h1>Product overview</h1><h3>Capabilities</h3></main>", "3.2").status,
    ).toBe("partial");
  });

  it("ignores headings in non-rendered and hidden content", () => {
    for (const html of [
      `<script>const markup = "<h1>Fake</h1>"</script>`,
      `<h1 hidden>Invisible</h1>`,
      `<div aria-hidden="true"><h1>Invisible</h1></div>`,
      `<template><h1>Template heading</h1></template>`,
    ]) {
      const entry = checkpoint(html, "3.2");
      expect(entry.status, html).toBe("fail");
      expect(entry.score, html).toBe(0);
    }
  });

  it("treats decoded non-breaking whitespace as an empty heading", () => {
    const entry = checkpoint("<h1>&nbsp;</h1>", "3.2");
    expect(entry.status).toBe("partial");
    expect(entry.score).toBeLessThan(entry.max_score);
  });

  it("hidden headings do not mask a visible hierarchy skip", () => {
    const html = `<h1>Page</h1><h2 hidden>Hidden section</h2><h3>Visible subsection</h3>`;
    expect(checkpoint(html, "3.2").status).toBe("partial");
  });
});

describe("checkpoint 3.3 usable semantic structure", () => {
  it("a usable main with a meaningful heading passes without ornamental landmarks", () => {
    const entry = checkpoint(
      "<main><h1>Account settings</h1><p>Manage your profile and sign-in details.</p></main>",
      "3.3",
    );
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(entry.max_score);
  });

  it("multiple empty landmark tags do not earn credit through quantity", () => {
    const entry = checkpoint(
      "<header></header><nav></nav><main></main><section></section><footer></footer>",
      "3.3",
    );
    expect(entry.status).toBe("fail");
    expect(entry.score).toBe(0);
  });

  it("a main inside a hidden ancestor cannot earn semantic structure credit", () => {
    for (const wrapper of [
      `<div hidden>%{content}</div>`,
      `<div aria-hidden="true">%{content}</div>`,
      `<div style="visibility: hidden">%{content}</div>`,
    ]) {
      const html = Str.replace("%{content}", "<main><h1>Invisible</h1></main>")(wrapper);
      const entry = checkpoint(html, "3.3");
      expect(entry.status, html).toBe("fail");
      expect(entry.score, html).toBe(0);
    }
  });
});

describe("checkpoint 3.4 useful landmarks", () => {
  it("native landmarks earn full credit without redundant aria", () => {
    const html = `<header>Site header</header>
<nav><a href="/">Home</a></nav>
<main><h1>Documentation</h1><p>Start building.</p></main>
<footer>Legal information</footer>
`;
    const entry = checkpoint(html, "3.4");
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(entry.max_score);
  });

  it("aria roles can create landmarks missing from native markup", () => {
    const html = `<div role="banner">Site header</div>
<div role="navigation"><a href="/">Home</a></div>
<main><h1>Documentation</h1><p>Start building.</p></main>
`;
    const entry = checkpoint(html, "3.4");
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(entry.max_score);
  });

  it("labels distinguish repeated navigation landmarks", () => {
    const distinguished = `<header>Site header</header>
<nav aria-label="Primary"><a href="/">Home</a></nav>
<main><h1>Documentation</h1></main>
<nav aria-label="Footer"><a href="/privacy">Privacy</a></nav>
`;
    const ambiguous = Str.replaceAll(/ aria-label="[^"]+"/g, "")(distinguished);
    expect(checkpoint(distinguished, "3.4").status).toBe("pass");
    expect(checkpoint(ambiguous, "3.4").status).toBe("partial");
  });

  it("empty, hidden, and aria-hidden regions do not earn landmark credit", () => {
    const html = `<header></header>
<nav hidden>Hidden navigation</nav>
<main aria-hidden="true">Hidden main</main>
<footer style="display: none">Hidden footer</footer>
`;
    const entry = checkpoint(html, "3.4");
    expect(entry.status).toBe("fail");
    expect(entry.score).toBe(0);
  });

  it("article headers and footers are not document landmarks", () => {
    const html = `<article><header>Story</header><footer>Author</footer></article>
<main>Body</main>
`;
    expect(checkpoint(html, "3.4").status).toBe("partial");
  });

  it("explicit role suppression and overrides replace native roles", () => {
    const html = `<header role="none">Decorative header</header>
<nav role="region" aria-label="Resources">Resources</nav>
<main>Main content</main>
<footer>Footer content</footer>
`;
    const entry = checkpoint(html, "3.4");
    expect(entry.status).toBe("pass");
    expect(details(entry)).not.toContain("banner");
    expect(details(entry)).toContain("region");
  });

  it("aria-labelledby takes precedence over aria-label for repeated landmarks", () => {
    const html = `<span id="shared">Shared navigation</span>
<header>Header</header>
<main>Main</main>
<nav aria-labelledby="shared" aria-label="Primary">First</nav>
<nav aria-labelledby="shared" aria-label="Secondary">Second</nav>
`;
    expect(checkpoint(html, "3.4").status).toBe("partial");
  });

  it("aria-labelledby names preserve IDREF token order", () => {
    const html = `<span id="a">Account</span><span id="b">Settings</span>
<header>Header</header><main>Main</main>
<nav aria-labelledby="a b">First</nav>
<nav aria-labelledby="b a">Second</nav>
`;
    expect(checkpoint(html, "3.4").status).toBe("pass");
  });

  it("aria-label is the fallback when aria-labelledby has no usable target", () => {
    const html = `<header>Header</header><main>Main</main>
<nav aria-labelledby="missing" aria-label="Primary">First</nav>
<nav aria-labelledby="also-missing" aria-label="Secondary">Second</nav>
`;
    expect(checkpoint(html, "3.4").status).toBe("pass");
  });

  it("invalid role tokens preserve native semantics", () => {
    const html = `<header role="invalid">Header</header>
<nav>Navigation</nav>
<main>Main</main>
`;
    const entry = checkpoint(html, "3.4");
    expect(entry.status).toBe("pass");
    expect(details(entry)).toContain("banner");
  });

  it("the first recognized non-landmark role suppresses later role tokens", () => {
    const html = `<header>Header</header>
<main>Main</main>
<div role="button navigation">Action</div>
`;
    const entry = checkpoint(html, "3.4");
    expect(entry.status).toBe("partial");
    expect(details(entry)).not.toContain("navigation");
  });

  it("accessible descendant names make icon navigation meaningful", () => {
    const ariaLabel = `<header>Header</header><main>Main</main>
<nav><a href="/" aria-label="Home"><svg></svg></a></nav>
`;
    const ariaLabelledby = `<span id="home-label" hidden>Home</span>
<header>Header</header><main>Main</main>
<nav><a href="/" aria-labelledby="home-label"><svg></svg></a></nav>
`;
    expect(checkpoint(ariaLabel, "3.4").status).toBe("pass");
    expect(checkpoint(ariaLabelledby, "3.4").status).toBe("pass");
  });

  it("empty text alternatives do not make empty navigation meaningful", () => {
    const html = `<header>Header</header><main>Main</main>
<nav><a href="/"><img alt=""></a></nav>
`;
    expect(checkpoint(html, "3.4").status).toBe("partial");
  });

  it("referenced image alternatives make icon navigation meaningful", () => {
    const html = `<span id="home-label"><img alt="Home"></span>
<header>Header</header><main>Main</main>
<nav><a href="/" aria-labelledby="home-label"><svg></svg></a></nav>
`;
    expect(checkpoint(html, "3.4").status).toBe("pass");
  });

  it("naming-prohibited generic elements cannot manufacture landmark content", () => {
    const html = `<header>Header</header><main>Main</main>
<nav><span aria-label="Phantom"></span></nav>
`;
    expect(checkpoint(html, "3.4").status).toBe("partial");
  });

  it("placeholder anchors cannot manufacture landmark content with an ARIA label", () => {
    const placeholder = `<header>Header</header><main>Main</main>
<nav><a aria-label="Phantom"></a></nav>
`;
    const realLink = `<header>Header</header><main>Main</main>
<nav><a href="/" aria-label="Home"><svg></svg></a></nav>
`;
    expect(checkpoint(placeholder, "3.4").status).toBe("partial");
    expect(checkpoint(realLink, "3.4").status).toBe("pass");
  });
});

describe("checkpoint 3.7 locale-aware vague link text", () => {
  it("English pages report exact English vague terms", () => {
    const html = `<html lang="en"><a href="/a">Click here</a><a href="/b">Read more</a></html>`;
    expect(checkpoint(html, "3.7").status).toBe("fail");
  });

  it("Dutch pages report exact Dutch vague terms", () => {
    const html = `<html lang="nl-NL"><a href="/a">Klik hier</a><a href="/b">Lees meer</a></html>`;
    expect(checkpoint(html, "3.7").status).toBe("fail");
  });

  it("unknown locales use a small exact-match fallback", () => {
    const html = `<html lang="fy">
  <a href="/a">Klik hier</a>
  <a href="/b">Read more about account security</a>
</html>
`;
    const entry = checkpoint(html, "3.7");
    expect(entry.status).toBe("fail");
    expect(entry.score).toBe(5);
  });

  it("parses unquoted case-insensitive regional language attributes", () => {
    expect(checkpoint(`<html lang=NL-nl><a href=/x>Meer</a></html>`, "3.7").status).toBe("fail");
    expect(checkpoint(`<HTML LANG=EN-us><a href=/x>More</a></HTML>`, "3.7").status).toBe("fail");
  });

  it("ignores hidden anchors and anchor-shaped script text", () => {
    for (const html of [
      `<html lang="en"><a href="/x" hidden>Click here</a></html>`,
      `<html lang="en"><script>const value = '<a href="/x">Click here</a>';</script></html>`,
    ]) {
      const entry = checkpoint(html, "3.7");
      expect(entry.status, html).toBe("skip");
      expect(entry.max_score, html).toBe(0);
    }
  });

  it("normalizes decoded whitespace before exact vague-text matching", () => {
    expect(checkpoint(`<html lang="en"><a href="/x">Read&nbsp;more</a></html>`, "3.7").status).toBe(
      "fail",
    );
  });

  it("scores only anchors that retain usable link semantics", () => {
    for (const html of [
      `<html lang="en"><a>Click here</a></html>`,
      `<html lang="en"><a href="/" role="button">Click here</a></html>`,
    ]) {
      const entry = checkpoint(html, "3.7");
      expect(entry.status, html).toBe("skip");
      expect(entry.max_score, html).toBe(0);
    }
    expect(checkpoint(`<html lang="en"><a href="/">Click here</a></html>`, "3.7").status).toBe(
      "fail",
    );
  });

  it("focusable native links ignore presentational role overrides", () => {
    for (const role of ["none", "presentation"]) {
      const html = `<html lang="en"><a href="/x" role="${role}">Click here</a></html>`;
      expect(checkpoint(html, "3.7").status, role).toBe("fail");
    }
    const button = `<html lang="en"><a href="/x" role="button">Click here</a></html>`;
    expect(checkpoint(button, "3.7").status).toBe("skip");
  });
});

describe("checkpoint 3.9 accessible form labels", () => {
  it("accepts explicit, wrapping, aria-label, and valid aria-labelledby labels", () => {
    const html = `<form>
  <label for="email">Email address</label>
  <input id="email" type="email">
  <label>Telephone <input type="tel" name="phone"></label>
  <input type="text" name="nickname" aria-label="Display name">
  <span id="password-label">Password</span>
  <input type="password" aria-labelledby="password-label">
</form>
`;
    const entry = checkpoint(html, "3.9");
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(entry.max_score);
  });

  it("placeholder and title alone are not accessible labels", () => {
    const html = `<form>
  <input type="email" placeholder="Email address">
  <input type="tel" title="Telephone number">
</form>
`;
    const entry = checkpoint(html, "3.9");
    expect(entry.status).toBe("fail");
    expect(entry.score).toBe(0);
  });

  it("aria-labelledby must reference a non-empty existing target", () => {
    const html = `<form>
  <span id="empty-label"></span>
  <input type="email" aria-labelledby="missing-label">
  <input type="tel" aria-labelledby="empty-label">
</form>
`;
    const entry = checkpoint(html, "3.9");
    expect(entry.status).toBe("fail");
    expect(entry.score).toBe(0);
  });

  it("a wrapping label must itself provide meaningful text", () => {
    const entry = checkpoint(`<form><label><input type="email"></label></form>`, "3.9");
    expect(entry.status).toBe("fail");
    expect(entry.score).toBe(0);
  });

  it("hidden explicit labels do not provide an exposed name", () => {
    for (const label of [
      `<label for="field" hidden>Email</label>`,
      `<label for="field"><span aria-hidden="true">Email</span></label>`,
    ]) {
      const html = `${label}<input id="field" type="email">`;
      expect(checkpoint(html, "3.9").status, html).toBe("fail");
    }
  });

  it("a wrapping label labels only its single labelable descendant", () => {
    const entry = checkpoint(`<label>Email<input type="email"><input type="tel"></label>`, "3.9");
    expect(entry.status).toBe("fail");
    expect(entry.score).toBe(0);
  });

  it("directly referenced hidden text can provide an accessible name", () => {
    const html = `<span id="field-label" hidden>Email address</span>
<input type="email" aria-labelledby="field-label">
`;
    expect(checkpoint(html, "3.9").status).toBe("pass");
  });

  it("a for label does not also label a different nested control", () => {
    const html = `<label for="outside">Email<input id="inside" type="email"></label>
<input id="outside" type="tel">
`;
    const entry = checkpoint(html, "3.9");
    expect(entry.status).toBe("partial");
    expect(entry.score).toBe(5);
  });

  it("a matching for label may contain its labeled control", () => {
    const html = `<label for="email">Email<input id="email" type="email"></label>`;
    expect(checkpoint(html, "3.9").status).toBe("pass");
  });

  it("image alternative text can label a form control", () => {
    const html = `<label for="email"><img alt="Email"></label><input id="email" type="email">`;
    expect(checkpoint(html, "3.9").status).toBe("pass");
  });

  it("all HTML labelable descendants participate in wrapping-label ownership", () => {
    for (const competingControl of [
      "<button>Help</button>",
      `<input type="submit" value="Help">`,
      `<meter value="1">Progress</meter>`,
      "<output>Result</output>",
      `<progress value="1">Progress</progress>`,
      "<select><option>Help</option></select>",
      "<textarea>Help</textarea>",
    ]) {
      const html = `<label>Email${competingControl}<input type="email"></label>`;
      const entry = checkpoint(html, "3.9");
      expect(entry.status, html).toBe("fail");
      expect(entry.score, html).toBe(0);
    }
  });

  it("referenced image alternatives can name form controls", () => {
    const html = `<span id="email-label"><img alt="Email"></span><input type="email" aria-labelledby="email-label">`;
    expect(checkpoint(html, "3.9").status).toBe("pass");
  });
});

describe("checkpoint 3.10 input-purpose applicability", () => {
  it("recognized personal, address, payment, and account fields require autocomplete", () => {
    const html = `<form>
  <input type="email" name="email">
  <input type="text" name="street_address">
  <input type="text" name="card_number">
  <input type="text" name="account_number">
  <input type="password" name="password">
</form>
`;
    const entry = checkpoint(html, "3.10");
    expect(entry.status).toBe("fail");
    expect(entry.score).toBe(0);
  });

  it("recognized purpose tokens pass", () => {
    const html = `<form>
  <input type="email" name="email" autocomplete="email">
  <input type="text" name="street_address" autocomplete="shipping street-address">
  <input type="text" name="card_number" autocomplete="section-checkout cc-number">
  <input type="password" name="password" autocomplete="current-password">
</form>
`;
    const entry = checkpoint(html, "3.10");
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(entry.max_score);
  });

  it("search, coupon, feedback, and autocomplete-off fields skip", () => {
    const html = `<form>
  <input type="search" name="search">
  <input type="text" name="coupon_code">
  <textarea name="feedback"></textarea>
  <input type="email" name="email" autocomplete="off">
</form>
`;
    const entry = checkpoint(html, "3.10");
    expect(entry.status).toBe("skip");
    expect(entry.max_score).toBe(0);
  });

  it("camel-case utility fields and non-interactive inputs skip", () => {
    const html = `<form>
  <input type="text" name="searchQuery">
  <input type="text" name="couponCode">
  <input type="hidden" name="email">
  <input type="email" name="backupEmail" autocomplete=" OFF ">
</form>
`;
    const entry = checkpoint(html, "3.10");
    expect(entry.status).toBe("skip");
    expect(entry.max_score).toBe(0);
  });

  it("camel-case personal and payment identifiers are applicable", () => {
    const html = `<form>
  <input type="text" name="firstName">
  <input type="text" id="cardNumber">
</form>
`;
    const entry = checkpoint(html, "3.10");
    expect(entry.status).toBe("fail");
    expect(entry.score).toBe(0);
  });

  it("invalid autocomplete token sequences do not earn credit", () => {
    const entry = checkpoint(
      `<form><input type="email" autocomplete="bogus email extra"></form>`,
      "3.10",
    );
    expect(entry.status).toBe("fail");
    expect(entry.score).toBe(0);
  });

  it("autocomplete tokens are ASCII case-insensitive", () => {
    expect(
      checkpoint(`<form><input type="email" autocomplete="EMAIL"></form>`, "3.10").status,
    ).toBe("pass");
  });

  it("recipient tokens apply only to digital contact purposes", () => {
    const html = `<form><input type="text" name="firstName" autocomplete="home name"></form>`;
    expect(checkpoint(html, "3.10").status).toBe("fail");
  });

  it("explicit valid purposes and native types outrank descriptor exclusions", () => {
    const explicit = `<form>
  <input type="email" name="coupon" autocomplete="email">
  <input type="password" name="feedback" autocomplete="current-password">
</form>
`;
    const native = `<form><input type="email" name="coupon"></form>`;
    expect(checkpoint(explicit, "3.10").status).toBe("pass");
    expect(checkpoint(native, "3.10").status).toBe("fail");
  });

  it("bare product and organization names are not personal-name evidence", () => {
    for (const label of ["Product name", "Organization name"]) {
      const entry = checkpoint(
        `<form><label>${label}<input type="text" name="name"></label></form>`,
        "3.10",
      );
      expect(entry.status, label).toBe("skip");
      expect(entry.max_score, label).toBe(0);
    }
  });

  it("standard organization autocomplete is recognized", () => {
    const html = `<input type="text" name="organization" autocomplete="ORGANIZATION">`;
    expect(checkpoint(html, "3.10").status).toBe("pass");
  });

  it("ambiguous standalone ordering and family tokens do not establish applicability", () => {
    for (const name of ["last_updated", "first", "family_plan"]) {
      const entry = checkpoint(`<label>Metadata<input type="text" name="${name}"></label>`, "3.10");
      expect(entry.status, name).toBe("skip");
      expect(entry.max_score, name).toBe(0);
    }
  });

  it("combined personal-name identifiers remain applicable", () => {
    for (const name of ["firstName", "lastName"]) {
      const entry = checkpoint(`<input type="text" name="${name}">`, "3.10");
      expect(entry.status, name).toBe("fail");
      expect(entry.score, name).toBe(0);
    }
  });
});

describe("current methodology retirements", () => {
  it("current scans omit retired semantic checkpoints while historical metadata resolves", () => {
    const emittedIds = Arr.map(
      checkSemantics("<main><h1>Example</h1></main>").checkpoints,
      (entry) => entry.id,
    );
    expect(emittedIds).not.toContain("3.8");
    expect(emittedIds).not.toContain("3.16");
    expect(checkpointMetadata("3.8", "2026-08-29")?.score_role).toBe("core");
    expect(checkpointMetadata("3.16", "2026-08-29")?.score_role).toBe("core");
    expect(Arr.sort(retiredCheckpointIds(), Str.Order)).toEqual(
      Arr.sort(["2.5", "3.8", "3.16", "4.2", "4.8"], Str.Order),
    );
    expect(checkpointCount("semantics")).toBe(emittedIds.length);
  });

  it("records revisions and retirements in the current methodology update", () => {
    const update = updatesBetween("2026-08-29", "2026-09-02");
    for (const id of ["3.2", "3.3", "3.4", "3.7", "3.9", "3.10"]) {
      expect(update.revised, id).toContain(id);
    }
    for (const id of ["3.8", "3.16"]) {
      expect(update.retired, id).toContain(id);
    }
  });
});
