import type { AnyRouter } from "@tanstack/react-router";
import { RouterProvider } from "@tanstack/react-router";
import { act, render } from "@testing-library/react";

/** Renders the application of `router` and waits for its first route. */
export async function renderRouter(router: AnyRouter) {
  await act(async () => {
    render(<RouterProvider router={router} />);
    await router.load();
  });
}

/**
 * Starts the navigation inside act and leaves its end to the caller: a runtime
 * that holds commits until act ends would otherwise wait on itself.
 */
export async function startNavigation(router: AnyRouter, to: string) {
  let navigation: Promise<void> | undefined;

  await act(async () => {
    navigation = router.navigate({ to });
  });

  // Wrapped, so returning it does not await it.
  return { navigation };
}

export async function navigateTo(router: AnyRouter, to: string) {
  const { navigation } = await startNavigation(router, to);

  await act(async () => {
    await navigation;
  });
}

/**
 * A route leaving the screen is retired, releasing its effects, in a task
 * after the next paint. This queues behind that task, so when it resolves the
 * retire has run.
 */
export async function afterNextPaint() {
  await act(async () => {
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        setTimeout(resolve, 0);
      });
    });
  });
}
