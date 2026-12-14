"use client";

import type { RouteCacheStaticOption } from "./types";

export {
  useRouteCacheErrorBoundary,
  useRouteCacheNavigation,
  useRouterCache,
} from "./cache-hooks";
export { RouterCacheOutlet } from "./route-cache-manager";
export {
  useRouteCacheActive,
  useRouteCacheActivity,
  useRouteCacheEffect,
} from "./route-activity";
export type { CachedRouteData, CachedRoutes } from "./router-cache";
export { RouterCacheProvider } from "./router-cache";
export { defineRouteCache } from "./route-cache-static-data";
export type * from "./types";

declare module "@tanstack/react-router" {
  // oxlint-disable-next-line typescript/consistent-type-definitions -- TanStack extends this contract through declaration merging.
  interface StaticDataRouteOption {
    /**
     * Enables retained route-view caching for this route.
     *
     * Use `true` for default behavior, or pass an options object for
     * route-cache-specific settings such as `maxAge`.
     */
    routeCache?: RouteCacheStaticOption;
  }
}
