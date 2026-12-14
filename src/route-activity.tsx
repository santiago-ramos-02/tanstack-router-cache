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

export function useRouteCacheEffect(
  activeCallback: EffectCallback,
  deps: DependencyList = []
) {
  const isActive = useRouteCacheActive();
  const runCallback = useEffectEvent(activeCallback);

  // Activity semantics: the effect is mounted only while the route is
  // visible. Hiding runs the cleanup, showing re-runs the latest callback,
  // and dependency changes that happen while hidden apply once on show.
  /* oxlint-disable react-hooks/exhaustive-deps, react/exhaustive-effect-dependencies -- The caller's dependency list is forwarded to useEffect, which cannot be statically analyzed. */
  useEffect(() => {
    if (!isActive) {
      return;
    }

    return runCallback();
  }, [isActive, ...deps]);
  /* oxlint-enable react-hooks/exhaustive-deps, react/exhaustive-effect-dependencies */
}
