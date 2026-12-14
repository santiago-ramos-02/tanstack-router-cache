/**
 * Transient UI a route opens outside its container (portaled popovers, menus,
 * tooltips) is owned by the route that was visible when it appeared. It is
 * hidden with its route, shown again with it, and dismissed when the route is
 * retired.
 */

type HiddenElement = {
  ariaHidden: string | null;
  /** The display this module replaced; null when React hid the element. */
  display: { priority: string; value: string } | null;
  inert: boolean;
};

type RouteElements = {
  hidden: Map<HTMLElement, HiddenElement>;
  owned: Set<HTMLElement>;
};

type Tracker = {
  owners: WeakMap<HTMLElement, string>;
  routes: Map<string, RouteElements>;
  visiblePathname: string | null;
};

const CONTAINER_SELECTOR = '[data-router-cache-container="true"]';
const PERSISTENT_SELECTOR = '[data-router-cache-persistent-external="true"]';

let tracker: Tracker | undefined;

function getTracker() {
  if (tracker) {
    return tracker;
  }

  const created: Tracker = {
    owners: new WeakMap(),
    routes: new Map(),
    visiblePathname: null,
  };

  new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const node of mutation.removedNodes) {
        untrack(created, node);
      }
    }

    const { visiblePathname } = created;

    if (visiblePathname === null) {
      return;
    }

    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (node instanceof HTMLElement) {
          track(created, visiblePathname, node);
        }
      }
    }
  }).observe(document.querySelector("body") ?? document.documentElement, {
    childList: true,
    subtree: true,
  });

  tracker = created;
  return created;
}

function getRouteElements({ routes }: Tracker, pathname: string) {
  let elements = routes.get(pathname);

  if (!elements) {
    elements = { hidden: new Map(), owned: new Set() };
    routes.set(pathname, elements);
  }

  return elements;
}

function isOutsideContainers(element: HTMLElement) {
  return element.isConnected && element.closest(CONTAINER_SELECTOR) === null;
}

function hasTrackedAncestor({ owners }: Tracker, element: HTMLElement) {
  for (
    let ancestor = element.parentElement;
    ancestor;
    ancestor = ancestor.parentElement
  ) {
    if (owners.has(ancestor)) {
      return true;
    }
  }

  return false;
}

function track(state: Tracker, pathname: string, element: HTMLElement) {
  if (
    !isOutsideContainers(element) ||
    element.querySelector(CONTAINER_SELECTOR) !== null ||
    element.closest(PERSISTENT_SELECTOR) !== null ||
    hasTrackedAncestor(state, element)
  ) {
    return;
  }

  const currentOwner = state.owners.get(element);

  if (currentOwner === pathname) {
    return;
  }

  const previous =
    currentOwner === undefined ? undefined : state.routes.get(currentOwner);

  if (previous) {
    restore(previous, element);
    previous.owned.delete(element);
  }

  getRouteElements(state, pathname).owned.add(element);
  state.owners.set(element, pathname);
}

function untrack(state: Tracker, node: Node) {
  for (const elements of state.routes.values()) {
    for (const element of elements.owned) {
      if (node.contains(element)) {
        elements.hidden.delete(element);
        elements.owned.delete(element);
        state.owners.delete(element);
      }
    }
  }
}

function restore(elements: RouteElements, element: HTMLElement) {
  const hidden = elements.hidden.get(element);

  if (!hidden) {
    return;
  }

  if (hidden.display) {
    element.style.setProperty(
      "display",
      hidden.display.value,
      hidden.display.priority
    );
  }

  if (hidden.ariaHidden === null) {
    element.removeAttribute("aria-hidden");
  } else {
    element.setAttribute("aria-hidden", hidden.ariaHidden);
  }

  element.inert = hidden.inert;
  elements.hidden.delete(element);
}

/**
 * React 19.3+ hides the portals of a hidden `<Activity>` with
 * `display: none !important` during commit, before this module's layout
 * effects run, and restores them itself when the Activity shows again.
 * Snapshotting that display would restore React's hiding on show, so React
 * keeps owning it; this module still applies aria-hidden and inert.
 */
