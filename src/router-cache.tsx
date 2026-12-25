import type {
  RouterContextProvider,
  StaticDataRouteOption,
} from "@tanstack/react-router";
import type { ComponentProps, ReactNode } from "react";
import { createContext, use, useCallback, useMemo, useState } from "react";

import {
  isCachedRouteStale,
  isRouteCacheEnabled,
  normalizeCachedRoutePathname,
} from "./route-cache-static-data";

type RouterCacheProviderProps = {
  /**
   * Clears all cached routes when the key changes.
   *
   * Use this for user, tenant, workspace, locale, or environment boundaries.
   *
   * @defaultValue `"__default__"`
   */
  cacheScopeKey?: string | number | null;
  /** Outlet and surrounding UI that can access the route cache. */
  children: ReactNode;
  /**
   * Initial cached route entries.
   *
   * Most apps do not need this. Entries without enabled `staticData.routeCache`
   * or entries older than their `maxAge` are ignored.
   *
   * @defaultValue `{}`
   */
  defaultCachedRoutes?: CachedRoutes;
  /**
   * Maximum cached route entries across this provider.
   *
   * Set to `0` to disable caching.
   *
   * @defaultValue `Infinity`
   */
  maxEntries?: number;
  /**
   * Maximum cached entries for the same TanStack route id.
   *
   * Useful for dynamic routes where each pathname can create a separate cached
   * view.
   *
   * @defaultValue `Infinity`
   */
  maxEntriesPerRouteId?: number;
};

export type RouterSnapshot = ComponentProps<
  typeof RouterContextProvider
>["router"];

export type CachedRouteData = {
  /** First time this cache entry was stored, as `Date.now()`. */
  createdAt?: number;
  /** Full cached href, including search and hash when available. */
  href?: string;
  /** Last time this cached route became visible, as `Date.now()`. */
  lastVisibleAt?: number;
  /** Route id of the deepest match, used for per-route entry limits. */
  routeId?: string;
  /** Static data from the deepest cache-enabled route match. */
  staticData: StaticDataRouteOption;
  /** Route id of the outlet root match rendered by the cached outlet. */
  rootRouteId?: string;
  /** Router snapshot used to keep the cached route tree isolated while hidden. */
  routerSnapshot?: RouterSnapshot;
  /** Whether the cached route has a complete snapshot and can be restored. */
  ready?: boolean;
};

/** Cached route entries keyed by normalized pathname. */
export type CachedRoutes = Record<string, CachedRouteData>;

export type RouterCacheContextState = {
  cachedRoutes: CachedRoutes;
  erroredRouteCounts: Record<string, number>;
  /** False when `maxEntries` is 0: no visited route can be retained. */
  retainsRoutes: boolean;
  /**
   * Applies the desired entry for a pathname, or removes it when `undefined`.
   * Prunes stale entries and applies the entry limits in the same update.
   */
  setCachedRoutes: (
    pathname: string,
    data: CachedRouteData | undefined
  ) => void;
  deleteCachedRoutes: (pathname: string[]) => void;
  touchCachedRoutes: (pathname: string[]) => void;
  retainErroredRoute: (pathname: string) => void;
  releaseErroredRoute: (pathname: string) => void;
};

const DEFAULT_MAX_ENTRIES = Number.POSITIVE_INFINITY;
const EMPTY_CACHED_ROUTES: CachedRoutes = {};
const RouterCacheContext = createContext<RouterCacheContextState | null>(null);

type RouterCacheConfig = {
  maxEntries: number;
  maxEntriesPerRouteId: number;
};

function shallowEqualRouteStaticData(
  current: StaticDataRouteOption,
  next: StaticDataRouteOption
) {
  if (current === next) {
    return true;
  }

  const currentEntries = Object.entries(current);
  const nextValues = new Map(Object.entries(next));

  return (
    currentEntries.length === nextValues.size &&
    currentEntries.every(([key, value]) =>
      Object.is(value, nextValues.get(key))
    )
  );
}

/** A copy of `record` without `keys`, or `record` itself when none is in it. */
function omitKeys<T>(record: Record<string, T>, keys: Iterable<string>) {
  const omitted = new Set(
    [...keys].filter((key) => Object.hasOwn(record, key))
  );

  return omitted.size === 0
    ? record
    : Object.fromEntries(
        Object.entries(record).filter(([key]) => !omitted.has(key))
      );
}

