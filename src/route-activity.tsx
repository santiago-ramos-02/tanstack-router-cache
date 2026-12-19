import { useLocation } from "@tanstack/react-router";
import type { DependencyList, EffectCallback, ReactNode } from "react";
import {
  createContext,
  use,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { useEventListener } from "./events";
import { normalizeCachedRoutePathname } from "./route-cache-static-data";
import type { ActivityMode } from "./types";

type RouteCacheActivity = {
  mode: ActivityMode;
  pathname: string;
};

/**
 * Follows the navigation: hooks in a retained route learn it is hidden as soon
 * as the user leaves it, before the route's own subtree is retired.
 */
const RouteCacheActivityContext = createContext<RouteCacheActivity | null>(
  null
);

export function RouteCacheActivityProvider({
  children,
  mode,
  pathname,
}: Readonly<RouteCacheActivity & { children: ReactNode }>) {
  const value = useMemo(() => ({ mode, pathname }), [mode, pathname]);

  return (
    <RouteCacheActivityContext value={value}>
      {children}
    </RouteCacheActivityContext>
  );
}

function useRoutePathname(pathname?: string) {
  const locationPathname = useLocation({
    select: (location) => location.pathname,
  });

  return normalizeCachedRoutePathname(pathname ?? locationPathname);
}

/**
 * The mode of the retained view the hook renders in, when that view is the
 * route's. Outside one, the hooks follow the manager's `activeChange` events.
 */
function useViewMode(routePathname: string) {
  const activity = use(RouteCacheActivityContext);

  return activity &&
    normalizeCachedRoutePathname(activity.pathname) === routePathname
    ? activity.mode
    : undefined;
}

export function useRouteCacheActive(pathname?: string) {
  const routePathname = useRoutePathname(pathname);
  const viewMode = useViewMode(routePathname);
  const [isActive, setIsActive] = useState(true);

  useEventListener({
    activeChange: (event) => {
      if (event.pathname === routePathname) {
        setIsActive(event.mode === "visible");
      }
    },
  });

  return viewMode ? viewMode === "visible" : isActive;
}

type ActivityCallback = {
  callback: (active: boolean) => void;
  lastActive?: boolean;
};

function reportActive(state: ActivityCallback, isActive: boolean) {
  if (state.lastActive !== isActive) {
    state.lastActive = isActive;
    state.callback(isActive);
  }
}

export function useRouteCacheActivity(fn: (active: boolean) => void) {
  // A ref rather than an Effect Event: the `activeChange` handler runs from
  // the event bus, outside any effect, where Effect Events are not allowed.
  const stateRef = useRef<ActivityCallback>({ callback: fn });
  const routePathname = useRoutePathname();
  const viewMode = useViewMode(routePathname);

  useLayoutEffect(() => {
    stateRef.current.callback = fn;
  }, [fn]);

  useLayoutEffect(() => {
    if (viewMode) {
      reportActive(stateRef.current, viewMode === "visible");
    }
  }, [viewMode]);

  useEventListener({
    activeChange: (event) => {
      if (normalizeCachedRoutePathname(event.pathname) === routePathname) {
        reportActive(stateRef.current, event.mode === "visible");
      }
    },
  });
}

const sameDependencies = (a: DependencyList, b: DependencyList) =>
  a.length === b.length &&
  a.every((value, index) => Object.is(value, b[index]));

/**
 * A number that changes whenever `deps` changes, compared as React compares
 * an effect's dependencies. The caller's list is unknown until it runs, so an
 * effect depends on this number instead of spreading the list, which no
 * static check of the effect's dependencies can read.
 */
function useDependencyVersion(deps: DependencyList) {
  const [seen, setSeen] = useState({ deps, version: 0 });
  if (sameDependencies(seen.deps, deps)) {
    return seen.version;
  }
  const version = seen.version + 1;
  setSeen({ deps, version });
  return version;
}

export function useRouteCacheEffect(
  activeCallback: EffectCallback,
  deps: DependencyList = []
) {
  const isActive = useRouteCacheActive();
  const runCallback = useEffectEvent(activeCallback);
  const version = useDependencyVersion(deps);
  // The run that should be mounted: none while hidden, and a new one for each
  // change of the caller's dependencies while visible.
  const mountedRun = isActive ? version : undefined;

  // Activity semantics: the effect is mounted only while the route is
  // visible. Hiding runs the cleanup, showing re-runs the latest callback,
  // and dependency changes that happen while hidden apply once on show.
  useEffect(() => {
    if (mountedRun === undefined) {
      return;
    }

    return runCallback();
  }, [mountedRun]);
}
