import { Match, RouterContextProvider } from "@tanstack/react-router";
import {
  Activity,
  memo,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { CSSProperties, ReactNode } from "react";

import { RouteCacheActivityProvider } from "./route-activity";
import type { RouterSnapshot } from "./router-cache";
import {
  dismissTransientUi,
  registerRouteContainer,
  syncTransientUiRouteActivity,
} from "./transient-ui";
import type { ActivityMode, RouteCacheEffectMode } from "./types";

type OffScreenProps = {
  children: ReactNode;
  effectMode?: RouteCacheEffectMode;
  mode: ActivityMode;
  pathname: string;
};

const windowScrollPositions = new Map<string, { x: number; y: number }>();
/**
 * Content that loads after the route shows grows the page, so the scroll is
 * restored again at these delays, in milliseconds, until the user scrolls.
 */
const IMMEDIATE_SCROLL_RESTORE_DELAY = 0;
const EARLY_SCROLL_RESTORE_DELAY = 80;
const MIDDLE_SCROLL_RESTORE_DELAY = 240;
const LATE_SCROLL_RESTORE_DELAY = 600;
const FINAL_SCROLL_RESTORE_DELAY = 1000;
const SCROLL_RESTORE_DELAYS = [
  IMMEDIATE_SCROLL_RESTORE_DELAY,
  EARLY_SCROLL_RESTORE_DELAY,
  MIDDLE_SCROLL_RESTORE_DELAY,
  LATE_SCROLL_RESTORE_DELAY,
  FINAL_SCROLL_RESTORE_DELAY,
];
const SCROLL_TRACKING_INTERVAL_MS = 200;
const SCROLL_KEYS = new Set([
  " ",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "End",
  "Home",
  "PageDown",
  "PageUp",
]);

/**
 * A visible route's container generates no box, so the route's own elements
 * are the frame's children: the frame's flex, grid and child selectors (such
 * as centering its direct children) lay out a kept route exactly as one that
 * is not kept.
 */
const VISIBLE_STYLE = { display: "contents" } satisfies CSSProperties;

/**
 * A hidden route whose effects are still connected keeps its layout. Its
 * observers (a virtualized list that measures its rows, a positioner) stay
 * connected, and `display: none` would hand them every element at zero size,
 * so a virtualized list would render, or load, everything. With
 * `content-visibility: hidden` the browser neither lays out nor paints the
 * contents and their sizes stay as they were. The container takes no space,
 * and `visibility` and `inert` keep the route out of sight and reach, also
 * where `content-visibility` is not supported. It needs a box of its own for
 * that; turning the `contents` container into this box lays nothing out again
 * while the contents are skipped, so their observers see no new sizes.
 */
const HIDDEN_CONNECTED_STYLE = {
  contentVisibility: "hidden",
  display: "block",
  flex: "none",
  height: 0,
  minHeight: 0,
  overflow: "hidden",
  visibility: "hidden",
} satisfies CSSProperties;

/** A hidden route whose effects are disconnected leaves the layout. */
const HIDDEN_DISCONNECTED_STYLE = { display: "none" } satisfies CSSProperties;

/**
 * Runs `callback` in a task after the next frame paints, the way React renders
 * hidden content at a lower priority than what the user sees. Returns its
 * cancellation.
 */
function scheduleAfterPaint(callback: () => void) {
  let isCancelled = false;
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const frameId = requestAnimationFrame(() => {
    timeoutId = setTimeout(() => {
      if (!isCancelled) {
        callback();
      }
    }, 0);
  });

  return () => {
    isCancelled = true;
    cancelAnimationFrame(frameId);
    clearTimeout(timeoutId);
  };
}

/**
 * The retained subtree. A memo boundary, so it renders only when its own mode
 * changes, never because its container did.
 */
function RetainedRouteContent({
  children,
  effectMode,
  mode,
}: Readonly<{
  children: ReactNode;
  effectMode: RouteCacheEffectMode;
  mode: ActivityMode;
}>) {
  return effectMode === "keep-alive" ? (
    children
  ) : (
    <Activity mode={mode}>{children}</Activity>
  );
}

const RetainedRoute = memo(RetainedRouteContent);

export function OffScreen({
  children,
  effectMode = "pause",
  mode,
  pathname,
}: Readonly<OffScreenProps>) {
  const containerRef = useRef<HTMLDivElement>(null);
  // The mode the retained subtree is in. Revealing a route shows it in the
  // navigation's commit. Hiding one only hides its container there; the
  // subtree is retired (effects disconnected, transient UI dismissed) in a
  // later task, after the revealed route paints, so the navigation's commit
  // renders and lays out nothing of the route it leaves.
  const [retainedMode, setRetainedMode] = useState(mode);

  if (mode === "visible" && retainedMode !== "visible") {
    setRetainedMode("visible");
  }

  const subtreeMode = mode === "visible" ? "visible" : retainedMode;
  // Hidden from the screen while its effects still run: a `keep-alive` route
  // always, a paused route until it is retired.
  const isHiddenConnected =
    mode === "hidden" &&
    (effectMode === "keep-alive" || subtreeMode === "visible");

  useLayoutEffect(() => {
    const container = containerRef.current;
    return container ? registerRouteContainer(container) : undefined;
  }, []);

  useLayoutEffect(() => {
    syncTransientUiRouteActivity(pathname, mode);
  }, [mode, pathname]);

  const subtreeModeRef = useRef(subtreeMode);

  useLayoutEffect(() => {
    subtreeModeRef.current = subtreeMode;
  }, [subtreeMode]);

  // Retiring dismisses the route's transient UI while its listeners are still
  // connected, then hides the subtree.
  useLayoutEffect(() => {
    if (subtreeMode === "hidden" || mode === "visible") {
      return;
    }

    const container = containerRef.current;

    return scheduleAfterPaint(() => {
      dismissTransientUi(container, pathname);
      setRetainedMode("hidden");
    });
  }, [mode, pathname, subtreeMode]);

  // A route unmounted before it is retired dismisses its transient UI then.
  useLayoutEffect(() => {
    const container = containerRef.current;

    return () => {
      if (subtreeModeRef.current === "visible") {
        dismissTransientUi(container, pathname);
      }
    };
  }, [pathname]);

  useLayoutEffect(() => {
    if (mode === "hidden") {
      return;
    }

    const saveScrollPosition = () => {
      windowScrollPositions.set(pathname, {
        x: globalThis.scrollX,
        y: globalThis.scrollY,
      });
    };
    const savedPosition = windowScrollPositions.get(pathname);
    // One signal owns every listener of this visit, so each way out of the
    // effect releases them the same way.
    const visit = new AbortController();
    const { signal } = visit;
    let userRequestedScroll = false;
    // The timer runs for the whole visit but records only once tracking
    // starts, so a restored route is not overwritten before it is restored.
    let isTrackingScroll = false;
    const scrollTrackingIntervalId = setInterval(() => {
      if (isTrackingScroll) {
        saveScrollPosition();
      }
    }, SCROLL_TRACKING_INTERVAL_MS);
    const markUserRequestedScroll = () => {
      userRequestedScroll = true;
    };

    // oxlint-disable-next-line github/prefer-observers -- Exact window scroll coordinates cannot be observed with IntersectionObserver.
    globalThis.addEventListener(
      "scroll",
      () => {
        if (!savedPosition || userRequestedScroll) {
          saveScrollPosition();
        }
      },
      { signal }
    );
    for (const type of ["wheel", "touchstart"] as const) {
      globalThis.addEventListener(type, markUserRequestedScroll, {
        passive: true,
        signal,
      });
    }
    globalThis.addEventListener("pointerdown", markUserRequestedScroll, {
      signal,
    });
    globalThis.addEventListener(
      "keydown",
      (event) => {
        if (SCROLL_KEYS.has(event.key)) {
          markUserRequestedScroll();
        }
      },
      { signal }
    );

    if (!savedPosition) {
      // A first visit starts where the router puts it, at the top. The window
      // still holds the scroll of the page navigated from, so it is not saved
      // now: saving it would restore that page's scroll here once the route
      // turns visible again. Tracking records this route's own scroll.
      isTrackingScroll = true;
      return () => {
        clearInterval(scrollTrackingIntervalId);
        visit.abort();
      };
    }

    const restoreScrollPosition = () => {
      if (userRequestedScroll) {
        return;
      }

      globalThis.scrollTo(savedPosition.x, savedPosition.y);
      saveScrollPosition();
      isTrackingScroll = true;
    };

    const timeoutIds: ReturnType<typeof setTimeout>[] = [];
    let frameId = requestAnimationFrame(() => {
      frameId = requestAnimationFrame(() => {
        restoreScrollPosition();
        for (const delay of SCROLL_RESTORE_DELAYS) {
          timeoutIds.push(setTimeout(restoreScrollPosition, delay));
        }
      });
    });

    return () => {
      cancelAnimationFrame(frameId);
      for (const timeoutId of timeoutIds) {
        clearTimeout(timeoutId);
      }
      clearInterval(scrollTrackingIntervalId);
      visit.abort();
    };
  }, [mode, pathname]);

  let style: CSSProperties = VISIBLE_STYLE;
  if (mode === "hidden") {
    style = isHiddenConnected
      ? HIDDEN_CONNECTED_STYLE
      : HIDDEN_DISCONNECTED_STYLE;
  }

  return (
    <div
      aria-hidden={isHiddenConnected ? true : undefined}
      data-router-cache-container="true"
      data-router-cache-effect-mode={effectMode}
      data-router-cache-mode={mode}
      data-router-cache-pathname={pathname}
      inert={isHiddenConnected}
      ref={containerRef}
      style={style}
    >
      {/* Only the hooks that read the activity render when the user leaves;
          the retained subtree waits for the retire. */}
      <RouteCacheActivityProvider mode={mode} pathname={pathname}>
        <RetainedRoute effectMode={effectMode} mode={subtreeMode}>
          {children}
        </RetainedRoute>
      </RouteCacheActivityProvider>
    </div>
  );
}

/**
 * One retained route view. It is a memo boundary so a navigation renders only
 * the views whose mode changes; the others keep their element and are never
 * reconciled. The outlet element is kept too, so a mode change does not hand
 * the retained subtree new children.
 */
function CachedRouteViewContent({
  effectMode,
  mode,
  pathname,
  rootRouteId,
  routerSnapshot,
}: Readonly<{
  effectMode: RouteCacheEffectMode;
  mode: ActivityMode;
  pathname: string;
  rootRouteId: string;
  routerSnapshot: RouterSnapshot;
}>) {
  const outlet = useMemo(
    () => (
      <RouterContextProvider router={routerSnapshot}>
        <Match routeId={rootRouteId} />
      </RouterContextProvider>
    ),
    [rootRouteId, routerSnapshot]
  );

  return (
    <OffScreen effectMode={effectMode} mode={mode} pathname={pathname}>
      {outlet}
    </OffScreen>
  );
}

export const CachedRouteView = memo(CachedRouteViewContent);
