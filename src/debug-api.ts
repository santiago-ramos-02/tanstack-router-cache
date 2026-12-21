import type { CachedRoutes } from "./router-cache";

type RouterCacheDebugSnapshot = ReturnType<typeof buildDebugSnapshot>;

type RouterCacheDebugApi = {
  getSnapshot: () => RouterCacheDebugSnapshot;
  lastSnapshot?: RouterCacheDebugSnapshot;
  refresh: () => RouterCacheDebugSnapshot;
  setWarningThreshold: (nextThreshold?: number | null) => void;
  warningThreshold?: number | null;
};

type WarningState = {
  exceeded: boolean;
  threshold: number | null;
};

declare global {
  // oxlint-disable-next-line typescript/consistent-type-definitions -- Window extensions require declaration merging.
  interface Window {
    __TANSTACK_ROUTER_CACHE_DEBUG__?: RouterCacheDebugApi;
  }
}

// Bundlers replace `process.env.NODE_ENV` with a literal, so a production
// build drops the debug API entirely. Like React, the package needs that
// replacement (or Node) to run.
declare const process: { env: { NODE_ENV?: string } };

const DYNAMIC_SEGMENT_PATTERNS = [
  /^\d{4,}$/u,
  /^[0-9a-f]{8,}$/iu,
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu,
];

function buildDebugSnapshot(
  cachedRoutes: CachedRoutes,
  visiblePathname: string
) {
  const cachedRoutePathnames = Object.keys(cachedRoutes).toSorted((a, b) =>
    a.localeCompare(b)
  );
  const dynamicLookingRoutePathnames = cachedRoutePathnames.filter((pathname) =>
    pathname
      .split("/")
      .some((segment) =>
        DYNAMIC_SEGMENT_PATTERNS.some((pattern) => pattern.test(segment))
      )
  );
  const hiddenCachedRouteCount = cachedRoutePathnames.filter(
    (pathname) => pathname !== visiblePathname
  ).length;

  return {
    cachedRoutePathnames,
    dynamicLookingRouteCount: dynamicLookingRoutePathnames.length,
    dynamicLookingRoutePathnames,
    hiddenCachedRouteCount,
    hiddenContainerCount: document.querySelectorAll(
      '[data-router-cache-container="true"][data-router-cache-mode="hidden"]'
    ).length,
    totalCachedRouteCount: cachedRoutePathnames.length,
    visiblePathname,
  };
}

// The outlet republishes the API on every navigation, so the threshold and
// whether it is already exceeded outlive each published object.
const warning: WarningState = {
  exceeded: false,
  threshold: null,
};

/** Warns once each time the cached route count goes over the threshold. */
function checkWarningThreshold(snapshot: RouterCacheDebugSnapshot) {
  const { threshold } = warning;
  const exceeded =
    threshold !== null && snapshot.totalCachedRouteCount > threshold;

  if (exceeded && !warning.exceeded) {
    // oxlint-disable-next-line eslint/no-console -- The documented threshold warning goes to the developer's console.
    console.warn(
      `[tanstack-router-cache] ${snapshot.totalCachedRouteCount} cached routes exceed the warning threshold of ${threshold}.`,
      snapshot.cachedRoutePathnames
    );
  }
  warning.exceeded = exceeded;
}

/**
 * Publishes `window.__TANSTACK_ROUTER_CACHE_DEBUG__` outside production and
 * returns its removal.
 */
export function publishDebugApi(
  cachedRoutes: CachedRoutes,
  visiblePathname: string
) {
  if (process.env.NODE_ENV === "production") {
    return;
  }

  const recordSnapshot = () => {
    const snapshot = buildDebugSnapshot(cachedRoutes, visiblePathname);
    checkWarningThreshold(snapshot);
    return snapshot;
  };
  const api: RouterCacheDebugApi = {
    getSnapshot: () => api.lastSnapshot ?? api.refresh(),
    lastSnapshot: recordSnapshot(),
    refresh: () => {
      api.lastSnapshot = recordSnapshot();
      return api.lastSnapshot;
    },
    setWarningThreshold: (nextThreshold) => {
      warning.threshold =
        typeof nextThreshold === "number" ? nextThreshold : null;
      warning.exceeded = false;
      api.refresh();
    },
    get warningThreshold() {
      return warning.threshold;
    },
  };

  window.__TANSTACK_ROUTER_CACHE_DEBUG__ = api;
  // Hidden containers are counted again once the navigation has painted.
  const frameId = requestAnimationFrame(() => {
    api.refresh();
  });

  return () => {
    cancelAnimationFrame(frameId);
    if (window.__TANSTACK_ROUTER_CACHE_DEBUG__ === api) {
      window.__TANSTACK_ROUTER_CACHE_DEBUG__ = undefined;
    }
  };
}