function pruneStaleCachedRoutes(routes: CachedRoutes) {
  const now = Date.now();

  return omitKeys(
    routes,
    Object.keys(routes).filter((pathname) =>
      isCachedRouteStale(routes[pathname], now)
    )
  );
}

function isSameCachedRouteData(
  current: CachedRouteData | undefined,
  next: CachedRouteData
) {
  return (
    current !== undefined &&
    current.routeId === next.routeId &&
    current.href === next.href &&
    current.rootRouteId === next.rootRouteId &&
    current.ready === next.ready &&
    current.routerSnapshot === next.routerSnapshot &&
    shallowEqualRouteStaticData(current.staticData, next.staticData)
  );
}

/** A limit that is not a finite number is no limit. */
function normalizeLimit(limit: number) {
  return Number.isFinite(limit)
    ? Math.max(Math.trunc(limit), 0)
    : DEFAULT_MAX_ENTRIES;
}

/**
 * Evicts the least recently visible entries, first past the per-route-id limit
 * and then past the global one. The entry being stored is never evicted.
 */
function applyCachedRouteLimits(
  routes: CachedRoutes,
  { maxEntries, maxEntriesPerRouteId }: RouterCacheConfig,
  protectedPathname?: string
) {
  if (
    maxEntries === DEFAULT_MAX_ENTRIES &&
    maxEntriesPerRouteId === DEFAULT_MAX_ENTRIES
  ) {
    return routes;
  }

  const entries = Object.entries(routes);
  const evictable = entries
    .filter(([pathname]) => pathname !== protectedPathname)
    .toSorted(
      ([leftPathname, left], [rightPathname, right]) =>
        (left.lastVisibleAt ?? left.createdAt ?? 0) -
          (right.lastVisibleAt ?? right.createdAt ?? 0) ||
        leftPathname.localeCompare(rightPathname)
    );
  const evicted = new Set<string>();
  const countByRouteId = new Map<string, number>();

  for (const [, { routeId }] of entries) {
    if (routeId) {
      countByRouteId.set(routeId, (countByRouteId.get(routeId) ?? 0) + 1);
    }
  }

  for (const [pathname, { routeId }] of evictable) {
    const count = routeId ? (countByRouteId.get(routeId) ?? 0) : 0;

    if (routeId && count > maxEntriesPerRouteId) {
      evicted.add(pathname);
      countByRouteId.set(routeId, count - 1);
    }
  }

  for (const [pathname] of evictable) {
    if (entries.length - evicted.size <= maxEntries) {
      break;
    }

    evicted.add(pathname);
  }

  return omitKeys(routes, evicted);
}

function getNextCachedRoutesState(
  state: CachedRoutes,
  pathname: string,
  value: CachedRouteData | undefined,
  cacheConfig: RouterCacheConfig
) {
  if (cacheConfig.maxEntries === 0) {
    return EMPTY_CACHED_ROUTES;
  }

  const key = normalizeCachedRoutePathname(pathname);

  if (!(value && isRouteCacheEnabled(value.staticData))) {
    return omitKeys(state, [key]);
  }

  const current = state[key];
  const now = Date.now();
  const next = {
    ...value,
    createdAt: current?.createdAt ?? value.createdAt ?? now,
    lastVisibleAt: value.lastVisibleAt ?? now,
  };

  if (isSameCachedRouteData(current, next)) {
    return state;
  }

  return applyCachedRouteLimits({ ...state, [key]: next }, cacheConfig, key);
}

/**
 * Every mutation prunes stale entries in the same state change instead of in a
 * follow-up effect after commit.
 */
function pruned(update: (routes: CachedRoutes) => CachedRoutes) {
  return (routes: CachedRoutes) => update(pruneStaleCachedRoutes(routes));
}

export function RouterCacheProvider({
  cacheScopeKey,
  children,
  defaultCachedRoutes = EMPTY_CACHED_ROUTES,
  maxEntries = DEFAULT_MAX_ENTRIES,
  maxEntriesPerRouteId = DEFAULT_MAX_ENTRIES,
}: Readonly<RouterCacheProviderProps>) {
  // A new key mounts a new scope, which starts from the default routes.
  return (
    <RouterCacheProviderScope
      defaultCachedRoutes={defaultCachedRoutes}
      key={cacheScopeKey ?? "__default__"}
      maxEntries={maxEntries}
      maxEntriesPerRouteId={maxEntriesPerRouteId}
    >
      {children}
    </RouterCacheProviderScope>
  );
}

