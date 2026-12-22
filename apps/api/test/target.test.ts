import { describe, expect, it } from "@effect/vitest";
import { globallyRoutable } from "@isagentready/outbound-transport/address-policy";
import { parseAddress } from "@isagentready/outbound-transport/ip-address";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { toAsciiHost } from "../src/scans/asciiHost.ts";
import {
  boundScanInput,
  compareTarget,
  normalizeCompareInput,
  pageTarget,
  publicDomain,
  scanTarget,
} from "../src/scans/target.ts";

describe("publicDomain", () => {
  it("normalizes a route domain as `PublicScanRoutes.normalize_domain/1`", () => {
    expect(
      Arr.map(
        [
          "example.com",
          "WWW.Example.com",
          "https://www.example.com/x",
          " example.com ",
          "dotted.example.",
          "https://WWW.Dotted.Example./x",
          "bücher.example。",
        ],
        publicDomain,
      ),
    ).toEqual([
      "example.com",
      "example.com",
      "example.com",
      "example.com",
      "dotted.example",
      "dotted.example",
      "bücher.example",
    ]);
    expect(publicDomain("")).toBeUndefined();
    expect(publicDomain(".")).toBeUndefined();
  });

  it("canonicalizes non-canonical IDNA host forms to match scanTarget", () => {
    for (const input of [
      "ｅxample.com",
      "https://ｅxample.com/path",
      "exa\u00admple.com",
      "ｗｗｗ.example.com",
      "https://w\u00adww.ｅxample.com.",
    ]) {
      expect(publicDomain(input)).toBe("example.com");
    }

    for (const input of ["bu\u0308cher.example", "bü\u00adcher.example", "bücher.ｅxample"]) {
      expect(publicDomain(input)).toBe("bücher.example");
    }

    expect(publicDomain("xn--bcher-kva.example")).toBe("bücher.example");
  });

  it("removes only one trailing dot", () => {
    expect(publicDomain("example.com..")).toBe("example.com.");
    expect(publicDomain("https://bücher.example.。")).not.toBe("bücher.example");
  });

  it("treats each IDNA label separator as a dot", () => {
    expect(publicDomain("example。com")).toBe("example.com");
    expect(publicDomain("bücher．example")).toBe("bücher.example");
  });
});

