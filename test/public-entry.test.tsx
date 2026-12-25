import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useCallback, useState } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, test } from "vitest";

import {
  RouterCacheOutlet,
  RouterCacheProvider,
  useRouteCacheActive,
  useRouteCacheActivity,
  useRouteCacheEffect,
  useRouteCacheErrorBoundary,
  useRouterCache,
} from "../src";
import type { CachedRoutes } from "../src";

const defaultCachedRoutes: CachedRoutes = {
  "/consulta/": {
    href: "/consulta/?page=2",
    routeId: "consulta",
    staticData: { routeCache: true },
  },
  "/validacion/aprobar-zona": {
    href: "/validacion/aprobar-zona",
    routeId: "validacion",
    staticData: { routeCache: true },
  },
  "/validacion/solicitudes": {
    href: "/validacion/solicitudes?estado=pendiente",
    routeId: "validacion",
    staticData: { routeCache: true },
  },
  "/uncached": {
    href: "/uncached",
    routeId: "uncached",
    staticData: { routeCache: false },
  },
};

function CacheControls() {
  const { cachedRoutes, destroy, destroyAll, invalidateWhere, isCached } =
    useRouterCache();
  const [invalidated, setInvalidated] = useState<string[]>([]);

  return (
    <>
      <output data-testid="cached-routes">
        {Object.keys(cachedRoutes).toSorted().join(",")}
      </output>
      <output data-testid="consulta-cached">
        {String(isCached("/consulta/"))}
      </output>
      <output data-testid="uncached-route">
        {String(isCached("/uncached"))}
      </output>
      <output data-testid="invalidated-routes">
        {invalidated.toSorted().join(",")}
      </output>
      <button
        onClick={() => {
          setInvalidated(
            invalidateWhere(
              (_pathname, route) =>
                route.routeId?.startsWith("validacion") === true
            )
          );
        }}
        type="button"
      >
        Invalidate validation
      </button>
      <button
        onClick={() => {
          destroy("/consulta/");
        }}
        type="button"
      >
        Destroy consulta
      </button>
      <button onClick={destroyAll} type="button">
        Destroy all
      </button>
    </>
  );
}

function renderCacheControls() {
  return render(
    <RouterCacheProvider defaultCachedRoutes={defaultCachedRoutes}>
      <CacheControls />
    </RouterCacheProvider>
  );
}

let lifecycleEvents: string[] = [];

function LifecycleRootShell() {
  return (
    <RouterCacheProvider>
      <RouterCacheOutlet />
    </RouterCacheProvider>
  );
}

function CachedLifecyclePage() {
  const isActive = useRouteCacheActive();
  const isExplicitPathActive = useRouteCacheActive("/validacion/");
  const trackActivity = useCallback(() => {
    lifecycleEvents.push("start");
    return () => {
      lifecycleEvents.push("stop");
    };
  }, []);
  const recordActivity = useCallback((active: boolean) => {
    lifecycleEvents.push(`active:${active}`);
  }, []);

  useRouteCacheActivity(recordActivity);
  useRouteCacheEffect(trackActivity, [trackActivity]);

  return (
    <div>
      Cached validation workspace
      <output data-testid="route-cache-active">{String(isActive)}</output>
      <output data-testid="explicit-route-cache-active">
        {String(isExplicitPathActive)}
      </output>
    </div>
  );
}

function ConsultaLifecyclePage() {
  return <div>Consulta workspace</div>;
}

const lifecycleRootRoute = createRootRoute({ component: LifecycleRootShell });
const lifecycleCachedRoute = createRoute({
  getParentRoute: () => lifecycleRootRoute,
  path: "/validacion",
  staticData: { routeCache: true },
  component: CachedLifecyclePage,
});
const lifecycleOtherRoute = createRoute({
  getParentRoute: () => lifecycleRootRoute,
  path: "/consulta",
  component: ConsultaLifecyclePage,
});

function createLifecycleRouter(events: string[]) {
  lifecycleEvents = events;

  return createRouter({
    history: createMemoryHistory({ initialEntries: ["/validacion"] }),
    routeTree: lifecycleRootRoute.addChildren([
      lifecycleCachedRoute,
      lifecycleOtherRoute,
    ]),
  });
}

function getActiveResourceCount(events: string[]) {
  return events.reduce((count, event) => {
    if (event === "start") {
      return count + 1;
    }

    return event === "stop" ? count - 1 : count;
  }, 0);
}

const ERROR_BOUNDARY_DEFAULT_ROUTES: CachedRoutes = {
  "/broken": {
    createdAt: Date.now(),
    href: "/broken",
    routeId: "broken",
    staticData: { routeCache: true },
  },
};

function ErrorBoundaryRootShell() {
  return (
    <RouterCacheProvider defaultCachedRoutes={ERROR_BOUNDARY_DEFAULT_ROUTES}>
      <Outlet />
    </RouterCacheProvider>
  );
}

function CachedRouteErrorFallback() {
  useRouteCacheErrorBoundary("/broken/");
  const { isCached } = useRouterCache();

  return (
    <output data-testid="broken-route-cached">
      {String(isCached("/broken"))}
    </output>
  );
}

const errorBoundaryRootRoute = createRootRoute({
  component: ErrorBoundaryRootShell,
});
const errorBoundaryRoute = createRoute({
  getParentRoute: () => errorBoundaryRootRoute,
  path: "/broken",
  component: CachedRouteErrorFallback,
});