function RouterCacheProviderScope({
  children,
  defaultCachedRoutes,
  maxEntries,
  maxEntriesPerRouteId,
}: Readonly<{
  children: ReactNode;
  defaultCachedRoutes: CachedRoutes;
  maxEntries: number;
  maxEntriesPerRouteId: number;
}>) {
  const cacheConfig = useMemo<RouterCacheConfig>(
    () => ({
      maxEntries: normalizeLimit(maxEntries),
      maxEntriesPerRouteId: normalizeLimit(maxEntriesPerRouteId),
    }),
    [maxEntries, maxEntriesPerRouteId]
  );
  const [cachedRoutes, setCachedRoutes] = useState<CachedRoutes>(() => {
    const now = Date.now();
    const usableRoutes = Object.entries(defaultCachedRoutes).flatMap(
      ([pathname, route]) =>
        isRouteCacheEnabled(route.staticData) && !isCachedRouteStale(route, now)
          ? [[normalizeCachedRoutePathname(pathname), route] as const]
          : []
    );

    return applyCachedRouteLimits(
      Object.fromEntries(usableRoutes),
      cacheConfig
    );
  });
  const [erroredRouteCounts, setErroredRouteCounts] = useState<
    Record<string, number>
  >({});

  const updateCachedRoutes = useCallback(
    (pathname: string, value: CachedRouteData | undefined) => {
      setCachedRoutes(
        pruned((state) =>
          getNextCachedRoutesState(state, pathname, value, cacheConfig)
        )
      );
    },
    [cacheConfig]
  );

  const deleteCachedRoutes = useCallback((pathnames: string[]) => {
    setCachedRoutes(
      pruned((state) =>
        omitKeys(state, pathnames.map(normalizeCachedRoutePathname))
      )
    );
  }, []);

  const touchCachedRoutes = useCallback((pathnames: string[]) => {
    setCachedRoutes(
      pruned((state) => {
        const touchedAt = Date.now();
        const touched = pathnames.flatMap((pathname) => {
          const key = normalizeCachedRoutePathname(pathname);
          const route = state[key];

          return route && route.lastVisibleAt !== touchedAt
            ? [[key, { ...route, lastVisibleAt: touchedAt }] as const]
            : [];
        });

        return touched.length === 0
          ? state
          : { ...state, ...Object.fromEntries(touched) };
      })
    );
  }, []);

  const retainErroredRoute = useCallback((pathname: string) => {
    const key = normalizeCachedRoutePathname(pathname);

    setErroredRouteCounts((state) => ({
      ...state,
      [key]: (state[key] ?? 0) + 1,
    }));
    setCachedRoutes(pruned((state) => omitKeys(state, [key])));
  }, []);

  const releaseErroredRoute = useCallback((pathname: string) => {
    const key = normalizeCachedRoutePathname(pathname);

    setErroredRouteCounts((state) => {
      const count = state[key] ?? 0;

      return count <= 1
        ? omitKeys(state, [key])
        : { ...state, [key]: count - 1 };
    });
  }, []);

  const contextValue = useMemo(
    () => ({
      cachedRoutes,
      erroredRouteCounts,
      retainsRoutes: cacheConfig.maxEntries > 0,
      setCachedRoutes: updateCachedRoutes,
      deleteCachedRoutes,
      touchCachedRoutes,
      retainErroredRoute,
      releaseErroredRoute,
    }),
    [
      cacheConfig,
      cachedRoutes,
      deleteCachedRoutes,
      erroredRouteCounts,
      releaseErroredRoute,
      retainErroredRoute,
      touchCachedRoutes,
      updateCachedRoutes,
    ]
  );

  return (
    <RouterCacheContext value={contextValue}>{children}</RouterCacheContext>
  );
}

export function useRouterCacheContext() {
  const context = use(RouterCacheContext);
  if (!context) {
    throw new Error("RouterCacheContext is not available");
  }
  return context;
}

export function useOptionalRouterCacheContext() {
  return use(RouterCacheContext);
}
