import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { act, render } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  RouterCacheProvider,
  useRouterCacheContext,
} from "../../src/router-cache";
import type {
  CachedRouteData,
  RouterCacheContextState,
} from "../../src/router-cache";
import { createRouterSnapshot } from "../../src/router-snapshot";

const START = 1_000_000;
const MAX_AGE = 1000;

type ProbeShape = {
  context: RouterCacheContextState | null;
  renders: number;
};
const probe: ProbeShape = { context: null, renders: 0 };

function ContextProbe() {
  probe.context = useRouterCacheContext();
  probe.renders += 1;

  return null;
}

const router = createRouter({
  history: createMemoryHistory({ initialEntries: ["/"] }),
  routeTree: createRootRoute(),
});
const routerSnapshot = createRouterSnapshot({
  matches: [],
  router,
  routerLocation: router.state.location,
});
const CACHED = { routeCache: true };

function cachedRoute(
  pathname: string,
  { routeId = pathname, staticData = CACHED }: Partial<CachedRouteData> = {}
) {
  return {
    href: pathname,
    ready: true,
    rootRouteId: routeId,
    routeId,
    routerSnapshot,
    staticData,
  };
}

function mountProvider(
  props: Partial<ComponentProps<typeof RouterCacheProvider>> = {}
) {
  probe.context = null;

  render(
    <RouterCacheProvider {...props}>
      <ContextProbe />
    </RouterCacheProvider>
  );
}

function readContext() {
  if (!probe.context) {
    throw new Error("The context probe did not render.");
  }

  return probe.context;
}

function store(...routes: ReturnType<typeof cachedRoute>[]) {
  act(() => {
    for (const route of routes) {
      readContext().setCachedRoutes(route.href, route);
    }
  });
}

function cachedPathnames() {
  return Object.keys(readContext().cachedRoutes).toSorted();
}

beforeEach(() => {
  vi.useFakeTimers({ now: START, toFake: ["Date"] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("RouterCacheProvider", () => {
  it("evicts the least recently visible routes, past the per-route limit first and then past the total", () => {
    mountProvider({ maxEntries: 3, maxEntriesPerRouteId: 2 });
    store(cachedRoute("/predio/1", { routeId: "predio" }));
    vi.setSystemTime(START + 1);
    store(cachedRoute("/predio/2", { routeId: "predio" }));
    vi.setSystemTime(START + 2);
    store(cachedRoute("/consulta"));
    vi.setSystemTime(START + 3);
    act(() => {
      readContext().touchCachedRoutes(["/predio/1"]);
    });

    vi.setSystemTime(START + 4);
    store(cachedRoute("/predio/3", { routeId: "predio" }));
    expect(cachedPathnames()).toEqual(["/consulta", "/predio/1", "/predio/3"]);

    vi.setSystemTime(START + 5);
    store(cachedRoute("/validacion"));
    expect(cachedPathnames()).toEqual([
      "/predio/1",
      "/predio/3",
      "/validacion",
    ]);
  });

  it("marks a route as errored until its fallback releases it", () => {
    mountProvider();

    act(() => {
      readContext().retainErroredRoute("/consulta");
    });
    expect(readContext().erroredRouteCounts).toEqual({ "/consulta": 1 });

    act(() => {
      readContext().releaseErroredRoute("/consulta");
    });
    expect(readContext().erroredRouteCounts).toEqual({});
  });

  it("starts with the default routes that opted in, have not expired and fit the limits", () => {
    mountProvider({
      defaultCachedRoutes: {
        "/expired": {
          ...cachedRoute("/expired", {
            staticData: { routeCache: { maxAge: MAX_AGE } },
          }),
          createdAt: START - MAX_AGE - 1,
        },
        "/newer/": { ...cachedRoute("/newer/"), lastVisibleAt: START - 1 },
        "/newest": { ...cachedRoute("/newest"), lastVisibleAt: START },
        "/oldest": { ...cachedRoute("/oldest"), lastVisibleAt: START - 2 },
        "/uncached": cachedRoute("/uncached", {
          staticData: { routeCache: false },
        }),
      },
      maxEntries: 2,
    });

    expect(cachedPathnames()).toEqual(["/newer", "/newest"]);
  });
});

describe("RouterCacheProvider stale pruning", () => {
  const fresh = cachedRoute("/fresh");
  const stale = cachedRoute("/stale", {
    staticData: { routeCache: { maxAge: MAX_AGE } },
  });

  /** Two stored routes, one of which has expired since. */
  function mountExpired(
    props: Partial<ComponentProps<typeof RouterCacheProvider>> = {}
  ) {
    mountProvider(props);
    store(fresh, stale);
    vi.setSystemTime(START + MAX_AGE * 2);
  }

  it("keeps an expired entry until the next change", () => {
    mountExpired();

    expect(cachedPathnames()).toEqual(["/fresh", "/stale"]);
  });

  it.each<{
    left: string[];
    on: string;
    write: (context: RouterCacheContextState) => void;
  }>([
    {
      left: ["/fresh"],
      on: "storing a route again unchanged",
      write: (context) => {
        context.setCachedRoutes("/fresh", fresh);
      },
    },
    {
      left: [],
      on: "storing no entry for a route",
      write: (context) => {
        context.setCachedRoutes("/fresh", undefined);
      },
    },
    {
      left: [],
      on: "storing a route that no longer opts in",
      write: (context) => {
        context.setCachedRoutes("/fresh", {
          ...fresh,
          staticData: { routeCache: false },
        });
      },
    },
    {
      left: [],
      on: "deleting a route",
      write: (context) => {
        context.deleteCachedRoutes(["/fresh"]);
      },
    },
    {
      left: ["/fresh"],
      on: "deleting a route that is not cached",
      write: (context) => {
        context.deleteCachedRoutes(["/missing"]);
      },
    },
    {
      left: ["/fresh"],
      on: "touching a route",
      write: (context) => {
        context.touchCachedRoutes(["/fresh"]);
      },
    },
    {
      left: ["/fresh"],
      on: "touching the expired route, which does not revive it",
      write: (context) => {
        context.touchCachedRoutes(["/stale"]);
      },
    },
  ])("drops the expired entry when $on", ({ left, write }) => {
    mountExpired();

    act(() => {
      write(readContext());
    });

    expect(cachedPathnames()).toEqual(left);
  });

  it("only a touch, not storing it unchanged, makes a route recently visible", () => {
    mountExpired();
    store(fresh);
    expect(readContext().cachedRoutes["/fresh"]?.lastVisibleAt).toBe(START);

    act(() => {
      readContext().touchCachedRoutes(["/fresh"]);
    });
    expect(readContext().cachedRoutes["/fresh"]?.lastVisibleAt).toBe(
      START + MAX_AGE * 2
    );
  });

  it("prunes, upserts and applies limits in a single state change", () => {
    mountExpired({ maxEntries: 2 });
    const rendersBefore = probe.renders;

    store(cachedRoute("/other"));

    // /stale is pruned first, so the limit of two evicts nothing else.
    expect(cachedPathnames()).toEqual(["/fresh", "/other"]);
    expect(probe.renders - rendersBefore).toBe(1);
  });
});
