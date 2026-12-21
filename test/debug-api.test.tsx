import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { RouterCacheOutlet, RouterCacheProvider, useRouterCache } from "../src";

type CacheControls = Partial<
  Pick<ReturnType<typeof useRouterCache>, "destroy">
>;

const cache: CacheControls = {};

function CacheHandle() {
  cache.destroy = useRouterCache().destroy;
  return null;
}

const root = createRootRoute({
  component: () => (
    <RouterCacheProvider>
      <CacheHandle />
      <RouterCacheOutlet />
    </RouterCacheProvider>
  ),
});

const pageNames = ["a", "b", "c", "d"] as const;
type PageName = (typeof pageNames)[number];

const routeTree = root.addChildren(
  pageNames.map((name) =>
    createRoute({
      component: () => <div data-testid={`${name}-page`}>{name}</div>,
      getParentRoute: () => root,
      path: `/${name}`,
      staticData: { routeCache: true },
    })
  )
);

async function renderRouter() {
  const router = createRouter({
    history: createMemoryHistory({ initialEntries: ["/a"] }),
    routeTree,
  });

  await act(async () => {
    render(<RouterProvider router={router} />);
    await router.load();
  });
  await waitFor(() => {
    expect(screen.getByTestId("a-page")).toBeInTheDocument();
  });

  return router;
}

function debugApi() {
  const api = window.__TANSTACK_ROUTER_CACHE_DEBUG__;
  if (!api) {
    throw new Error("The debug API is not published.");
  }
  return api;
}

async function visit(
  router: Awaited<ReturnType<typeof renderRouter>>,
  name: PageName
) {
  await act(async () => {
    await router.navigate({ to: `/${name}` });
  });
  await waitFor(() => {
    expect(debugApi().getSnapshot().visiblePathname).toBe(`/${name}`);
  });
}

afterEach(() => {
  window.__TANSTACK_ROUTER_CACHE_DEBUG__?.setWarningThreshold(null);
  vi.restoreAllMocks();
});

describe("debug API warning threshold", () => {
  it("warns once when the cached route count goes over the threshold", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const router = await renderRouter();

    debugApi().setWarningThreshold(2);
    await visit(router, "b");
    expect(warn).not.toHaveBeenCalled();

    await visit(router, "c");
    await visit(router, "d");

    expect(debugApi().getSnapshot().totalCachedRouteCount).toBe(4);
    expect(debugApi().warningThreshold).toBe(2);
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]?.[0]).toContain("3 cached routes");
  });

  it("warns once when the threshold is set below the cached route count", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const router = await renderRouter();
    await visit(router, "b");

    debugApi().setWarningThreshold(1);
    await visit(router, "c");

    expect(warn).toHaveBeenCalledOnce();
  });

  it("warns again when the count goes back over after dropping to the threshold", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const router = await renderRouter();

    debugApi().setWarningThreshold(1);
    await visit(router, "b");
    act(() => {
      cache.destroy?.("/a");
    });
    await waitFor(() => {
      expect(debugApi().getSnapshot().totalCachedRouteCount).toBe(1);
    });
    await visit(router, "c");

    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("stops warning once the threshold is cleared", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const router = await renderRouter();

    debugApi().setWarningThreshold(1);
    debugApi().setWarningThreshold(null);
    await visit(router, "b");

    expect(debugApi().warningThreshold).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });
});
