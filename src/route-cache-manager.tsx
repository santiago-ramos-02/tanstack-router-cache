import { Outlet, useRouter } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useEffect, useLayoutEffect, useState } from "react";

import { CachedRouteView } from "./cached-route-view";
import { publishDebugApi } from "./debug-api";
import {
  isReadyCachedRoute,
  useActivityAnnouncements,
  useCachedHrefRestore,
  useCachedNavigationEvents,
  useRouterVisit,
} from "./navigation";
import {
  getRouteCacheEffectMode,
  isCachedRouteStale,
  isRouteCacheEnabled,
} from "./route-cache-static-data";
import type {
  CachedRouteData,
  CachedRoutes,
  RouterCacheContextState,
  RouterSnapshot,
} from "./router-cache";
import { useRouterCacheContext } from "./router-cache";
import { createRouterSnapshot, syncRouterSnapshot } from "./router-snapshot";
import type { RouteCacheEffectMode } from "./types";

type RouterVisit = ReturnType<typeof useRouterVisit>;

type EnteringRoute = {
  effectMode: RouteCacheEffectMode;
  pathname: string;
  rootRouteId: string;
  routerSnapshot: NonNullable<RouterSnapshot>;
};

/**
 * A first visit renders in a retained view from its first render, with the
 * snapshot the cache then stores, so storing it remounts nothing. Rendering it
 * in the live outlet first would mount it again in its retained view. The
 * snapshot is created once per visit and kept in state, updated while
 * rendering when the visit changes.
 */
function useEnteringRoute(
  visit: RouterVisit,
  isFirstVisit: boolean
): EnteringRoute | null {
  const router = useRouter();
  const [storedEnteringRoute, setEnteringRoute] =
    useState<EnteringRoute | null>(null);
  const {
    matches,
    rootRouteId,
    routerLocation,
    routerPathname,
    routerResolvedLocation,
    staticData,
  } = visit;
  let enteringRoute: EnteringRoute | null = null;

  if (isFirstVisit && rootRouteId !== undefined && staticData !== undefined) {
    enteringRoute =
      storedEnteringRoute?.pathname === routerPathname &&
      storedEnteringRoute.rootRouteId === rootRouteId
        ? storedEnteringRoute
        : {
            effectMode: getRouteCacheEffectMode(staticData),
            pathname: routerPathname,
            rootRouteId,
            routerSnapshot: createRouterSnapshot({
              matches,
              router,
              routerLocation,
              routerResolvedLocation,
            }),
          };
  }

  if (enteringRoute !== storedEnteringRoute) {
    setEnteringRoute(enteringRoute);
  }

  return enteringRoute;
}

/**
 * Stores the visible route in the cache, or drops it when its match errored or
 * it turned its cache off. TanStack Router has no event for matches the loader
 * republishes in the background, so this follows the render. It is a layout
 * effect so a first visit is stored before paint.
 */
function useCachedRouteSync({
  destinationRoute,
  enteringSnapshot,
  setCachedRoutes,
  visit,
}: {
  destinationRoute: CachedRouteData | undefined;
  enteringSnapshot: RouterSnapshot | undefined;
  setCachedRoutes: RouterCacheContextState["setCachedRoutes"];
  visit: RouterVisit;
}) {
  const router = useRouter();
  const {
    hasErroredMatch,
    isCurrentMatchReady,
    isCurrentMatchResolved,
    matches,
    rootRouteId,
    routeId,
    routerLocation,
    routerPathname,
    routerResolvedLocation,
    staticData,
  } = visit;
  const routerHref = routerLocation.href;

  useLayoutEffect(() => {
    if (hasErroredMatch || (isCurrentMatchResolved && !staticData)) {
      if (destinationRoute) {
        setCachedRoutes(routerPathname, undefined);
      }
      return;
    }

    if (!isCurrentMatchReady || !staticData) {
      return;
    }

    const input = { matches, router, routerLocation, routerResolvedLocation };
    // A first visit already renders in its retained view; storing that view's
    // snapshot keeps it mounted.
    let routerSnapshot = destinationRoute?.routerSnapshot ?? enteringSnapshot;

    if (routerSnapshot && !syncRouterSnapshot(routerSnapshot, input)) {
      // A snapshot from `defaultCachedRoutes` is kept while its href is current.
      if (
        destinationRoute?.ready &&
        destinationRoute.href === routerHref &&
        isRouteCacheEnabled(destinationRoute.staticData)
      ) {
        return;
      }

      routerSnapshot = undefined;
    }

    setCachedRoutes(routerPathname, {
      href: routerHref,
      rootRouteId,
      routeId,
      ready: true,
      routerSnapshot: routerSnapshot ?? createRouterSnapshot(input),
      staticData,
    });
  }, [
    destinationRoute,
    enteringSnapshot,
    hasErroredMatch,
    isCurrentMatchReady,
    isCurrentMatchResolved,
    matches,
    rootRouteId,
    routeId,
    router,
    routerHref,
    routerLocation,
    routerPathname,
    routerResolvedLocation,
    setCachedRoutes,
    staticData,
  ]);
}

