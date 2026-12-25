import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { OffScreen } from "../../src/cached-route-view";

type OffScreenMode = "hidden" | "visible";
const cleanupEscapeTrackers = new Set<() => void>();
const savedScrollPosition = { x: 320, y: 960 };

type ScrollPosition = { x: number; y: number };

function windowScroll(): ScrollPosition {
  return { x: globalThis.scrollX, y: globalThis.scrollY };
}

function setWindowScrollPosition({ x, y }: ScrollPosition) {
  Object.defineProperties(globalThis, {
    scrollX: {
      configurable: true,
      value: x,
    },
    scrollY: {
      configurable: true,
      value: y,
    },
  });
}

function scrollWindow(position: ScrollPosition) {
  setWindowScrollPosition(position);
  globalThis.dispatchEvent(new Event("scroll"));
}

/** Gives jsdom a window that scrolls, and frames that run when told to. */
function controlScroll() {
  const frames = new Map<number, FrameRequestCallback>();
  let nextFrameId = 0;

  vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation(
    (callback) => {
      nextFrameId += 1;
      frames.set(nextFrameId, callback);
      return nextFrameId;
    }
  );
  vi.spyOn(globalThis, "cancelAnimationFrame").mockImplementation((frameId) => {
    frames.delete(frameId);
  });
  const scrollToSpy = vi
    .spyOn(globalThis, "scrollTo")
    .mockImplementation((x, y) => {
      scrollWindow({ x, y });
    });

  return {
    // A frame runs the callbacks queued before it, as a browser does.
    runFrame: () => {
      const callbacks = [...frames.values()];
      frames.clear();
      for (const callback of callbacks) {
        callback(performance.now());
      }
    },
    scrollToSpy,
  };
}

function ScrollFixture({ mode }: Readonly<{ mode: OffScreenMode }>) {
  return (
    <OffScreen mode={mode} pathname="/ejecucion">
      <p>Route content</p>
    </OffScreen>
  );
}

function createEscapeEventTracker() {
  const keydowns: KeyboardEvent[] = [];
  const keyups: KeyboardEvent[] = [];

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      keydowns.push(event);
    }
  };

  const handleKeyUp = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      keyups.push(event);
    }
  };

  document.addEventListener("keydown", handleKeyDown);
  document.addEventListener("keyup", handleKeyUp);

  const cleanup = () => {
    document.removeEventListener("keydown", handleKeyDown);
    document.removeEventListener("keyup", handleKeyUp);
    cleanupEscapeTrackers.delete(cleanup);
  };

  cleanupEscapeTrackers.add(cleanup);

  return {
    cleanup,
    keydowns,
    keyups,
  };
}

function HoverPortalFixture({ mode }: Readonly<{ mode: OffScreenMode }>) {
  const [open, setOpen] = useState(false);

  return (
    <OffScreen mode={mode} pathname="/ejecucion">
      <button
        onClick={() => {
          setOpen(true);
        }}
        type="button"
      >
        Open hover portal
      </button>
      {open
        ? createPortal(
            <button
              data-testid="hover-portal"
              onMouseLeave={() => {
                setOpen(false);
              }}
              onPointerLeave={() => {
                setOpen(false);
              }}
              type="button"
            >
              Hover portal
            </button>,
            document.body
          )
        : null}
    </OffScreen>
  );
}

function StickyHoverPortalFixture({ mode }: Readonly<{ mode: OffScreenMode }>) {
  const [open, setOpen] = useState(false);

  return (
    <OffScreen mode={mode} pathname="/ejecucion">
      <button
        onClick={() => {
          setOpen(true);
        }}
        type="button"
      >
        Open sticky hover portal
      </button>
      {open
        ? createPortal(
            <div
              data-slot="sticky-hover-popup"
              data-testid="sticky-hover-portal"
              role="menu"
            >
              Sticky hover portal
            </div>,
            document.body
          )
        : null}
    </OffScreen>
  );
}

function PersistentExternalFixture({
  mode,
}: Readonly<{ mode: OffScreenMode }>) {
  const [open, setOpen] = useState(false);

  // Global navigation lives outside the cached route but portals to <body>
  // while the route is visible, where the transient-UI tracker would
  // otherwise attribute it to that route.
  return (
    <>
      <OffScreen mode={mode} pathname="/ejecucion">
        <p>Route content</p>
      </OffScreen>
      <button
        onClick={() => {
          setOpen(true);
        }}
        type="button"
      >
        Open persistent external
      </button>
      {open
        ? createPortal(
            <nav
              data-router-cache-persistent-external="true"
              data-testid="persistent-external"
            >
              Persistent external
            </nav>,
            document.body
          )
        : null}
    </>
  );
}