describe("scanTarget", () => {
  it("normalizes a URL to the website origin and domain", () => {
    expect(scanTarget("  Example.COM/path?q=1#x ")).toEqual({
      ok: true,
      url: "https://example.com/",
      domain: "example.com",
    });
    expect(scanTarget("http://www.example.com:8080/a")).toEqual({
      ok: true,
      url: "http://example.com/",
      domain: "example.com",
    });
    expect(scanTarget("https://www.WWW.example.org/x")).toEqual({
      ok: true,
      url: "https://example.org/",
      domain: "example.org",
    });
    // The lower case is `String.downcase/1`, as in the website rows of Phoenix:
    // a final capital sigma becomes U+03C3, not U+03C2.
    expect(scanTarget("WWW.ΟΣ-1.gr")).toMatchObject({ ok: true, domain: "οσ-1.gr" });
    expect(publicDomain("WWW.ΟΣ-1.gr")).toBe("οσ-1.gr");
    expect(scanTarget("HTTPS://Sub.Example.co.uk")).toEqual({
      ok: true,
      url: "https://sub.example.co.uk/",
      domain: "sub.example.co.uk",
    });
  });

  it("refuses a host that is a private address without its `www.` labels", () => {
    expect(scanTarget("www.127.0.0.1")).toEqual({
      ok: false,
      message: "Cannot scan local or private addresses",
    });
    expect(scanTarget("http://www.www.10.0.0.8/")).toEqual({
      ok: false,
      message: "Cannot scan local or private addresses",
    });
  });

  it("refuses the inputs that `validate_scan_url_format/1` refuses", () => {
    const messages = Arr.map(
      [
        "",
        "   ",
        "ftp://example.com",
        "javascript://example.com",
        "localhost",
        "http://localhost:4000",
        "127.0.0.1",
        "http://10.0.0.8/",
        "192.168.1.1",
        "http://[::1]/",
        "nodot",
        "https://exa mple.com",
        `https://${Str.repeat(2050)("a")}.com`,
        "https://user:pw@example.com",
        "https://example.com:99999",
      ],
      (input) => {
        const target = scanTarget(input);
        return target.ok ? "ok" : target.message;
      },
    );
    expect(messages).toEqual([
      "Please enter a URL",
      "Please enter a URL",
      "URL must use http:// or https://",
      "URL must use http:// or https://",
      "Cannot scan local or private addresses",
      "Cannot scan local or private addresses",
      "Cannot scan local or private addresses",
      "Cannot scan local or private addresses",
      "Cannot scan local or private addresses",
      "Cannot scan local or private addresses",
      "Please enter a valid domain",
      "Please enter a valid domain",
      "URL is too long (max 2048 characters)",
      "URL must not contain credentials",
      "Please enter a valid domain",
    ]);
  });

  it("lets a public IP literal through, as the DNS check of the runner decides", () => {
    expect(scanTarget("8.8.8.8")).toEqual({ ok: true, url: "https://8.8.8.8/", domain: "8.8.8.8" });
  });

  it("refuses percent-escapes in hostnames while allowing them in path, query and fragment", () => {
    const refused = [
      "https://%65xample.com",
      "https://b%C3%BCcher.example",
      "%65xample.com",
      "https://www.%65xample.com",
      "https://%77%77%77.example.com",
      "https://example%2ecom",
      "https://example.com%20",
      "https://%ZZ.example.com",
      "https://127.0.0.%31",
    ];
    for (const input of refused) {
      expect(scanTarget(input)).toEqual({
        ok: false,
        message: "Please enter a valid domain",
      });
    }
    expect(scanTarget("https://example.com/%65?q=%20#%23")).toEqual({
      ok: true,
      url: "https://example.com/",
      domain: "example.com",
    });
  });

  it("refuses malformed port suffixes while allowing valid ports and empty ports", () => {
    const refused = [
      "https://example.com:80%30",
      "example.com:%38",
      "https://example.com:abc",
      "https://example.com:80abc",
      "https://example.com:80:90",
      "https://example.com::",
      "https://example.com:0",
      "https://example.com:65536",
      "https://example.com:80 /path",
      "https://example.com:80\\path",
      "https://example.com:80\n/path",
      "https://example.com:80\n@evil.com",
      "https://example.com:８０",
      "https://example.com:80%30/path?q=1#frag",
      "https://@example.com:80%30",
    ];
    for (const input of refused) {
      expect(scanTarget(input)).toEqual({
        ok: false,
        message: "Please enter a valid domain",
      });
    }

    for (const accepted of [
      "https://example.com:443",
      "https://example.com:65535/path",
      "https://example.com:",
      "https://example.com:/path",
      "https://example.com/%38:80%30?p=:80%30#:80%30",
    ]) {
      expect(scanTarget(accepted)).toEqual({
        ok: true,
        url: "https://example.com/",
        domain: "example.com",
      });
    }

    expect(scanTarget("https://localhost:80%30")).toEqual({
      ok: false,
      message: "Cannot scan local or private addresses",
    });
    expect(scanTarget("https://user:pw@example.com:80%30")).toEqual({
      ok: false,
      message: "URL must not contain credentials",
    });
  });

  it("refuses host characters and labels that DNS and favicon lookup refuse", () => {
    const refused = [
      "https://exa_mple.com",
      "https://exa!mple.com",
      "https://ex$ample.com",
      "https://ex&ample.com",
      "https://ex+ample.com",
      "https://ex=ample.com",
      "https://ex~ample.com",
      "https://-example.com",
      "https://example-.com",
      "https://sub.-example.com",
      "https://-bücher.example",
      "https://bücher-.example",
      "https://bücher_test.example",
      "https://exa\tmple.com",
      "https://exa\\mple.com",
      "https://example。com",
      "https://example．com",
      "https://example｡com",
      "https://sub。example.com",
      "https://[::ffff:8.8.8.8]",
      `https://${Str.repeat(64)("a")}.example`,
      `https://${Str.repeat(63)("a")}.${Str.repeat(63)("b")}.${Str.repeat(63)("c")}.${Str.repeat(54)("d")}.example`,
    ];
    for (const input of refused) {
      expect(scanTarget(input)).toEqual({
        ok: false,
        message: "Please enter a valid domain",
      });
    }

    const valid253 = `${Str.repeat(63)("a")}.${Str.repeat(63)("b")}.${Str.repeat(63)("c")}.${Str.repeat(53)("d")}.example`;
    expect(valid253).toHaveLength(253);
    expect(scanTarget(`https://${valid253}`)).toEqual({
      ok: true,
      url: `https://${valid253}/`,
      domain: valid253,
    });
  });

  it("strips one trailing dot from domains and rejects repeated or bare trailing dots", () => {
    expect(scanTarget("https://dotted.example.")).toEqual({
      ok: true,
      url: "https://dotted.example/",
      domain: "dotted.example",
    });
    expect(scanTarget("http://WWW.Dotted.Example./path")).toEqual({
      ok: true,
      url: "http://dotted.example/",
      domain: "dotted.example",
    });
    expect(scanTarget("https://bücher.example.")).toEqual({
      ok: true,
      url: "https://bücher.example/",
      domain: "bücher.example",
    });
    expect(scanTarget("https://bücher.example。")).toEqual({
      ok: true,
      url: "https://bücher.example/",
      domain: "bücher.example",
    });
    expect(scanTarget("8.8.8.8.")).toEqual({
      ok: true,
      url: "https://8.8.8.8/",
      domain: "8.8.8.8",
    });

    for (const invalid of [
      "https://dotted.example..",
      "https://bücher.example。。",
      "https://dotted.example.。",
      "https://example.",
      "https://.",
    ]) {
      expect(scanTarget(invalid)).toEqual({
        ok: false,
        message: "Please enter a valid domain",
      });
    }

    for (const local of [
      "https://www.localhost",
      "https://localhost.",
      "https://www.localhost.",
      "https://127.0.0.1.",
      "https://www.127.0.0.1.",
    ]) {
      expect(scanTarget(local)).toEqual({
        ok: false,
        message: "Cannot scan local or private addresses",
      });
    }
  });

  it("normalizes non-canonical IDNA host forms to the canonical website domain", () => {
    for (const input of [
      "https://ｅxample.com",
      "https://ＥＸＡＭＰＬＥ.ＣＯＭ",
      "https://exa\u00admple.com",
      "https://ｗｗｗ.example.com",
      "https://ｗｗｗ.ｅxample.com.",
      "https://ＷＷＷ.www.w\u00adww.ｅxample.com",
      "https://w\u00adww.example.com",
      "https://example\u200b.com",
    ]) {
      expect(scanTarget(input)).toEqual({
        ok: true,
        url: "https://example.com/",
        domain: "example.com",
      });
    }

    expect(scanTarget("https://ﬁle.example")).toEqual({
      ok: true,
      url: "https://file.example/",
      domain: "file.example",
    });

    expect(scanTarget("https://日本語\u00ad.example")).toEqual({
      ok: true,
      url: "https://日本語.example/",
      domain: "日本語.example",
    });

    for (const input of [
      "https://bu\u0308cher.example",
      "https://bü\u00adcher.example",
      "https://bücher.ｅxample",
    ]) {
      expect(scanTarget(input)).toEqual({
        ok: true,
        url: "https://bücher.example/",
        domain: "bücher.example",
      });
    }

    expect(scanTarget("https://straße.de")).toEqual({
      ok: true,
      url: "https://straße.de/",
      domain: "straße.de",
    });
    for (const input of [
      "https://xn--bcher-kva.example",
      "https://XN--BCHER-KVA.example.",
      "https://ｘｎ--bcher-kva.example",
    ]) {
      expect(scanTarget(input)).toEqual({
        ok: true,
        url: "https://bücher.example/",
        domain: "bücher.example",
      });
    }

    expect(scanTarget("https://１.１.１.１")).toEqual({
      ok: true,
      url: "https://1.1.1.1/",
      domain: "1.1.1.1",
    });

    for (const local of [
      "https://１２７.０.０.１",
      "https://１２７.１",
      "https://0x7f.1",
      "https://0x7f.0.0.1",
      "https://ｗｗｗ.localhost",
      "https://ｗｗｗ.loc\u00adalhost",
      "https://www.loc\u00adalhost",
      "https://loc\u00adalhost",
    ]) {
      expect(scanTarget(local)).toEqual({
        ok: false,
        message: "Cannot scan local or private addresses",
      });
    }

    for (const invalid of [
      "https://ｗｗｗ.com",
      "https://ｗｗｗ.127.0.0.1",
      "https://\u00ad.example.com",
      "https://example.com.\u00ad",
    ]) {
      expect(scanTarget(invalid)).toEqual({
        ok: false,
        message: "Please enter a valid domain",
      });
    }
  });

  it("refuses `xn--` labels whose payload is not valid punycode", () => {
    for (const input of [
      "https://xn--zz.example",
      "https://xn--a.example",
      "https://xn--abc-.example",
      "https://sub.xn--zz.example",
      "https://example.xn--a",
    ]) {
      expect(scanTarget(input)).toEqual({
        ok: false,
        message: "Please enter a valid domain",
      });
    }
    expect(scanTarget("https://xn--ls8h.example")).toMatchObject({
      ok: true,
      domain: "💩.example",
    });
  });

  it("keeps a long internationalized domain usable for a new scan and the favicon", () => {
    const unicode = `${Arr.join(
      Arr.makeBy(3, () => Str.repeat(48)("𠀀")),
      ".",
    )}.com`;
    const ascii = new URL(`https://${unicode}`).hostname;
    expect(ascii.length).toBeLessThanOrEqual(253);
    expect(unicode.length).toBeGreaterThan(253);
    for (const input of [ascii, unicode]) {
      const target = scanTarget(input);
      expect(target).toMatchObject({ ok: true, domain: unicode });
      expect(scanTarget(target.ok ? target.url : "")).toMatchObject({ ok: true, domain: unicode });
    }
    expect(toAsciiHost(unicode)).toEqual(Option.some(ascii));
  });

  it("refuses repeated trailing dots and an unmatched closing bracket", () => {
    for (const input of [
      "8.8.8.8..",
      "https://8.8.8.8.。",
      "https://example.com]",
      "https://exam]ple.com",
      "https://example.com]:443",
    ]) {
      expect(scanTarget(input)).toEqual({
        ok: false,
        message: "Please enter a valid domain",
      });
    }
  });

  it("refuses an unclosed IPv6 bracket as an invalid domain", () => {
    for (const input of [
      "https://[2606:4700::1",
      "https://[::1",
      "[2606:4700::1/x",
      "https://[2606",
    ]) {
      expect(scanTarget(input)).toEqual({
        ok: false,
        message: "Please enter a valid domain",
      });
    }
  });

  it("refuses private addresses in each IP literal form", () => {
    for (const input of [
      "https://0x7f.0.0.1",
      "https://0177.0.0.1",
      "https://2130706433",
      "https://0x7f000001",
      "https://127.1",
      "https://0x0a.1",
      "https://[::ffff:127.0.0.1]",
      "https://[::FFFF:7F00:1]",
      "https://[0:0:0:0:0:0:0:1]",
      "https://[fe80::1]",
      "https://foo.localhost",
      "https://WWW.Foo.LOCALHOST.",
    ]) {
      expect(scanTarget(input)).toEqual({
        ok: false,
        message: "Cannot scan local or private addresses",
      });
    }
    expect(scanTarget("https://0x8.8.8.8")).toEqual({
      ok: true,
      url: "https://8.8.8.8/",
      domain: "8.8.8.8",
    });
  });
});

