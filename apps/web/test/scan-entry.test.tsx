// @vitest-environment happy-dom
/**
 * Tests ScanEntryForm: shows busy state during submit, blocks duplicate submits,
 * navigates or reloads on scan start, and ignores stale URL checks.
 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { ScanEntryForm } from "../src/slots/scan-entry.tsx";

const navigateMock = vi.fn<() => Promise<void>>(() => Promise.resolve());
const invalidateMock = vi.fn<() => Promise<void>>(() => Promise.resolve());

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => navigateMock,
  useRouter: () => ({ invalidate: invalidateMock }),
}));

const checkScanUrlMock = vi.fn<
  (input: { readonly data: { readonly url: string } }) => Promise<{
    readonly ok: true;
    readonly data: {
      readonly ok: boolean;
      readonly message: string | null;
      readonly domain?: string;
      readonly page?: { readonly url: string; readonly path_text: string };
    };
  }>
>();
const startScanMock = vi.fn<
  (input: { readonly data: { readonly url: string } }) => Promise<{
    readonly kind: string;
    readonly domain?: string;
    readonly message?: string;
    readonly page?: string;
  }>
>();

vi.mock("../src/pages/scan/server-functions.ts", () => ({
  checkScanUrl: (input: { readonly data: { readonly url: string } }) => checkScanUrlMock(input),
  startScan: (input: { readonly data: { readonly url: string } }) => startScanMock(input),
}));

const deferred = <T,>(): {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
} => {
  let resolveValue: ((value: T) => void) | undefined;
  const promise = new Promise<T>((resolve) => {
    resolveValue = resolve;
  });
  return {
    promise,
    resolve: (value: T): void => {
      resolveValue?.(value);
    },
  };
};

describe("ScanEntryForm", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers();
    container = document.createElement("div");
    document.body.appendChild(container);
    navigateMock.mockClear();
    invalidateMock.mockClear();
    navigateMock.mockResolvedValue(undefined);
    invalidateMock.mockResolvedValue(undefined);
    checkScanUrlMock.mockReset();
    startScanMock.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
    container.remove();
  });

  it("shows loading state while submitting and blocks duplicate submits", async () => {
    const pending = deferred<{ readonly kind: "invalid"; readonly message: string }>();
    startScanMock.mockReturnValue(pending.promise);
    const root = createRoot(container);

    act(() => {
      root.render(
        <ScanEntryForm
          locale="en"
          value="example.com"
          placeholder="Enter website URL..."
          buttonText="Scan Now"
        />,
      );
    });

    const form = container.querySelector<HTMLFormElement>("form");
    const button = container.querySelector<HTMLButtonElement>('button[type="submit"]');
    expect(button?.disabled).toBe(false);

    act(() => {
      form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(form?.getAttribute("aria-busy")).toBe("true");
    expect(button?.disabled).toBe(true);

    // A second submit while the first is in flight does not start a second request.
    act(() => {
      form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(startScanMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      pending.resolve({ kind: "invalid", message: "Please enter a valid domain" });
      await Promise.resolve();
    });

    expect(form?.getAttribute("aria-busy")).toBeNull();
    expect(button?.disabled).toBe(false);
    expect(container.textContent).toContain("Please enter a valid domain");

    act(() => root.unmount());
  });

  it("ignores a stale validation error after the visitor clears the input", async () => {
    const pendingCheck = deferred<{
      readonly ok: true;
      readonly data: { readonly ok: boolean; readonly message: string | null };
    }>();
    checkScanUrlMock.mockReturnValue(pendingCheck.promise);
    const root = createRoot(container);

    act(() => {
      root.render(
        <ScanEntryForm locale="en" placeholder="Enter website URL..." buttonText="Scan Now" />,
      );
    });

    const input = container.querySelector<HTMLInputElement>('input[name="scan[url]"]');
    expect(input).not.toBeNull();
    if (input === null) return;

    const setInputValue = (value: string): void => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };

    act(() => {
      setInputValue("http://localhost");
      vi.advanceTimersByTime(350);
    });
    expect(checkScanUrlMock).toHaveBeenCalledTimes(1);

    act(() => {
      setInputValue("");
    });

    await act(async () => {
      pendingCheck.resolve({
        ok: true,
        data: { ok: false, message: "Cannot scan local or private addresses" },
      });
      await Promise.resolve();
    });

    expect(container.textContent).not.toContain("Cannot scan local or private addresses");
    act(() => root.unmount());
  });

  it("does not open the report after the visitor left the page of the form", async () => {
    const pending = deferred<{ readonly kind: "started"; readonly domain: string }>();
    startScanMock.mockReturnValue(pending.promise);
    const root = createRoot(container);
    act(() => {
      root.render(
        <ScanEntryForm
          locale="nl"
          value="example.org"
          placeholder="Enter website URL..."
          buttonText="Scan Now"
        />,
      );
    });
    act(() => {
      container
        .querySelector<HTMLFormElement>("form")
        ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    // The visitor opens another page, so the router unmounts the form.
    act(() => root.unmount());
    await act(async () => {
      pending.resolve({ kind: "started", domain: "example.org" });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(navigateMock).not.toHaveBeenCalled();
    expect(invalidateMock).not.toHaveBeenCalled();
  });

  it("navigates to a new scan path and invalidates when already on that scan path", async () => {
    startScanMock.mockResolvedValue({ kind: "started", domain: "example.org" });
    const root = createRoot(container);

    window.history.replaceState({}, "", "/en/");
    act(() => {
      root.render(
        <ScanEntryForm
          locale="en"
          value="example.org"
          placeholder="Enter website URL..."
          buttonText="Scan Now"
        />,
      );
    });
    await act(async () => {
      container
        .querySelector<HTMLFormElement>("form")
        ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(navigateMock).toHaveBeenCalledWith({ href: "/en/scan/example.org" });
    expect(invalidateMock).not.toHaveBeenCalled();

    window.history.replaceState({}, "", "/en/scan/example.org");
    await act(async () => {
      container
        .querySelector<HTMLFormElement>("form")
        ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(invalidateMock).toHaveBeenCalledTimes(1);

    // The scan page keeps its data when only the query of the URL changes.
    navigateMock.mockClear();
    window.history.replaceState({}, "", "/en/scan/example.org?utm_source=newsletter");
    await act(async () => {
      container
        .querySelector<HTMLFormElement>("form")
        ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(navigateMock).toHaveBeenCalledWith({ href: "/en/scan/example.org" });
    expect(invalidateMock).toHaveBeenCalledTimes(2);
    window.history.replaceState({}, "", "/en/scan/example.org");

    invalidateMock.mockRejectedValueOnce(new Error("network"));
    await act(async () => {
      container
        .querySelector<HTMLFormElement>("form")
        ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(container.textContent).toContain("Something went wrong. Please try again.");
    expect(container.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(
      false,
    );

    window.history.replaceState({}, "", "/");
    act(() => root.unmount());
  });

  describe("with a URL that has a path", () => {
    const pageUrl = "https://example.com/docs/guide/";
    const hint = (): HTMLElement | null => container.querySelector("[data-page-hint]");
    const pageButton = (): HTMLButtonElement | null =>
      container.querySelector('button[name="scan[target]"]');

    /** Renders the form, enters a URL, and waits for its check. */
    const enter = async (variant: "default" | "pill"): Promise<HTMLFormElement> => {
      const root = createRoot(container);
      act(() => {
        root.render(
          <ScanEntryForm
            locale="en"
            variant={variant}
            placeholder="Enter website URL..."
            buttonText="Scan Now"
          />,
        );
      });
      const input = container.querySelector<HTMLInputElement>('input[name="scan[url]"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
        input,
        pageUrl,
      );
      await act(async () => {
        input?.dispatchEvent(new Event("input", { bubbles: true }));
        await vi.advanceTimersByTimeAsync(350);
      });
      return container.querySelector("form") ?? expect.unreachable("expected a form");
    };

    const page = { url: pageUrl, path_text: "/docs/guide/" };

    it("says that the scan covers the whole site, after the button of the site scan", async () => {
      for (const variant of ["default", "pill"] as const) {
        checkScanUrlMock.mockResolvedValue({
          ok: true,
          data: { ok: true, message: null, domain: "example.com", page },
        });
        const form = await enter(variant);
        expect(hint()?.getAttribute("role")).toBe("status");
        expect(hint()?.textContent).toBe("We scan the whole site example.com.Scan only this page");
        // Enter in the field uses the first submit button of the form: the site scan.
        const [first, second] = form.querySelectorAll("button");
        expect(first?.textContent).toBe("Scan Now");
        expect(second).toBe(pageButton());
        expect(pageButton()?.value).toBe("page");
        container.replaceChildren();
      }
    });

    const type = (value: string): void => {
      const input = container.querySelector<HTMLInputElement>('input[name="scan[url]"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
      act(() => {
        input?.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };

    it("shows the line only while the field has a page of that site", async () => {
      const found = {
        ok: true,
        data: { ok: true, message: null, domain: "example.com", page },
      } as const;
      for (const [value, stays] of [
        ["https://www.example.com/docs/other", true],
        ["EXAMPLE.com/docs", true],
        ["other.example", false],
        ["other.example/docs", false],
        ["example.com", false],
        ["https://example.com/", false],
        ["", false],
      ] as const) {
        checkScanUrlMock.mockResolvedValueOnce(found);
        await enter("pill");
        expect(pageButton()).not.toBeNull();
        // The next check fails, so nothing else corrects the line.
        checkScanUrlMock.mockRejectedValueOnce(new Error("network"));
        type(value);
        expect(pageButton() !== null, `${value} before its check`).toBe(stays);
        await act(async () => {
          await vi.advanceTimersByTimeAsync(350);
        });
        expect(pageButton() !== null, `${value} after its check`).toBe(stays);
        checkScanUrlMock.mockReset();
        container.replaceChildren();
      }
    });

    it("shows no line when the API gives no page", async () => {
      checkScanUrlMock.mockResolvedValue({
        ok: true,
        data: { ok: true, message: null, domain: "example.com" },
      });
      await enter("pill");
      expect(checkScanUrlMock).toHaveBeenCalledTimes(1);
      expect(hint()?.textContent).toBe("");
      expect(pageButton()).toBeNull();
    });

    it("posts the page as the browser does, and keeps the page of a site scan", async () => {
      checkScanUrlMock.mockResolvedValue({
        ok: true,
        data: { ok: true, message: null, domain: "example.com", page },
      });
      startScanMock.mockResolvedValue({ kind: "started", domain: "example.com", page: pageUrl });
      const form = await enter("pill");
      const submit = (submitter: HTMLElement | null): SubmitEvent => {
        const event = new SubmitEvent("submit", { bubbles: true, cancelable: true, submitter });
        form.dispatchEvent(event);
        return event;
      };
      let native: SubmitEvent | undefined;
      act(() => {
        native = submit(pageButton());
      });
      expect(native?.defaultPrevented).toBe(false);
      expect(startScanMock).not.toHaveBeenCalled();

      await act(async () => {
        submit(form.querySelector("button"));
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(startScanMock).toHaveBeenCalledWith({ data: { url: pageUrl } });
      expect(navigateMock).toHaveBeenCalledWith({
        href: `/en/scan/example.com?page=${encodeURIComponent(pageUrl)}`,
      });
    });
  });
});
