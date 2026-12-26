import { useLocation } from "@tanstack/react-router";
import { useEffect, useReducer, useState } from "react";

import { useEventListener } from "./events";
import { normalizeCachedRoutePathname } from "./route-cache-static-data";
import type { CachedRouteData } from "./router-cache";
import {
  useOptionalRouterCacheContext,
  useRouterCacheContext,
} from "./router-cache";
import type {
  RouteCacheNavigationComplete,
  RouteCacheNavigationStart,
} from "./types";

export function useRouterCache() {
  const { cachedRoutes, deleteCachedRoutes } = useRouterCacheContext();
  const [, rerender] = useReducer((count: number) => count + 1, 0);

  useEventListener({
    activeChange: () => {
      rerender();
    },
  });

  const destroy = (pathname: string | string[]) => {
    deleteCachedRoutes(Array.isArray(pathname) ? pathname : [pathname]);
  };

  const destroyAll = () => {
    deleteCachedRoutes(Object.keys(cachedRoutes));
  };

  const invalidateWhere = (
    predicate: (pathname: string, route: CachedRouteData) => boolean
  ) => {
    const pathnames = Object.entries(cachedRoutes).flatMap(
      ([pathname, route]) => (predicate(pathname, route) ? [pathname] : [])
    );

    if (pathnames.length > 0) {
      deleteCachedRoutes(pathnames);
    }

    return pathnames;
  };

  return {
    cachedRoutes,
    destroy,
    destroyAll,
    invalidateWhere,
    isCached: (pathname: string) =>
      Object.hasOwn(cachedRoutes, normalizeCachedRoutePathname(pathname)),
  };
}

type RouteCacheNavigationState = {
  activeNavigation: RouteCacheNavigationStart | null;
  lastCompletedNavigation: RouteCacheNavigationComplete | null;
};

const INITIAL_NAVIGATION_STATE: RouteCacheNavigationState = {
  activeNavigation: null,
  lastCompletedNavigation: null,
};

export function useRouteCacheNavigation() {
  const [state, setState] = useState(INITIAL_NAVIGATION_STATE);

  useEventListener({
    cachedNavigationStart: (navigation) => {
      setState((current) => ({ ...current, activeNavigation: navigation }));
    },
    cachedNavigationCancel: (navigation) => {
      setState((current) =>
        current.activeNavigation?.pathname === navigation.pathname
          ? { ...current, activeNavigation: null }
          : current
      );
    },
    cachedNavigationComplete: (navigation) => {
      setState((current) => ({
        activeNavigation:
          current.activeNavigation?.pathname === navigation.pathname
            ? null
            : current.activeNavigation,
        lastCompletedNavigation: navigation,
      }));
    },
  });

  return state;
}

/**
 * Marks a route as failed while its error fallback is mounted: the route
 * leaves the cache when the user leaves it.
 */
export function useRouteCacheErrorBoundary(pathname?: string) {
  const context = useOptionalRouterCacheContext();
  const releaseErroredRoute = context?.releaseErroredRoute;
  const retainErroredRoute = context?.retainErroredRoute;
  const routePathname = useLocation({
    select: (location) => location.pathname,
  });

  useEffect(() => {
    if (!(releaseErroredRoute && retainErroredRoute)) {
      return;
    }

    const targetPathname = normalizeCachedRoutePathname(
      pathname ?? routePathname
    );

    retainErroredRoute(targetPathname);

    return () => {
      releaseErroredRoute(targetPathname);
    };
  }, [pathname, releaseErroredRoute, retainErroredRoute, routePathname]);
}