const labelTokens = [
  "a",
  "b",
  "z",
  "0",
  "1",
  "8",
  "127",
  "10",
  "0x7f",
  "0x0a",
  "0177",
  "192",
  "168",
  "169",
  "254",
  "2130706433",
  "xn--bcher-kva",
  "xn--zz",
  "xn--a",
  "xn--ls8h",
  "xn--",
  "bcher",
  "-",
  "localhost",
  "ｌｏｃａｌｈｏｓｔ",
  "example",
  "com",
  "ｅ",
  "Ｅ",
  "１",
  "E",
  "ü",
  "u\u0308",
  "Σ",
  "ß",
  "ﬁ",
  "\u00ad",
  "\u200b",
  "_",
  "%",
  "ffff",
  "fe80",
  "::1",
  ":",
];

const hostInput = Schema.Struct({
  scheme: Schema.Literals(["", "https://", "http://", "HTTPS://"]),
  prefix: Schema.Literals(["", "", "www.", "ｗｗｗ.", "WWW.www.", "[", "user@", "@"]),
  labels: Schema.NonEmptyArray(
    Schema.Struct({
      parts: Schema.NonEmptyArray(Schema.Literals(labelTokens)),
      separator: Schema.Literals([".", ".", ".", ".", "。", "．", ".."]),
    }),
  ),
  last: Schema.NonEmptyArray(Schema.Literals(labelTokens)),
  suffix: Schema.Literals(["", "", ".", "。", "]", ":443", ":0", "/x", ":8080/p?q#f", "%2e"]),
});

