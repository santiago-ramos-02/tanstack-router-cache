import type { RouterEvents } from "@tanstack/react-router";
import {
  useChildMatches,
  useMatches,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { useEffect, useEffectEvent, useLayoutEffect, useRef } from "react";

import { emit } from "./events";
import {
  isCachedRouteStale,
  isRouteCacheEnabled,
  normalizeCachedRoutePathname,
} from "./route-cache-static-data";
import type {
  CachedRouteData,
  CachedRoutes,
  RouterCacheContextState,
} from "./router-cache";
import type { RouterMatch } from "./router-snapshot";
import type { ActivityMode } from "./types";

/**
 * The matches the router presents. It reads each one from a store by its
 * route, and the store of a route that is leaving is empty although the
 * router's types say otherwise. A list with every match keeps its identity.
 */
export function presentRouterMatches(
  matches: readonly (RouterMatch | undefined)[]
): readonly RouterMatch[] {
  return matches.every((match) => match !== undefined)
    ? matches
    : matches.filter((match) => match !== undefined);
}

export function isReadyCachedRoute(route: CachedRouteData | undefined) {
  return Boolean(
    route &&
    isRouteCacheEnabled(route.staticData) &&
    !isCachedRouteStale(route) &&
    route.ready &&
    route.rootRouteId &&
    route.routerSnapshot
  );
}

/**
 * A link from another route to a cached route's bare pathname, without search
 * or hash, returns to the href its view was left at.
 */
export function shouldRestoreCachedHref({
  cacheEnabled,
  cachedHref,
  currentHref,
  currentPathname,
  previousPathname,
}: {
  cacheEnabled: boolean;
  cachedHref: string | undefined;
  currentHref: string;
  currentPathname: string;
  previousPathname: string | undefined;
}) {
  return (
    cacheEnabled &&
    cachedHref !== undefined &&
    cachedHref !== "" &&
    previousPathname !== undefined &&
    previousPathname !== currentPathname &&
    currentHref === currentPathname &&
    cachedHref !== currentHref
  );
}

export function useRouterVisit() {
  const routerLocation = useRouterState({ select: (state) => state.location });
  const routerResolvedLocation = useRouterState({
    select: (state) => state.resolvedLocation,
  });
  const matches = presentRouterMatches(useMatches());
  const childMatches = presentRouterMatches(useChildMatches());
  const routerPathname = normalizeCachedRoutePathname(routerLocation.pathname);
  const resolvedPathname = normalizeCachedRoutePathname(
    routerResolvedLocation?.pathname ?? routerPathname
  );
  const currentMatch = matches.at(-1);
  const currentMatchPathname = currentMatch?.pathname
    ? normalizeCachedRoutePathname(currentMatch.pathname)
    : undefined;
  // The router renders the route being left until the destination resolves.
  const isCurrentMatchResolved = currentMatchPathname === routerPathname;

  return {
    currentMatchPathname,
    hasErroredMatch:
      routerPathname === resolvedPathname &&
      matches.some((match) => match.status === "error"),
    isCurrentMatchReady:
      isCurrentMatchResolved && currentMatch?.status === "success",
    isCurrentMatchResolved,
    matches,
    // The route the outlet renders: its first child match, or the current one.
    rootRouteId: isCurrentMatchResolved
      ? (childMatches[0] ?? currentMatch)?.routeId
      : undefined,
    // The page's own route, which the per-route limit counts by. The root one
    // may be a layout that every page shares.
    routeId: isCurrentMatchResolved ? currentMatch?.routeId : undefined,
    routerLocation,
    routerPathname,
    routerResolvedLocation,
    // The deepest cache-enabled match decides the route's cache options.
    staticData: isCurrentMatchResolved
      ? childMatches.findLast((match) => isRouteCacheEnabled(match.staticData))
          ?.staticData
      : undefined,
  };
}

/**
 * Announces a navigation to a ready cached route when it starts, when another
 * navigation cancels it, and once the revealed route has painted.
 */
export function useCachedNavigationEvents(
  routerPathname: string,
  destinationRoute: CachedRouteData | undefined
) {
  const pendingNavigationRef = useRef<{
    pathname: string;
    startedAt: number;
  } | null>(null);
  const previousPathnameRef = useRef<string | undefined>(undefined);

  useLayoutEffect(() => {
    const pendingNavigation = pendingNavigationRef.current;

    if (pendingNavigation && pendingNavigation.pathname !== routerPathname) {
      emit("cachedNavigationCancel", pendingNavigation);
      pendingNavigationRef.current = null;
    }

    const lastVisitedPathname = previousPathnameRef.current;

    if (
      !lastVisitedPathname ||
      lastVisitedPathname === routerPathname ||
      !isReadyCachedRoute(destinationRoute) ||
      pendingNavigationRef.current?.pathname === routerPathname
    ) {
      return;
    }

    const navigation = {
      pathname: routerPathname,
      startedAt: performance.now(),
    };

    pendingNavigationRef.current = navigation;
    emit("cachedNavigationStart", navigation);
  }, [destinationRoute, routerPathname]);

  useEffect(() => {
    const pendingNavigation = pendingNavigationRef.current;

    if (routerPathname !== pendingNavigation?.pathname) {
      return;
    }

    let paintFrameId = 0;
    const visibleFrameId = requestAnimationFrame(() => {
      const visibleAt = performance.now();

      paintFrameId = requestAnimationFrame(() => {
        const paintedAt = performance.now();

        if (
          pendingNavigationRef.current?.pathname !== pendingNavigation.pathname
        ) {
          return;
        }

        pendingNavigationRef.current = null;
        emit("cachedNavigationComplete", {
          ...pendingNavigation,
          duration: paintedAt - pendingNavigation.startedAt,
          paintedAt,
          visibleAt,
        });
      });
    });

    return () => {
      cancelAnimationFrame(visibleFrameId);
      cancelAnimationFrame(paintFrameId);
    };
  }, [routerPathname]);

  useEffect(() => {
    previousPathnameRef.current = routerPathname;
  }, [routerPathname]);
}

/**
 * A revisit to a cached route's bare pathname goes back to the href its view
 * was left at, and every revisit marks the route as just visited.
 */
export function useCachedHrefRestore(
  cachedRoutes: CachedRoutes,
  touchCachedRoutes: RouterCacheContextState["touchCachedRoutes"]
) {
  const router = useRouter();

  // Runs before the router loads the destination. Calling `navigate` from here
  // supersedes that load, so a bare revisit never resolves, renders or caches
  // before its cached href replaces it.
  const handleBeforeNavigate = useEffectEvent(
    ({
      fromLocation,
      pathChanged,
      toLocation,
    }: RouterEvents["onBeforeNavigate"]) => {
      const toPathname = normalizeCachedRoutePathname(toLocation.pathname);
      const route = cachedRoutes[toPathname];

      if (!route || isCachedRouteStale(route)) {
        return;
      }

      if (pathChanged) {
        touchCachedRoutes([toPathname]);
      }

      if (
        route.href &&
        shouldRestoreCachedHref({
          cacheEnabled: isRouteCacheEnabled(route.staticData),
          cachedHref: route.href,
          currentHref: toLocation.href,
          currentPathname: toPathname,
          previousPathname: fromLocation
            ? normalizeCachedRoutePathname(fromLocation.pathname)
            : undefined,
        })
      ) {
        void router.navigate({
          href: route.href,
          replace: true,
          resetScroll: false,
        });
      }
    }
  );

  useEffect(
    () =>
      router.subscribe("onBeforeNavigate", (event) => {
        handleBeforeNavigate(event);
      }),
    [router]
  );
}

/**
 * Announces each cached route's mode when it changes. A route that enters the
 * cache hidden was never announced, so it is not announced hidden either; a
 * route that leaves the cache is.
 */
export function useActivityAnnouncements(
  cachedRoutes: CachedRoutes,
  visiblePathname: string
) {
  const routeModesRef = useRef(new Map<string, ActivityMode>());

  useLayoutEffect(() => {
    const previousModes = routeModesRef.current;
    const nextModes = new Map(
      Object.keys(cachedRoutes).map(
        (pathname) =>
          [
            pathname,
            pathname === visiblePathname ? "visible" : "hidden",
          ] as const
      )
    );

    for (const [pathname, mode] of nextModes) {
      const previousMode = previousModes.get(pathname);

      if (
        previousMode !== mode &&
        !(previousMode === undefined && mode === "hidden")
      ) {
        emit("activeChange", { mode, pathname });
      }
    }

    for (const pathname of previousModes.keys()) {
      if (!nextModes.has(pathname)) {
        emit("activeChange", { mode: "hidden", pathname });
      }
    }

    routeModesRef.current = nextModes;
  }, [cachedRoutes, visiblePathname]);
}
