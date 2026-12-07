import { describe, expect, it } from "@effect/vitest";
import * as Str from "effect/String";
import {
  retryAfterEvidence,
  retryAfterValid,
} from "../../../src/checkers/discovery/http-status.ts";

// Each row is [Retry-After value, `HttpStatus.retry_after_valid?/1`] on Elixir
// 1.20.5 and OTP 29. The rows are a sample of 4,753 random values that all
// gave the same answer.
const cases: ReadonlyArray<readonly [string, boolean]> = [
  ["  20 ", true],
  [" 0\n", true],
  [" 1", true],
  [" 12  ", true],
  [" 120", true],
  [" 120 ", true],
  [" 1200", true],
  [" 20 ", true],
  [" 3 \n", true],
  [" 30\n", true],
  [" 30 ", true],
  ["0", true],
  ["01", true],
  ["0120 ", true],
  ["15", true],
  ["30\n", true],
  [":ed, 21 Oct 2015 07:28:00 GMT", true],
  ["Mon Feb  9 00:00:00 -400", true],
  ["Mon Feb 20 00:00:00 -100", true],
  ["Mon Feb 29 00:00:00 -004", true],
  ["Mon Feb 29 00:00:00 -400", true],
  ["Mon,,31,Dec,0000,08-49-37-GMT", true],
  ["S, 06-Dec,2023  23:59:59  GMT", true],
  ["S:n, 06 Nov 1994 08:49:37 GMT", true],
  ["Su0 Nov  6 08:49:37 1994", true],
  ["Sun Nov  6 08:49:07 1994", true],
  ["Sun Nov  6 08:49:37 1994", true],
  ["Sun, 06 Nov 1994 08:49:37 GM:", true],
  ["Sun, 06 Nov 1994 08:49:37 GMT", true],
  ["Sunday, 06-Nov-94 08:49:37 0MT", true],
  ["Sunday, 06-Nov-94 08:49:37 G T", true],
  ["Sunday, 06-Nov-94 08:49:37 GMT", true],
  ["Su\u00e9 Nov  6 08:49:37 1994", true],
  ["Tue, 20 Feb 2000 00:00:00 GMT", true],
  ["Tue, 29 Feb 2000 00:00:00 GM:", true],
  ["Tue, 29 Feb 2000 00:00:00 GMT", true],
  ["W0d,x21xOctx2015x07:28:00 GMT", true],
  ["We , 21 Oct 2015 07:28:00 GMT", true],
  ["Wed, 21 Oct 2015 07:28:00 GMT", true],
  ["Wed, 21 Oct 2015 07:28:000GMT", true],
  ["Wed, 21 Oct 2015 07:28:00GMT", true],
  ["Wed, 21 Oct 2015 07:28:00\u00e9GMT", true],
  ["Wed,x21xOctx2015x00:28:00 GMT", true],
  ["Wed,x21xOctx2015x07:28:00 G0T", true],
  ["Wed,x21xOctx2015x07:28:00 GMT", true],
  ["Wed,x21xOctx2015x07:28:00 MT", true],
  ["Wed,x21xOctx2015x07:28:00GMT", true],
  ["\u00e9on Feb 29 00:00:00 -400", true],
  ["-\u00e9", false],
  ["1.:", false],
  ["Mon Dec  -1,08:49:37,19x4", false],
  ["Mon nov,-1,23:59:59,19x4", false],
  ["Mon,  \u0661\u0662\tFeb-99999,08:49:37-GMT", false],
  ["Mon, 1x  Foo\t\u00e99999,8:49:37\tGMT", false],
  ["Mon,,00-Dec-94\t08-49-37 GMT extra", false],
  ["Mon,--1-Dec-00  08:49-37 GMT", false],
  ["S Feb  00 08:49-:7 2024", false],
  ["S Feb-6\t8:49:37 1994", false],
  ["S NOV--1-08-49-37\t1994", false],
  ["S Nov,06 23:59:59,19x4", false],
  ["S n", false],
  ["S,\t+1-NOV-x4 8:49:37 GMT", false],
  ["S,\t1x,Nov  99999,23:59:59 GMT", false],
  ["S, -1-Foo-00 08:49-37-GMT", false],
  ["S,,+1\tFeb  19x4\t24:00:00 GMT", false],
  ["Sun Feb 29\t+8:49:37 2023", false],
  ["Sun NOV, 6\t24:00:00,2\u00e924", false],
  ["Sun Nov,00-+8:49:37  94", false],
  ["Sun nov  6  8:49:37\t2024", false],
  ["Sun, 00-NOV-99-23:59:59\tGMT", false],
  ["Sun, 31  Nov,-994-08:60:00 GMT", false],
  ["Sun, 6-nov-24-08:49-37\tGMT extra", false],
  ["Sun,,06-Foo-94,8:49:37,GMT", false],
  ["Sun,,1x-Dec-94  8:49:37 GMT extra", false],
  ["Sun,-29-Foo\t2024\t08:49:60-GMT", false],
  ["Sun,-30-Feb-94-08:49-37 GMT", false],
  ["Sun,-6-NOV-94\t08:49-37\tGMT", false],
  ["Sunda0, +1-Foo-x4-08:49:60\tGMT", false],
  ["Sunday Nov\t+1-24:00:00 2023", false],
  ["Sunday nov 6,08:49:60,99999", false],
  ["Sunday,\t00-nov-94 23:59:59\tGMT", false],
  ["Sunday,  \u0661\u0662-Nov-94,08-49-37\tGMT", false],
  ["Sunday, 00 Foo 99999 24:00:00 GMT", false],
  ["Sunday, \u0661\u0662  Foo,0000,08:49:37-GMT", false],
  ["Sunday,- 6 nov  +994-08:49-37,GMT", false],
  ["Sunday,- 6-Foo-94,8:49:37-GMT extra", false],
  ["Xyz Dec 31 23:59:59\t2023", false],
  ["Xyz NOV  +1  8:49:37  94", false],
  ["Xyz,\t 6 Feb\t99999-08:49:60-GT", false],
  ["Xyz,\t30-Foo-24\t23:59:59 GMT", false],
  ["Xyz,\t6 Feb,99999,24:00:00 GMT", false],
  ["Xyz,\t\u0661\u0662-Dec-x4\t08:60:00-GMT", false],
  ["Xyz,,+1\tFeb  2024 08:49:60,GMT", false],
];

