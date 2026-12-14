import { act, render, renderHook } from "@testing-library/react";
import { useLayoutEffect } from "react";
import { describe, expect, it, vi } from "vitest";

import { emit, useEventListener } from "../src/events";

const navigationStart = { pathname: "/consulta", startedAt: 100 };

describe("useEventListener", () => {
  it("calls the latest handler exactly once per emit after re-renders", () => {
    const seen: string[] = [];

    function Probe({ tag }: { tag: string }) {
      useEventListener({
        cachedNavigationStart: () => {
          seen.push(tag);
        },
      });

      return null;
    }

    const view = render(<Probe tag="a" />);
    view.rerender(<Probe tag="b" />);
    view.rerender(<Probe tag="c" />);

    act(() => {
      emit("cachedNavigationStart", navigationStart);
    });

    expect(seen).toEqual(["c"]);

    view.unmount();

    act(() => {
      emit("cachedNavigationStart", navigationStart);
    });

    expect(seen).toEqual(["c"]);
  });

  it("receives events emitted during the mount layout phase", () => {
    const received: string[] = [];

    function Child() {
      useEventListener({
        cachedNavigationStart: ({ pathname }) => {
          received.push(pathname);
        },
      });

      return null;
    }

    function Parent() {
      useLayoutEffect(() => {
        emit("cachedNavigationStart", {
          pathname: "/radicacion",
          startedAt: 50,
        });
      }, []);

      return <Child />;
    }

    render(<Parent />);

    expect(received).toEqual(["/radicacion"]);
  });

  it("calls only the handler of the emitted event", () => {
    const onStart = vi.fn();
    const onComplete = vi.fn();
    const payload = {
      duration: 12,
      paintedAt: 112,
      pathname: "/consulta",
      startedAt: 100,
      visibleAt: 110,
    };

    const { unmount } = renderHook(() => {
      useEventListener({
        cachedNavigationComplete: onComplete,
        cachedNavigationStart: onStart,
      });
    });

    act(() => {
      emit("cachedNavigationComplete", payload);
    });

    expect(onComplete).toHaveBeenCalledExactlyOnceWith(payload);
    expect(onStart).not.toHaveBeenCalled();

    unmount();
  });

  it("stops calling the handler after unmount", () => {
    const handler = vi.fn();

    const { unmount } = renderHook(() => {
      useEventListener({ cachedNavigationStart: handler });
    });

    unmount();

    act(() => {
      emit("cachedNavigationStart", navigationStart);
    });

    expect(handler).not.toHaveBeenCalled();
  });
});