function isHiddenByReact(element: HTMLElement) {
  return (
    element.style.getPropertyValue("display") === "none" &&
    element.style.getPropertyPriority("display") === "important"
  );
}

function hideOwnedElements(pathname: string) {
  const elements = getRouteElements(getTracker(), pathname);

  for (const element of elements.owned) {
    if (!isOutsideContainers(element)) {
      elements.owned.delete(element);
      elements.hidden.delete(element);
      continue;
    }

    if (elements.hidden.has(element)) {
      continue;
    }

    const hiddenByReact = isHiddenByReact(element);
    elements.hidden.set(element, {
      ariaHidden: element.getAttribute("aria-hidden"),
      display: hiddenByReact
        ? null
        : {
            priority: element.style.getPropertyPriority("display"),
            value: element.style.getPropertyValue("display"),
          },
      inert: element.inert,
    });

    if (!hiddenByReact) {
      element.style.setProperty("display", "none", "important");
    }
    element.setAttribute("aria-hidden", "true");
    element.inert = true;
  }
}

function showOwnedElements(pathname: string) {
  const elements = getRouteElements(getTracker(), pathname);

  for (const element of elements.hidden.keys()) {
    if (element.isConnected) {
      restore(elements, element);
    } else {
      elements.hidden.delete(element);
      elements.owned.delete(element);
    }
  }
}

export function syncTransientUiRouteActivity(
  pathname: string,
  mode: "hidden" | "visible"
) {
  const state = getTracker();

  if (mode === "visible") {
    state.visiblePathname = pathname;
    showOwnedElements(pathname);
    return;
  }

  if (state.visiblePathname === pathname) {
    state.visiblePathname = null;
  }

  // Only DOM writes here: this runs in the navigation's commit. Hover exits
  // make the route's components react, so they wait for dismissTransientUi.
  hideOwnedElements(pathname);
}

function getHoveredElements() {
  try {
    return [...document.querySelectorAll(":hover")].toReversed();
  } catch {
    return [];
  }
}

function focusBody() {
  const { body } = document;
  const hadTabIndex = body.hasAttribute("tabindex");

  if (!hadTabIndex) {
    body.setAttribute("tabindex", "-1");
  }

  body.focus();

  if (!hadTabIndex) {
    body.removeAttribute("tabindex");
  }
}

/**
 * Closes what a route leaves open as it is retired: it ends every hover, sends
 * Escape, moves focus out of the route and hides the transient UI it owns.
 */
export function dismissTransientUi(
  container: HTMLElement | null,
  pathname: string
) {
  if (!container) {
    return;
  }

  const owned = [...getRouteElements(getTracker(), pathname).owned].filter(
    (element) => element.isConnected
  );
  const targets = [...new Set([...getHoveredElements(), ...owned])];
  const isInRoute = (element: Element | null) =>
    element !== null &&
    (container.contains(element) ||
      targets.some((target) => target.contains(element)));

  const { activeElement } = document;

  if (activeElement instanceof HTMLElement && isInRoute(activeElement)) {
    // oxlint-disable-next-line github/no-blur -- The focused element is about to be hidden; restoring focus to it would leave focus in an inert subtree.
    activeElement.blur();
  }

  for (const target of targets) {
    for (const type of [
      "pointerout",
      "pointerleave",
      "mouseout",
      "mouseleave",
    ] as const) {
      const init = {
        bubbles: type.endsWith("out"),
        cancelable: true,
        composed: true,
        relatedTarget: document.body,
      };
      target.dispatchEvent(
        type.startsWith("pointer")
          ? new PointerEvent(type, init)
          : new MouseEvent(type, init)
      );
    }
  }

  for (const type of ["keydown", "keyup"] as const) {
    document.dispatchEvent(
      new KeyboardEvent(type, {
        bubbles: true,
        cancelable: true,
        code: "Escape",
        key: "Escape",
      })
    );
  }

  hideOwnedElements(pathname);

  if (isInRoute(document.activeElement)) {
    focusBody();
  }
}