/**
 * Drops the routes that show an error fallback once the user leaves them, so a
 * return opens them afresh. The visible one stays: taking it out would mount
 * its screen again without the fallback, which would put it back in the cache,
 * fail again and repeat without end.
 */
function useErroredRouteEviction(
  {
    cachedRoutes,
    deleteCachedRoutes,
    erroredRouteCounts,
  }: RouterCacheContextState,
  visiblePathname: string
) {
  useLayoutEffect(() => {
    const leftErrored = Object.keys(erroredRouteCounts).filter(
      (pathname) =>
        pathname !== visiblePathname && Object.hasOwn(cachedRoutes, pathname)
    );

    if (leftErrored.length > 0) {
      deleteCachedRoutes(leftErrored);
    }
  }, [cachedRoutes, deleteCachedRoutes, erroredRouteCounts, visiblePathname]);
}

/**
 * The views of every retained route and of the first visit share one keyed
 * list, so the entry the cache stores takes the first visit's place without a
 * remount.
 */
function renderRetainedViews({
  bypassCachedPathname,
  cachedRoutes,
  enteringRoute,
  visiblePathname,
}: {
  bypassCachedPathname: string | undefined;
  cachedRoutes: CachedRoutes;
  enteringRoute: EnteringRoute | null;
  visiblePathname: string;
}) {
  const views: ReactNode[] = Object.entries(cachedRoutes).map(
    ([pathname, route]) =>
      pathname === bypassCachedPathname ||
      isCachedRouteStale(route) ||
      !route.rootRouteId ||
      !route.routerSnapshot ? null : (
        <CachedRouteView
          effectMode={getRouteCacheEffectMode(route.staticData)}
          key={pathname}
          mode={visiblePathname === pathname ? "visible" : "hidden"}
          pathname={pathname}
          rootRouteId={route.rootRouteId}
          routerSnapshot={route.routerSnapshot}
        />
      )
  );

  if (enteringRoute) {
    views.push(
      <CachedRouteView
        effectMode={enteringRoute.effectMode}
        key={enteringRoute.pathname}
        mode="visible"
        pathname={enteringRoute.pathname}
        rootRouteId={enteringRoute.rootRouteId}
        routerSnapshot={enteringRoute.routerSnapshot}
      />
    );
  }

  return views;
}

export function RouteCacheManager() {
  const cache = useRouterCacheContext();
  const { cachedRoutes, retainsRoutes, setCachedRoutes, touchCachedRoutes } =
    cache;
  const visit = useRouterVisit();
  const { currentMatchPathname, routerPathname } = visit;
  const destinationRoute = cachedRoutes[routerPathname];
  const bypassCachedPathname = visit.hasErroredMatch
    ? routerPathname
    : undefined;

  // The location changes as soon as a navigation starts, but the router keeps
  // rendering the route being left until the destination resolves. A retained
  // route being left stays visible until then, so nothing mounts in its place:
  // a live outlet would mount a second copy of it.
  const visiblePathname =
    !visit.isCurrentMatchResolved &&
    currentMatchPathname !== undefined &&
    !isReadyCachedRoute(destinationRoute) &&
    isReadyCachedRoute(cachedRoutes[currentMatchPathname])
      ? currentMatchPathname
      : routerPathname;

  // Nothing is a first visit when the cache retains no route.
  const enteringRoute = useEnteringRoute(
    visit,
    retainsRoutes &&
      !visit.hasErroredMatch &&
      visit.isCurrentMatchReady &&
      destinationRoute === undefined
  );

  useCachedRouteSync({
    destinationRoute,
    enteringSnapshot: enteringRoute?.routerSnapshot,
    setCachedRoutes,
    visit,
  });
  useErroredRouteEviction(cache, visiblePathname);
  useCachedNavigationEvents(routerPathname, destinationRoute);
  useActivityAnnouncements(cachedRoutes, visiblePathname);
  useCachedHrefRestore(cachedRoutes, touchCachedRoutes);
  useEffect(
    () => publishDebugApi(cachedRoutes, routerPathname),
    [cachedRoutes, routerPathname]
  );

  // The live outlet is keyed by the route the router renders in it, so a
  // route being left keeps its outlet until the destination resolves.
  const rendersLiveOutlet =
    enteringRoute === null &&
    (visiblePathname === bypassCachedPathname ||
      !isReadyCachedRoute(cachedRoutes[visiblePathname]));

  return (
    <>
      {renderRetainedViews({
        bypassCachedPathname,
        cachedRoutes,
        enteringRoute,
        visiblePathname,
      })}
      {rendersLiveOutlet ? (
        <Outlet key={`live-${currentMatchPathname ?? routerPathname}`} />
      ) : null}
    </>
  );
}

export function RouterCacheOutlet({
  children,
}: Readonly<{ children?: ReactNode }>) {
  return (
    <>
      <RouteCacheManager />
      {children}
    </>
  );
}