function StructuralShellFixture({ mode }: Readonly<{ mode: OffScreenMode }>) {
  return (
    <>
      <OffScreen mode={mode} pathname="/ejecucion">
        <button type="button">Inside route</button>
      </OffScreen>
      <div data-testid="structural-shell">
        <div data-router-cache-container="true">Nested route-cache shell</div>
      </div>
    </>
  );
}

function AppFrameFixture({ mode }: Readonly<{ mode: OffScreenMode }>) {
  const [isGroupOpen, setIsGroupOpen] = useState(false);
  const [isPortalOpen, setIsPortalOpen] = useState(false);

  // The app's own frame, rendered in the same root as the route, grows while
  // the route shows: a menu group the person opens.
  return (
    <>
      <nav>
        <button
          onClick={() => {
            setIsGroupOpen(true);
          }}
          type="button"
        >
          Open menu group
        </button>
        {isGroupOpen ? <ul data-testid="menu-group" /> : null}
      </nav>
      <OffScreen mode={mode} pathname="/ejecucion">
        <button
          onClick={() => {
            setIsPortalOpen(true);
          }}
          type="button"
        >
          Open route popover
        </button>
        {isPortalOpen
          ? createPortal(
              <div data-testid="route-popover">Route popover</div>,
              document.body
            )
          : null}
      </OffScreen>
    </>
  );
}

afterEach(() => {
  for (const cleanup of cleanupEscapeTrackers) {
    cleanup();
  }
  setWindowScrollPosition({ x: 0, y: 0 });
  vi.restoreAllMocks();
});

describe("OffScreen", () => {
  it("keeps child effects mounted while a keep-alive route is hidden", () => {
    const mountEffect = vi.fn();
    const cleanupEffect = vi.fn();

    function EffectFixture() {
      useEffect(() => {
        mountEffect();
        return cleanupEffect;
      }, []);

      return <span>Effect fixture</span>;
    }

    const { rerender, unmount } = render(
      <OffScreen effectMode="keep-alive" mode="visible" pathname="/consulta">
        <EffectFixture />
      </OffScreen>
    );

    rerender(
      <OffScreen effectMode="keep-alive" mode="hidden" pathname="/consulta">
        <EffectFixture />
      </OffScreen>
    );
    rerender(
      <OffScreen effectMode="keep-alive" mode="visible" pathname="/consulta">
        <EffectFixture />
      </OffScreen>
    );

    expect(mountEffect).toHaveBeenCalledTimes(1);
    expect(cleanupEffect).not.toHaveBeenCalled();

    unmount();
    expect(cleanupEffect).toHaveBeenCalledTimes(1);
  });

  it("lays a visible route out as the frame's own child, with no box of the container's", () => {
    const { container } = render(
      <OffScreen mode="visible" pathname="/consulta">
        <button type="button">Inside route</button>
      </OffScreen>
    );

    const routerCacheContainer = container.querySelector(
      '[data-router-cache-container="true"]'
    );

    expect(routerCacheContainer).not.toBeNull();
    expect(routerCacheContainer).not.toHaveAttribute("class");
    expect(routerCacheContainer).toHaveStyle({ display: "contents" });
  });

  it("gives a hidden keep-alive route a box that skips its contents and takes no space", () => {
    const { container } = render(
      <OffScreen effectMode="keep-alive" mode="hidden" pathname="/consulta">
        <button type="button">Inside route</button>
      </OffScreen>
    );

    expect(
      container.querySelector('[data-router-cache-container="true"]')
    ).toHaveStyle({
      contentVisibility: "hidden",
      display: "block",
      height: "0px",
      visibility: "hidden",
    });
  });

  it("dismisses transient UI when a previously visible route becomes hidden", async () => {
    const escapeEvents = createEscapeEventTracker();
    const { rerender } = render(
      <OffScreen mode="visible" pathname="/consulta">
        <button type="button">Inside route</button>
      </OffScreen>
    );
    const insideButton = screen.getByRole("button", { name: "Inside route" });

    insideButton.focus();
    expect(insideButton).toHaveFocus();

    rerender(
      <OffScreen mode="hidden" pathname="/consulta">
        <button type="button">Inside route</button>
      </OffScreen>
    );

    await waitFor(() => {
      // The subtree is display: none, so the document has already taken focus
      // out of it, as a browser does; nothing is left focused in the route.
      expect(insideButton).not.toHaveFocus();
      expect(document.body).toHaveFocus();
      expect(escapeEvents.keydowns).toHaveLength(1);
      expect(escapeEvents.keyups).toHaveLength(1);
    });

    escapeEvents.cleanup();
  });

  it("does not dismiss transient UI for routes that mount hidden", () => {
    const escapeEvents = createEscapeEventTracker();

    render(
      <OffScreen mode="hidden" pathname="/consulta">
        <button type="button">Inside route</button>
      </OffScreen>
    );

    expect(escapeEvents.keydowns).toHaveLength(0);
    expect(escapeEvents.keyups).toHaveLength(0);

    escapeEvents.cleanup();
  });

  it("dismisses transient UI exactly once when a visible route unmounts", async () => {
    const escapeEvents = createEscapeEventTracker();
    const { unmount } = render(
      <OffScreen mode="visible" pathname="/consulta">
        <button type="button">Inside route</button>
      </OffScreen>
    );
    const insideButton = screen.getByRole("button", { name: "Inside route" });
    const blurSpy = vi.spyOn(insideButton, "blur");

    insideButton.focus();
    expect(insideButton).toHaveFocus();

    unmount();

    await waitFor(() => {
      expect(blurSpy).toHaveBeenCalledTimes(1);
      expect(escapeEvents.keydowns).toHaveLength(1);
      expect(escapeEvents.keyups).toHaveLength(1);
    });

    escapeEvents.cleanup();
  });

  it("does not blur elements outside the route container while still dispatching escape", async () => {
    const escapeEvents = createEscapeEventTracker();
    const { rerender } = render(
      <>
        <input aria-label="outside route" />
        <OffScreen mode="visible" pathname="/consulta">
          <button type="button">Inside route</button>
        </OffScreen>
      </>
    );
    const outsideInput = screen.getByLabelText("outside route");
    const outsideBlurSpy = vi.spyOn(outsideInput, "blur");

    outsideInput.focus();
    expect(outsideInput).toHaveFocus();

    rerender(
      <>
        <input aria-label="outside route" />
        <OffScreen mode="hidden" pathname="/consulta">
          <button type="button">Inside route</button>
        </OffScreen>
      </>
    );

    await waitFor(() => {
      expect(escapeEvents.keydowns).toHaveLength(1);
      expect(escapeEvents.keyups).toHaveLength(1);
    });

    expect(outsideBlurSpy).not.toHaveBeenCalled();

    escapeEvents.cleanup();
  });
});