const hostString = (input: typeof hostInput.Type): string =>
  `${input.scheme}${input.prefix}${Arr.join(
    Arr.map(input.labels, (label) => `${Arr.join(label.parts, "")}${label.separator}`),
    "",
  )}${Arr.join(input.last, "")}${input.suffix}`;

const fullWidth = (value: string): string =>
  Arr.join(
    Arr.map(Str.split(value, ""), (char) =>
      /[a-z0-9]/.test(char)
        ? String.fromCodePoint(Option.getOrElse(Str.codePointAt(0)(char), () => 0) + 0xfee0)
        : char,
    ),
    "",
  );

const isLocalOrPrivate = (hostname: string): boolean => {
  const bare = Str.startsWith(hostname, "[") ? Str.slice(hostname, 1, -1) : hostname;
  const address = parseAddress(bare);
  return (
    bare === "localhost" ||
    Str.endsWith(bare, ".localhost") ||
    (address !== undefined && !globallyRoutable(address))
  );
};

describe("scanTarget properties", () => {
  it.prop(
    "accepts no host that is local or private after WHATWG canonicalization",
    [hostInput],
    ([generated]) => {
      const input = hostString(generated);
      const target = scanTarget(input);
      if (!target.ok) {
        return;
      }
      const hostname = new URL(target.url).hostname;
      expect(isLocalOrPrivate(hostname)).toBe(false);
      const inputUrl = URL.canParse(input) ? new URL(input) : undefined;
      if (inputUrl !== undefined && /^https?:$/.test(inputUrl.protocol)) {
        expect(isLocalOrPrivate(inputUrl.hostname)).toBe(false);
      }
    },
    { arbitrary: { runs: 5000 } },
  );

  it.prop(
    "gives one website domain to each form of one canonical host",
    [hostInput],
    ([generated]) => {
      const target = scanTarget(hostString(generated));
      if (!target.ok) {
        return;
      }
      const ascii = new URL(target.url).hostname;
      for (const variant of [
        target.url,
        target.domain,
        ascii,
        Str.toUpperCase(ascii),
        `www.${ascii}`,
        `${ascii}.`,
        `http://WWW.${ascii}.:8080/x?y#z`,
        fullWidth(ascii),
      ]) {
        expect(scanTarget(variant)).toMatchObject({ ok: true, domain: target.domain });
        expect(publicDomain(variant)).toBe(target.domain);
      }
      expect(publicDomain(Str.replaceAll(".", "。")(ascii))).toBe(target.domain);
    },
    { arbitrary: { runs: 5000 } },
  );
});

