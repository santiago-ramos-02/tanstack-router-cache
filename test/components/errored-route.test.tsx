import {
  CatchBoundary,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  RouterCacheOutlet,
  RouterCacheProvider,
  useRouteCacheErrorBoundary,
} from "../../src";
import { navigateTo, renderRouter } from "../helpers";

function PanelFallback() {
  useRouteCacheErrorBoundary();

  return <p role="alert">The panel failed</p>;
}

function Panel() {
  const [failed, setFailed] = useState(false);

  if (failed) {
    throw new Error("The panel failed");
  }

  return (
    <button
      onClick={() => {
        setFailed(true);
      }}
      type="button"
    >
      Fail
    </button>
  );
}

/** A page with a draft of its own beside the panel that fails. */
function BoardPage() {
  const [draft, setDraft] = useState("");

  return (
    <>
      <input
        aria-label="Draft"
        onChange={(event) => {
          setDraft(event.target.value);
        }}
        value={draft}
      />
      <CatchBoundary errorComponent={PanelFallback} getResetKey={() => "panel"}>
        <Panel />
      </CatchBoundary>
    </>
  );
}

async function failThePanel() {
  const rootRoute = createRootRoute({
    component: () => (
      <RouterCacheProvider>
        <RouterCacheOutlet />
      </RouterCacheProvider>
    ),
  });
  const router = createRouter({
    history: createMemoryHistory({ initialEntries: ["/board"] }),
    routeTree: rootRoute.addChildren([
      createRoute({
        component: BoardPage,
        getParentRoute: () => rootRoute,
        path: "/board",
        staticData: { routeCache: true },
      }),
      createRoute({
        component: () => "Other page",
        getParentRoute: () => rootRoute,
        path: "/other",
        staticData: { routeCache: true },
      }),
    ]),
  });

  await renderRouter(router);
  fireEvent.change(screen.getByLabelText("Draft"), {
    target: { value: "kept" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Fail" }));

  return router;
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

it("keeps a page mounted while its error fallback shows", async () => {
  await failThePanel();

  // A page mounted again would show the panel, with an empty draft.
  expect(screen.getByRole("alert")).toHaveTextContent("The panel failed");
  expect(screen.queryByRole("button", { name: "Fail" })).toBeNull();
  expect(screen.getByLabelText("Draft")).toHaveValue("kept");
});

it("opens a page afresh when the user comes back after its error fallback", async () => {
  const router = await failThePanel();

  await navigateTo(router, "/other");
  expect(screen.queryByRole("alert")).toBeNull();
  await navigateTo(router, "/board");

  expect(screen.getByRole("button", { name: "Fail" })).toBeInTheDocument();
  expect(screen.getByLabelText("Draft")).toHaveValue("");
});