describe("OffScreen window scroll", () => {
  it("restores the scroll the route was left at once two frames have run", () => {
    const { runFrame, scrollToSpy } = controlScroll();
    const { rerender } = render(<ScrollFixture mode="visible" />);

    scrollWindow(savedScrollPosition);
    rerender(<ScrollFixture mode="hidden" />);
    scrollWindow({ x: 0, y: 0 });
    rerender(<ScrollFixture mode="visible" />);

    runFrame();
    expect(scrollToSpy).not.toHaveBeenCalled();

    runFrame();
    expect(windowScroll()).toEqual(savedScrollPosition);
  });

  it("keeps a first visit at the top instead of the scroll of the page it came from", () => {
    const { runFrame } = controlScroll();
    // The page navigated from was scrolled down when the new route mounts.
    setWindowScrollPosition(savedScrollPosition);
    const { rerender } = render(<ScrollFixture mode="visible" />);

    // The router resets the new route to the top.
    setWindowScrollPosition({ x: 0, y: 0 });
    rerender(<ScrollFixture mode="hidden" />);
    rerender(<ScrollFixture mode="visible" />);
    runFrame();
    runFrame();

    expect(windowScroll()).toEqual({ x: 0, y: 0 });
  });

  it("returns to the top a route the user never scrolled", () => {
    const { runFrame } = controlScroll();
    const { rerender } = render(<ScrollFixture mode="visible" />);
    runFrame();
    runFrame();

    rerender(<ScrollFixture mode="hidden" />);
    scrollWindow(savedScrollPosition);
    rerender(<ScrollFixture mode="visible" />);
    runFrame();
    runFrame();

    expect(windowScroll()).toEqual({ x: 0, y: 0 });
  });

  it("records the scroll after a return, also when no wheel, touch or key announced it", () => {
    const { runFrame } = controlScroll();
    const { rerender } = render(<ScrollFixture mode="visible" />);
    const leaveAndReturn = () => {
      rerender(<ScrollFixture mode="hidden" />);
      scrollWindow({ x: 0, y: 0 });
      rerender(<ScrollFixture mode="visible" />);
      runFrame();
      runFrame();
    };

    scrollWindow(savedScrollPosition);
    leaveAndReturn();
    // The scrollbar is dragged.
    scrollWindow({ x: 40, y: 120 });
    leaveAndReturn();

    expect(windowScroll()).toEqual({ x: 40, y: 120 });
  });

  it("forgets the scroll of a route that left the cache", () => {
    const { runFrame } = controlScroll();
    const { unmount } = render(<ScrollFixture mode="visible" />);
    scrollWindow(savedScrollPosition);
    unmount();
    scrollWindow({ x: 0, y: 0 });

    render(<ScrollFixture mode="visible" />);
    runFrame();
    runFrame();

    expect(windowScroll()).toEqual({ x: 0, y: 0 });
  });
});