describe("boundScanInput", () => {
  it("trims short inputs and keeps overlong inputs refused by scanTarget", () => {
    expect(boundScanInput("  example.com  ")).toBe("example.com");
    expect(boundScanInput(Str.repeat(2048)("a"))).toHaveLength(2048);

    const overlong = `https://example.org/${Str.repeat(2100)("x")}`;
    const bounded = boundScanInput(overlong);
    expect(bounded).toHaveLength(2049);
    expect(scanTarget(bounded)).toEqual({
      ok: false,
      message: "URL is too long (max 2048 characters)",
    });

    // Trailing spaces before the final character cannot drop the bounded string below 2049 bytes.
    const spaced = `https://example.org/${Str.repeat(2100)(" ")}x`;
    const boundedSpaced = boundScanInput(spaced);
    expect(boundedSpaced).toHaveLength(2049);
    expect(scanTarget(boundedSpaced)).toEqual({
      ok: false,
      message: "URL is too long (max 2048 characters)",
    });

    // Does not split a UTF-16 surrogate pair at the slice boundary.
    const astral = Str.repeat(1025)("😀");
    const boundedAstral = boundScanInput(astral);
    expect(boundedAstral).toBe(astral);
    expect(scanTarget(boundedAstral)).toEqual({
      ok: false,
      message: "URL is too long (max 2048 characters)",
    });
  });
});

