import type { CachedRoutes } from "./router-cache";

type RouterCacheDebugSnapshot = ReturnType<typeof buildDebugSnapshot>;

type RouterCacheDebugApi = {
  getSnapshot: () => RouterCacheDebugSnapshot;
  lastSnapshot?: RouterCacheDebugSnapshot;
  refresh: () => RouterCacheDebugSnapshot;
  setWarningThreshold: (nextThreshold?: number | null) => void;
  warningThreshold?: number | null;
};

declare global {
  // oxlint-disable-next-line typescript/consistent-type-definitions -- Window extensions require declaration merging.
  interface Window {
    __TANSTACK_ROUTER_CACHE_DEBUG__?: RouterCacheDebugApi;
  }
}

// Defined by Node and by bundlers that replace `process.env.NODE_ENV`; read
// only after `typeof` confirms it exists.
declare const process: { env: { NODE_ENV?: string } } | undefined;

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

function isProduction() {
  return (
    // oxlint-disable-next-line unicorn/no-typeof-undefined, typescript/prefer-optional-chain -- `process?.env` throws a ReferenceError when `process` is undeclared.
    typeof process !== "undefined" && process.env.NODE_ENV === "production"
  );
}

/**
 * Publishes `window.__TANSTACK_ROUTER_CACHE_DEBUG__` outside production and
 * returns its removal.
 */
export function publishDebugApi(
  cachedRoutes: CachedRoutes,
  visiblePathname: string
) {
  if (isProduction()) {
    return;
  }

  const api: RouterCacheDebugApi = {
    getSnapshot: () => api.lastSnapshot ?? api.refresh(),
    lastSnapshot: buildDebugSnapshot(cachedRoutes, visiblePathname),
    refresh: () => {
      api.lastSnapshot = buildDebugSnapshot(cachedRoutes, visiblePathname);
      return api.lastSnapshot;
    },
    setWarningThreshold: (nextThreshold) => {
      api.warningThreshold =
        typeof nextThreshold === "number" ? nextThreshold : null;
    },
    warningThreshold: window.__TANSTACK_ROUTER_CACHE_DEBUG__?.warningThreshold,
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
