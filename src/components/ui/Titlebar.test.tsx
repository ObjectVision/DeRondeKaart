import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { cleanup, render } from "@solidjs/testing-library";

import {
  TITLEBAR_GAP,
  TITLEBAR_PAD,
  Titlebar,
  titlebarActive,
  titlebarFit,
} from "@/components/ui/Titlebar";

afterEach(cleanup);

// jsdom has no layout and no ResizeObserver; the component only needs the
// constructor to exist; the fit itself is covered through `titlebarFit`.
beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

describe("titlebarFit", () => {
  const title = 300;
  const logo = 160;
  // Smallest bar where the logo fits left of a centred title.
  const fullAt = 2 * TITLEBAR_PAD + title + 2 * (logo + TITLEBAR_GAP);

  it("shows logo and title when the logo fits in the left gutter", () => {
    expect(titlebarFit(fullAt, title, logo)).toBe("full");
  });

  it("drops the logo first", () => {
    expect(titlebarFit(fullAt - 1, title, logo)).toBe("title");
    expect(titlebarFit(2 * TITLEBAR_PAD + title, title, logo)).toBe("title");
  });

  it("hides the whole bar once the title no longer fits", () => {
    expect(titlebarFit(2 * TITLEBAR_PAD + title - 1, title, logo)).toBe("hidden");
    expect(titlebarFit(0, title, logo)).toBe("hidden");
  });

  it("handles a bar with only a logo", () => {
    expect(titlebarFit(400, 0, logo)).toBe("full");
    expect(titlebarFit(logo + 2 * TITLEBAR_PAD - 1, 0, logo)).toBe("hidden");
  });

  it("treats a missing logo as title-only", () => {
    expect(titlebarFit(2000, title, 0)).toBe("title");
  });
});

describe("titlebarActive", () => {
  it("needs active plus a title or a logo", () => {
    expect(titlebarActive(undefined)).toBe(false);
    expect(titlebarActive({ active: false, title: "X" })).toBe(false);
    expect(titlebarActive({ active: true })).toBe(false);
    expect(titlebarActive({ active: true, title: "X" })).toBe(true);
    expect(titlebarActive({ active: true, logo: "/l.png" })).toBe(true);
  });
});

describe("Titlebar", () => {
  it("renders nothing when inactive", () => {
    render(() => <Titlebar config={{ active: false, title: "Kennemerland & IJmond" }} />);
    expect(document.querySelector("header")).toBeNull();
  });

  it("renders the title and the logo", () => {
    render(() => (
      <Titlebar config={{ active: true, title: "Kennemerland & IJmond", logo: "/logo.png" }} />
    ));
    const header = document.querySelector("header");
    expect(header?.textContent).toContain("Kennemerland & IJmond");
    expect(header?.querySelector("img")?.getAttribute("src")).toBe("/logo.png");
  });

  it("publishes its height for the fixed dialogs and clears it on unmount", () => {
    const { unmount } = render(() => <Titlebar config={{ active: true, title: "X" }} />);
    // jsdom measures every width as 0, so the bar reports itself collapsed.
    expect(document.documentElement.style.getPropertyValue("--titlebar-h")).toBe("0px");
    unmount();
    expect(document.documentElement.style.getPropertyValue("--titlebar-h")).toBe("");
  });
});