describe("compareTarget", () => {
  it("replaces NUL, CR and LF with spaces before trimming, bounding and validating", () => {
    expect(normalizeCompareInput("https://exa\nmple.com")).toBe("https://exa mple.com");
    expect(normalizeCompareInput("not a domain\0x")).toBe("not a domain x");
    expect(normalizeCompareInput("  \0\r\nexample.com\r\n\0  ")).toBe("example.com");

    const nulNearLimit = `not a domain\0${Str.repeat(2035)("x")}`;
    const result = compareTarget(nulNearLimit);
    expect(result).toEqual({
      ok: false,
      message: "Please enter a valid domain",
      value: `not a domain ${Str.repeat(2035)("x")}`,
    });
    expect(compareTarget(result.value)).toEqual(result);
  });
});

const pathOf = (input: string): string => {
  const target = pageTarget(input);
  return target.ok ? target.path : `refused: ${target.message}`;
};

describe("pageTarget", () => {
  it("returns the website target, the normalized path and the target URL", () => {
    expect(pageTarget("  HTTP://WWW.Example.COM:8080/Docs/Guide/?token=secret#intro ")).toEqual({
      ok: true,
      url: "http://example.com/",
      domain: "example.com",
      path: "/Docs/Guide/",
      targetUrl: "http://example.com/Docs/Guide/",
    });
    expect(pageTarget("example.com")).toEqual({
      ok: true,
      url: "https://example.com/",
      domain: "example.com",
      path: "/",
      targetUrl: "https://example.com/",
    });
    expect(pageTarget("https://bücher.example/Straße")).toEqual({
      ok: true,
      url: "https://bücher.example/",
      domain: "bücher.example",
      path: "/Stra%C3%9Fe",
      targetUrl: "https://bücher.example/Stra%C3%9Fe",
    });
    expect(pageTarget("https://xn--bcher-kva.example/docs")).toMatchObject({
      ok: true,
      domain: "bücher.example",
      path: "/docs",
    });
  });

  it("removes the query and the fragment", () => {
    expect(
      Arr.map(
        [
          "https://example.com?x=1",
          "https://example.com/#top",
          "https://example.com/docs?",
          "https://example.com/docs#",
          "https://example.com/docs/?a=%2F#b/../c",
        ],
        pathOf,
      ),
    ).toEqual(["/", "/", "/docs", "/docs", "/docs/"]);
  });

  it("removes dot segments, also when they are written as escapes", () => {
    expect(
      Arr.map(
        [
          "https://example.com/a/./b/../c",
          "https://example.com/docs/..",
          "https://example.com/docs/../",
          "https://example.com/..",
          "https://example.com/../../a",
          "https://example.com/.",
          "https://example.com/a/b/.",
          "https://example.com/%2E%2E/x",
          "https://example.com/a/%2e/b",
          "https://example.com/a/.%2E/b",
          "https://example.com/a//../b",
          "https://example.com/a/...b/..c",
        ],
        pathOf,
      ),
    ).toEqual([
      "/a/c",
      "/",
      "/",
      "/",
      "/a",
      "/",
      "/a/b/",
      "/x",
      "/a/b",
      "/b",
      "/a/b",
      "/a/...b/..c",
    ]);
  });

  it("normalizes percent escapes and encodes the characters that a path cannot hold", () => {
    expect(
      Arr.map(
        [
          "https://example.com/%7e%41%2d",
          "https://example.com/a%2fb",
          "https://example.com/%c3%bc",
          "https://example.com/ü",
          "https://example.com/a b",
          "https://example.com/a%20b",
          'https://example.com/[x]{y}|^`<>"',
          "https://example.com/;a=1,b:c@d!$&'()*+",
          "https://example.com/%25",
          "https://example.com/😀",
          "https://example.com/a\u202eb",
        ],
        pathOf,
      ),
    ).toEqual([
      "/~A-",
      "/a%2Fb",
      "/%C3%BC",
      "/%C3%BC",
      "/a%20b",
      "/a%20b",
      "/%5Bx%5D%7By%7D%7C%5E%60%3C%3E%22",
      "/;a=1,b:c@d!$&'()*+",
      "/%25",
      "/%F0%9F%98%80",
      "/a%E2%80%AEb",
    ]);
  });

  it("keeps the letter case, a final slash and a repeated slash", () => {
    expect(
      Arr.map(
        [
          "https://example.com/Docs",
          "https://example.com/docs",
          "https://example.com/docs/",
          "https://example.com//docs//api",
        ],
        pathOf,
      ),
    ).toEqual(["/Docs", "/docs", "/docs/", "//docs//api"]);
    expect(pageTarget("https://example.com//evil.example/x")).toMatchObject({
      ok: true,
      domain: "example.com",
      targetUrl: "https://example.com//evil.example/x",
    });
  });

  it("accepts a path of 1024 bytes and refuses a path of 1025 bytes", () => {
    const longest = `/${Str.repeat(1023)("a")}`;
    expect(pathOf(`https://example.com${longest}`)).toBe(longest);
    expect(pathOf(`https://example.com/${Str.repeat(1024)("a")}`)).toBe(
      "refused: Path is too long (max 1024 characters)",
    );
    // The limit counts the bytes of the normalized path: each encoded byte takes three.
    expect(pathOf(`https://example.com/${Str.repeat(341)("ü")}`)).toBe(
      "refused: Path is too long (max 1024 characters)",
    );
    expect(pathOf(`https://example.com/${Str.repeat(170)("ü")}`)).toHaveLength(1021);
  });

  it("gives a target URL that it accepts again for the longest host and the longest path", () => {
    const label = Str.repeat(56)("𠀀");
    const host = `${label}.${label}.${label}.${Str.repeat(54)("𠀀")}`;
    expect(new URL(`https://${host}`).hostname).toHaveLength(253);
    const target = pageTarget(`https://${host}/${Str.repeat(1023)("a")}`);
    expect(target).toMatchObject({ ok: true, domain: host });
    expect(target.ok ? pageTarget(target.targetUrl) : undefined).toEqual(target);
  });

  it("refuses a path with a control character, a backslash or an invalid escape", () => {
    const refused = [
      "https://example.com/a\\b",
      "https://example.com/a\u0000b",
      "https://example.com/a\nb",
      "https://example.com/a\tb",
      "https://example.com/a\u007fb",
      "https://example.com/a\u0085b",
      "https://example.com/a\ud800b",
      "https://example.com/a\udc00",
      "https://example.com/%",
      "https://example.com/%4",
      "https://example.com/%G1",
      "https://example.com/%%41",
      "https://example.com/%FF",
      "https://example.com/%C3",
      "https://example.com/%C3%28",
      "https://example.com/%C3ü",
      "https://example.com/%C0%AF",
      "https://example.com/%E0%80%AF",
      "https://example.com/%ED%A0%80",
      "https://example.com/%F4%90%80%80",
      "https://example.com/%80",
    ];
    for (const input of refused) {
      expect(pathOf(input)).toBe("refused: URL has an invalid path");
    }
    expect(pathOf("https://example.com/%F4%8F%BF%BF")).toBe("/%F4%8F%BF%BF");
    expect(pathOf("https://example.com/%5C%00")).toBe("/%5C%00");
  });

  it("applies each refusal of scanTarget first", () => {
    for (const input of [
      "",
      "ftp://example.com/docs",
      "localhost/docs",
      "http://10.0.0.8/docs",
      "nodot/docs",
      "https://user:pw@example.com/docs",
      "https://example.com:99999/docs",
      `https://example.com/${Str.repeat(2048)("a")}`,
      "https://exa\\mple.com/docs",
    ]) {
      const site = scanTarget(input);
      expect(site.ok).toBe(false);
      expect(pageTarget(input)).toEqual(site);
    }
  });
});