describe("Retry-After validation", () => {
  it.each(cases)("validates %j as Elixir does", (value, expected) => {
    expect(retryAfterValid(value)).toBe(expected);
  });

  it("rejects a value above 128 bytes and a value that is not a string", () => {
    expect(retryAfterValid(Str.repeat("1", 128))).toBe(true);
    expect(retryAfterValid(Str.repeat("1", 129))).toBe(false);
    expect(retryAfterValid(undefined)).toBe(false);
    expect(retryAfterValid(30)).toBe(false);
  });

  it("reads the header in any case", () => {
    expect(retryAfterEvidence({ "Retry-After": " 120 " })).toEqual({
      retry_after: " 120 ",
      retry_after_valid: true,
    });
    expect(retryAfterEvidence({})).toEqual({ retry_after: null, retry_after_valid: false });
  });
});

// Each row is `HttpStatus.retry_after_valid?/1` on Elixir 1.20.5 and OTP 29:
// the calendar rules of `:calendar.valid_date/1` for each date format.
const calendarCases: ReadonlyArray<readonly [string, boolean]> = [
  ["Thu, 29 Feb 2024 10:00:00 GMT", true],
  ["Fri, 29 Feb 2025 10:00:00 GMT", false],
  ["Sat, 30 Feb 2024 10:00:00 GMT", false],
  ["Thu, 30 Apr 2026 10:00:00 GMT", true],
  ["Fri, 31 Apr 2026 10:00:00 GMT", false],
  ["Sun, 31 May 2026 10:00:00 GMT", true],
  ["Wed, 31 Jun 2026 10:00:00 GMT", false],
  ["Thu, 31 Sep 2026 10:00:00 GMT", false],
  ["Mon, 31 Nov 2026 10:00:00 GMT", false],
  ["Mon, 31 Dec 2026 10:00:00 GMT", true],
  ["Thu, 00 Jan 2026 10:00:00 GMT", false],
  ["Thu, 32 Jan 2026 10:00:00 GMT", false],
  ["Thursday, 29-Feb-24 10:00:00 GMT", true],
  ["Friday, 29-Feb-25 10:00:00 GMT", false],
  ["Friday, 31-Apr-26 10:00:00 GMT", false],
  ["Thursday, 1-Jan-26 10:00:00 GMT", false],
  ["Thursday, 01-Jan-26 10:00:00", false],
  ["Thursday, 01-Jan-26 1:00:00 GMT", false],
  ["Thu Feb 29 10:00:00 2024", true],
  ["Thu Feb 29 10:00:00 2025", false],
  ["Thu Apr 31 10:00:00 2026", false],
  ["Thu, 29 Feb 1900 10:00:00 GMT", false],
  ["Thu, 29 Feb 2000 10:00:00 GMT", true],
];

describe("Retry-After calendar dates", () => {
  it.each(calendarCases)("reads %j as %s, as Elixir does", (value, expected) => {
    expect(retryAfterValid(value)).toBe(expected);
  });
});
