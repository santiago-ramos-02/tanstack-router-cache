import { useEffect, useLayoutEffect, useRef, useState } from "react";

import type {
  ActivityMode,
  RouteCacheNavigationComplete,
  RouteCacheNavigationStart,
} from "./types";

type Events = {
  activeChange: { mode: ActivityMode; pathname: string };
  cachedNavigationCancel: RouteCacheNavigationStart;
  cachedNavigationComplete: RouteCacheNavigationComplete;
  cachedNavigationStart: RouteCacheNavigationStart;
};

type EventName = keyof Events;

export type EventHandlers = {
  [Name in EventName]?: (event: Events[Name]) => void;
};

type Listener = <Name extends EventName>(
  name: Name,
  event: Events[Name]
) => void;

/** One bus for the page: the cache manager emits, hooks below it listen. */
const listeners = new Set<Listener>();

export function emit<Name extends EventName>(name: Name, event: Events[Name]) {
  for (const listener of listeners) {
    listener(name, event);
  }
}

/**
 * Subscribes once per mount and always calls the latest handlers, so a render
 * never re-subscribes or calls stale code.
 */
export function useEventListener(handlers: EventHandlers) {
  const handlersRef = useRef(handlers);
  const [listener] = useState(() => {
    const latestHandlers: Listener = (name, event) => {
      handlersRef.current[name]?.(event);
    };

    return latestHandlers;
  });

  // Not an Effect Event: the bus emits from outside React effects.
  useLayoutEffect(() => {
    handlersRef.current = handlers;
  });

  // Subscribe in the layout phase so events emitted by a parent layout effect
  // during mount are not missed. Unsubscribe only from the passive effect:
  // hiding a route destroys its layout effects in the same commit where the
  // cache manager emits `activeChange` from its own layout effect, and the
  // hidden route must still receive that event. Both effects add the same
  // listener to a Set, so the passive cleanup removes it.
  useLayoutEffect(() => {
    listeners.add(listener);
  }, [listener]);

  useEffect(() => {
    listeners.add(listener);

    return () => {
      listeners.delete(listener);
    };
  }, [listener]);
}