const pathTokens = [
  "a",
  "Z",
  "0",
  "-",
  "_",
  "~",
  ".",
  "..",
  "/",
  "//",
  "%2e",
  "%2E",
  "%2f",
  "%41",
  "%7e",
  "%c3%bc",
  "%e2%82%ac",
  "%25",
  "%20",
  " ",
  "ü",
  "😀",
  "\u202e",
  ":",
  "@",
  ";",
  "=",
  "'",
  "[",
  "|",
  "<",
  '"',
];

const pageInput = Schema.Struct({
  host: hostInput,
  segments: Schema.Array(Schema.Array(Schema.Literals(pathTokens))),
  tail: Schema.Literals(["", "/", "?q=1", "#f", "?a#b", "/?"]),
});

const pageString = (input: typeof pageInput.Type): string => {
  const site = scanTarget(hostString(input.host));
  const origin = site.ok ? Str.slice(site.url, 0, -1) : "https://example.com";
  return `${origin}${Arr.join(
    Arr.map(input.segments, (segment) => `/${Arr.join(segment, "")}`),
    "",
  )}${input.tail}`;
};

describe("pageTarget properties", () => {
  it.prop(
    "returns its own output for its target URL",
    [pageInput],
    ([generated]) => {
      const target = pageTarget(pageString(generated));
      if (!target.ok) {
        return;
      }
      expect(pageTarget(target.targetUrl)).toEqual(target);
    },
    { arbitrary: { runs: 5000 } },
  );

  it.prop(
    "gives a path that a WHATWG URL parser keeps as it is, on the host of the website",
    [pageInput],
    ([generated]) => {
      const target = pageTarget(pageString(generated));
      if (!target.ok) {
        return;
      }
      expect(target.path).toMatch(/^\/[A-Za-z0-9\-._~!$&'()*+,;=:@/%]*$/);
      expect(Str.split(target.path, "/")).not.toContain(".");
      expect(Str.split(target.path, "/")).not.toContain("..");
      const parsed = new URL(target.targetUrl);
      expect(parsed.pathname).toBe(target.path);
      expect(parsed.host).toBe(new URL(target.url).host);
      expect(parsed.search).toBe("");
      expect(parsed.hash).toBe("");
    },
    { arbitrary: { runs: 5000 } },
  );

  it.prop(
    "refuses each input that scanTarget refuses, with the same message",
    [hostInput],
    ([generated]) => {
      const input = `${hostString(generated)}/docs`;
      const site = scanTarget(input);
      const page = pageTarget(input);
      if (site.ok) {
        expect(page).toMatchObject({ url: site.url, domain: site.domain });
      } else {
        expect(page).toEqual(site);
      }
    },
    { arbitrary: { runs: 5000 } },
  );
});
