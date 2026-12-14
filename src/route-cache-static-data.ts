import type { StaticDataRouteOption } from "@tanstack/react-router";

import type { RouteCacheEffectMode, RouteCacheStaticOption } from "./types";

/** The key of a cached route: its pathname without trailing slashes. */
export function normalizeCachedRoutePathname(pathname: string) {
  if (pathname === "/") {
    return pathname;
  }

  let end = pathname.length;
  while (end > 0 && pathname[end - 1] === "/") {
    end -= 1;
  }
  return pathname.slice(0, end);
}

function getRouteCacheOptions(
  staticData: StaticDataRouteOption | undefined
): Exclude<RouteCacheStaticOption, boolean> | undefined {
  const routeCache = staticData?.routeCache;

  if (routeCache === true) {
    return {};
  }

  return routeCache === false ? undefined : routeCache;
}

/**
 * Builds route options for a cacheable TanStack Router route.
 *
 * TanStack Router loader-cache options are returned at the route-option level,
 * while route-cache-specific options are stored under `staticData.routeCache`.
 */
export function defineRouteCache(
  options: {
    /**
     * Controls whether effects pause or remain mounted while this route is
     * hidden.
     *
     * `"pause"` uses React Activity. `"keep-alive"` hides the retained DOM
     * without deactivating its effects.
     */
    effectMode?: RouteCacheEffectMode;
    /**
     * Maximum age, in milliseconds, for a retained route view.
     *
     * Expired cached views are not restored. This only controls the retained
     * mounted view; use TanStack Router's `staleTime`, `preloadStaleTime`,
     * and `gcTime` route options for loader-data caching.
     *
     * @defaultValue `Infinity`
     */
    maxAge?: number;
    /**
     * TanStack Router loader garbage-collection time, in milliseconds.
     *
     * This is returned as a top-level route option.
     */
    gcTime?: number;
    /**
     * TanStack Router preload freshness time, in milliseconds.
     *
     * This is returned as a top-level route option.
     */
    preloadStaleTime?: number;
    /**
     * TanStack Router loader freshness time, in milliseconds.
     *
     * This is returned as a top-level route option and does not control the
     * retained route view lifetime. Use `maxAge` for that.
     */
    staleTime?: number;
  } = {}
) {
  const { effectMode, gcTime, maxAge, preloadStaleTime, staleTime } = options;

  return {
    ...(gcTime === undefined ? {} : { gcTime }),
    ...(preloadStaleTime === undefined ? {} : { preloadStaleTime }),
    ...(staleTime === undefined ? {} : { staleTime }),
    staticData: {
      routeCache:
        maxAge === undefined && effectMode === undefined
          ? true
          : {
              ...(effectMode === undefined ? {} : { effectMode }),
              ...(maxAge === undefined ? {} : { maxAge }),
            },
    },
  };
}

export function isRouteCacheEnabled(
  staticData: StaticDataRouteOption | undefined
) {
  return getRouteCacheOptions(staticData) !== undefined;
}

export function getRouteCacheEffectMode(
  staticData: StaticDataRouteOption | undefined
): RouteCacheEffectMode {
  return getRouteCacheOptions(staticData)?.effectMode ?? "pause";
}

/** A route with a finite `maxAge` is stale once it is older than that. */
export function isCachedRouteStale(
  route: { createdAt?: number; staticData: StaticDataRouteOption } | undefined,
  now = Date.now()
) {
  if (!route) {
    return false;
  }

  const maxAge = getRouteCacheOptions(route.staticData)?.maxAge;

  if (maxAge === undefined || !Number.isFinite(maxAge)) {
    return false;
  }

  return now - (route.createdAt ?? now) > Math.max(maxAge, 0);
}