function createErrorBoundaryRouter() {
  return createRouter({
    history: createMemoryHistory({ initialEntries: ["/broken"] }),
    routeTree: errorBoundaryRootRoute.addChildren([errorBoundaryRoute]),
  });
}

describe("tanstack-router-cache public controls", () => {
  test("marks the public entry as client-only for TanStack Start RSC consumers", () => {
    const source = readFileSync(
      resolve(import.meta.dirname, "../src/index.ts"),
      "utf-8"
    );

    expect(source.startsWith('"use client";')).toBe(true);
  });

  test("normalizes cache keys and ignores routes that did not opt into caching", () => {
    renderCacheControls();

    expect(screen.getByTestId("cached-routes")).toHaveTextContent(
      "/consulta,/validacion/aprobar-zona,/validacion/solicitudes"
    );
    expect(screen.getByTestId("consulta-cached")).toHaveTextContent("true");
    expect(screen.getByTestId("uncached-route")).toHaveTextContent("false");
  });

  test("drops cached entries that have exceeded their route maxAge", () => {
    const now = Date.now();

    render(
      <RouterCacheProvider
        defaultCachedRoutes={{
          "/expired": {
            createdAt: now - 1001,
            href: "/expired",
            routeId: "expired",
            staticData: { routeCache: { maxAge: 1000 } },
          },
          "/fresh": {
            createdAt: now - 100,
            href: "/fresh",
            routeId: "fresh",
            staticData: { routeCache: { maxAge: 1000 } },
          },
        }}
      >
        <CacheControls />
      </RouterCacheProvider>
    );

    expect(screen.getByTestId("cached-routes")).toHaveTextContent("/fresh");
  });

  test("invalidates a feature's cached views without discarding unrelated work", () => {
    renderCacheControls();

    fireEvent.click(
      screen.getByRole("button", { name: "Invalidate validation" })
    );

    expect(screen.getByTestId("invalidated-routes")).toHaveTextContent(
      "/validacion/aprobar-zona,/validacion/solicitudes"
    );
    expect(screen.getByTestId("cached-routes")).toHaveTextContent("/consulta");
    expect(screen.getByTestId("consulta-cached")).toHaveTextContent("true");
  });

  test("destroys normalized route keys and can clear the complete cache", () => {
    renderCacheControls();

    fireEvent.click(screen.getByRole("button", { name: "Destroy consulta" }));

    expect(screen.getByTestId("consulta-cached")).toHaveTextContent("false");
    expect(screen.getByTestId("cached-routes")).toHaveTextContent(
      "/validacion/aprobar-zona,/validacion/solicitudes"
    );

    fireEvent.click(screen.getByRole("button", { name: "Destroy all" }));

    expect(screen.getByTestId("cached-routes")).toBeEmptyDOMElement();
  });

  test("releases active work while a cached route is hidden and restarts it on return", async () => {
    const events: string[] = [];
    const router = createLifecycleRouter(events);

    await act(async () => {
      render(<RouterProvider router={router} />);
      await router.load();
    });

    await waitFor(() => {
      expect(events.at(-1)).toBe("start");
    });
    expect(getActiveResourceCount(events)).toBe(1);
    await waitFor(() => {
      expect(screen.getByTestId("route-cache-active")).toHaveTextContent(
        "true"
      );
    });
    expect(screen.getByTestId("explicit-route-cache-active")).toHaveTextContent(
      "true"
    );
    expect(events).toContain("active:true");

    await act(async () => {
      await router.navigate({ to: "/consulta" });
    });

    await waitFor(() => {
      expect(events.at(-1)).toBe("stop");
    });
    expect(getActiveResourceCount(events)).toBe(0);
    await waitFor(() => {
      expect(screen.getByTestId("route-cache-active")).toHaveTextContent(
        "false"
      );
    });
    expect(screen.getByTestId("explicit-route-cache-active")).toHaveTextContent(
      "false"
    );
    expect(events).toContain("active:false");
    expect(screen.getByText("Consulta workspace")).toBeInTheDocument();

    await act(async () => {
      await router.navigate({ to: "/validacion" });
    });

    await waitFor(() => {
      expect(events.at(-1)).toBe("start");
    });
    expect(getActiveResourceCount(events)).toBe(1);
    await waitFor(() => {
      expect(screen.getByTestId("route-cache-active")).toHaveTextContent(
        "true"
      );
    });
    expect(screen.getByTestId("explicit-route-cache-active")).toHaveTextContent(
      "true"
    );
    expect(events.at(-2)).toBe("active:true");
    expect(screen.getByText("Cached validation workspace")).toBeInTheDocument();
  });

  test("evicts a cached route while its error boundary fallback is mounted", async () => {
    const router = createErrorBoundaryRouter();

    await act(async () => {
      render(<RouterProvider router={router} />);
      await router.load();
    });

    await waitFor(() => {
      expect(screen.getByTestId("broken-route-cached")).toHaveTextContent(
        "false"
      );
    });
  });

  test("server-renders the cache shell without touching browser-only APIs during render", async () => {
    const router = createLifecycleRouter([]);

    await act(async () => {
      await router.load();
    });

    const html = renderToString(<RouterProvider router={router} />);

    expect(html).toContain("Cached validation workspace");
  });
});
