import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { useRouteCacheNavigation } from "../../src/cache-hooks";
import { emit } from "../../src/events";

describe("useRouteCacheNavigation", () => {
  it("tracks cached navigation lifecycle events", () => {
    const { result } = renderHook(() => useRouteCacheNavigation());

    act(() => {
      emit("cachedNavigationStart", {
        pathname: "/consulta",
        startedAt: 100,
      });
    });

    expect(result.current.activeNavigation).toEqual({
      pathname: "/consulta",
      startedAt: 100,
    });
    expect(result.current.lastCompletedNavigation).toBeNull();

    act(() => {
      emit("cachedNavigationComplete", {
        pathname: "/consulta",
        startedAt: 100,
        duration: 220,
        paintedAt: 320,
        visibleAt: 300,
      });
    });

    expect(result.current.activeNavigation).toBeNull();
    expect(result.current.lastCompletedNavigation).toEqual({
      pathname: "/consulta",
      startedAt: 100,
      duration: 220,
      paintedAt: 320,
      visibleAt: 300,
    });
  });

  it("clears the active cached navigation on cancel", () => {
    const { result } = renderHook(() => useRouteCacheNavigation());

    act(() => {
      emit("cachedNavigationStart", {
        pathname: "/radicacion",
        startedAt: 50,
      });
      emit("cachedNavigationCancel", {
        pathname: "/radicacion",
        startedAt: 50,
      });
    });

    expect(result.current.activeNavigation).toBeNull();
  });
});
