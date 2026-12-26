import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  defineRouteCache,
  RouterCacheOutlet,
  RouterCacheProvider,
  useRouterCache,
} from "../../src";
import type { CachedRoutes } from "../../src";
import { navigateTo, renderRouter } from "../helpers";

const START = 1_000_000;
const MAX_AGE = 1000;

function ReopenButton({
  onReopen,
}: {
  onReopen: (routes: CachedRoutes) => void;
}) {
  const { cachedRoutes } = useRouterCache();

  return (
    <button
      onClick={() => {
        onReopen(cachedRoutes);
      }}
      type="button"
    >
      Reopen
    </button>
  );
}

/** Mounts another provider, which starts from the pages the last one had. */
function ReopeningShell() {
  const [provider, setProvider] = useState<{
    id: number;
    routes: CachedRoutes;
  }>({ id: 0, routes: {} });

  return (
    <RouterCacheProvider
      defaultCachedRoutes={provider.routes}
      key={provider.id}
    >
      <ReopenButton
        onReopen={(routes) => {
          setProvider(({ id }) => ({ id: id + 1, routes }));
        }}
      />
      <RouterCacheOutlet />
    </RouterCacheProvider>
  );
}

function ListPage() {
  const [count, setCount] = useState(0);

  return (
    <button
      data-testid="list-count"
      onClick={() => {
        setCount((value) => value + 1);
      }}
      type="button"
    >
      {count}
    </button>
  );
}

const rootRoute = createRootRoute({ component: ReopeningShell });
const routeTree = rootRoute.addChildren([
  createRoute({
    component: ListPage,
    getParentRoute: () => rootRoute,
    path: "/list",
    ...defineRouteCache({ maxAge: MAX_AGE }),
  }),
  createRoute({
    component: () => "Other page",
    getParentRoute: () => rootRoute,
    path: "/other",
  }),
]);

async function leaveTheList() {
  const router = createRouter({
    history: createMemoryHistory({ initialEntries: ["/list?page=3"] }),
    routeTree,
  });

  await renderRouter(router);
  fireEvent.click(screen.getByTestId("list-count"));
  await navigateTo(router, "/other");

  return router;
}

describe("cached route rules", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: START, toFake: ["Date"] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("opens an expired destination afresh, at the address it was asked for", async () => {
    const router = await leaveTheList();

    vi.setSystemTime(START + MAX_AGE * 2);
    await navigateTo(router, "/list");

    expect(router.state.location.href).toBe("/list");
    expect(screen.getByTestId("list-count")).toHaveTextContent("0");
  });

  it("returns to the address of a page that a new provider got as a default route", async () => {
    const router = await leaveTheList();

    fireEvent.click(screen.getByRole("button", { name: "Reopen" }));
    await navigateTo(router, "/list");

    await waitFor(() => {
      expect(router.state.location.href).toBe("/list?page=3");
    });
    expect(
      document.querySelector('[data-router-cache-pathname="/list"]')
    ).toContainElement(screen.getByTestId("list-count"));
  });
});