describe("OffScreen overlay dismissal", () => {
  it("dispatches hover-exit events for hovered portal content when the cached route becomes hidden", async () => {
    const originalQuerySelectorAll = document.querySelectorAll.bind(document);
    const querySelectorAllSpy = vi
      .spyOn(document, "querySelectorAll")
      .mockImplementation((selectors) => {
        if (selectors === ":hover") {
          return document.body.querySelectorAll('[data-testid="hover-portal"]');
        }

        return originalQuerySelectorAll(selectors);
      });

    const { rerender } = render(<HoverPortalFixture mode="visible" />);

    fireEvent.click(screen.getByRole("button", { name: "Open hover portal" }));

    expect(await screen.findByTestId("hover-portal")).toBeInTheDocument();

    rerender(<HoverPortalFixture mode="hidden" />);

    await waitFor(() => {
      expect(screen.queryByTestId("hover-portal")).not.toBeInTheDocument();
    });

    querySelectorAllSpy.mockRestore();
  });

  it("hides portal content owned by a hidden route even when it stays mounted", async () => {
    const { rerender } = render(<StickyHoverPortalFixture mode="visible" />);

    fireEvent.click(
      screen.getByRole("button", { name: "Open sticky hover portal" })
    );

    const portal = await screen.findByTestId("sticky-hover-portal");
    expect(portal).toBeInTheDocument();

    rerender(<StickyHoverPortalFixture mode="hidden" />);

    await waitFor(() => {
      expect(portal).toHaveStyle({
        display: "none",
      });
      expect(portal).toHaveAttribute("aria-hidden", "true");
    });

    rerender(<StickyHoverPortalFixture mode="visible" />);

    await waitFor(() => {
      expect(portal).not.toHaveAttribute("aria-hidden", "true");
      expect(portal).not.toHaveStyle({
        display: "none",
      });
    });
  });

  it("does not hide persistent external elements when a cached route becomes hidden", async () => {
    const { rerender } = render(<PersistentExternalFixture mode="visible" />);

    fireEvent.click(
      screen.getByRole("button", { name: "Open persistent external" })
    );

    const persistentExternal = await screen.findByTestId("persistent-external");
    expect(persistentExternal).toBeInTheDocument();

    rerender(<PersistentExternalFixture mode="hidden" />);

    await waitFor(() => {
      expect(persistentExternal).toBeInTheDocument();
      expect(persistentExternal).not.toHaveAttribute("aria-hidden", "true");
      expect(persistentExternal).not.toHaveStyle({
        display: "none",
      });
    });
  });

  it("hides only the route's portals, not what the app's frame adds around the route while it shows", async () => {
    const { rerender } = render(<AppFrameFixture mode="visible" />);

    fireEvent.click(screen.getByRole("button", { name: "Open menu group" }));
    fireEvent.click(screen.getByRole("button", { name: "Open route popover" }));
    const menuGroup = await screen.findByTestId("menu-group");
    const popover = await screen.findByTestId("route-popover");

    rerender(<AppFrameFixture mode="hidden" />);

    await waitFor(() => {
      expect(popover).toHaveAttribute("aria-hidden", "true");
    });
    expect(menuGroup).toBeVisible();
    expect(menuGroup.closest("[aria-hidden]")).toBeNull();
  });

  it("does not hide structural shells that contain route-cache containers", async () => {
    const { rerender } = render(<StructuralShellFixture mode="visible" />);

    const structuralShell = await screen.findByTestId("structural-shell");
    expect(structuralShell).toBeInTheDocument();

    rerender(<StructuralShellFixture mode="hidden" />);

    await waitFor(() => {
      expect(structuralShell).not.toHaveAttribute("aria-hidden", "true");
      expect(structuralShell).not.toHaveStyle({
        display: "none",
      });
    });
  });
});
