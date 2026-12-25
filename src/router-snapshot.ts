import type { RouteMatch, useRouter } from "@tanstack/react-router";
import { replaceEqualDeep } from "@tanstack/react-router";

import type { RouterSnapshot } from "./router-cache";

export type RouterMatch = RouteMatch<
  string,
  string,
  unknown,
  unknown,
  unknown,
  unknown,
  unknown
>;

type Router = ReturnType<typeof useRouter>;

export type RouterSnapshotInput = {
  matches: readonly RouterMatch[];
  router: Router;
  routerLocation: Router["state"]["location"];
  routerResolvedLocation?: Router["state"]["resolvedLocation"];
};

/**
 * How each snapshot this cache created takes the router's latest state. A
 * snapshot that is not here came from `defaultCachedRoutes`.
 */
const snapshotUpdaters = new WeakMap<
  NonNullable<RouterSnapshot>,
  (input: RouterSnapshotInput) => void
>();

/** A store the router's hooks subscribe to, with the router's store shape. */
function createStore<T>(value: T) {
  let current = value;
  const listeners = new Set<(value: T) => void>();

  return {
    get: () => current,
    set: (next: T) => {
      if (Object.is(current, next)) {
        return;
      }

      current = next;

      for (const listener of listeners) {
        listener(current);
      }
    },
    subscribe: (listener?: (value: T) => void) => {
      if (listener) {
        listeners.add(listener);
      }

      return {
        unsubscribe: () => {
          if (listener) {
            listeners.delete(listener);
          }
        },
      };
    },
  };
}

// Load bookkeeping the router renews on every navigation, even when the
// route's data does not change.
const MATCH_LOAD_BOOKKEEPING = new Set(["abortController", "updatedAt"]);

/**
 * The match a snapshot publishes for `next`. What did not change keeps its
 * identity, as in the router's own structural sharing, and a match whose data
 * did not change stays the same object, carrying the latest load bookkeeping
 * without publishing a change. TanStack Router's `Match` renders its route
 * again for every new match object, and a runtime without React's bailout on
 * an element it already rendered (TanStack Redact up to 0.3.1) then renders
 * the whole route: revealing a retained route would render all of it.
 */
function shareSnapshotMatch(
  previous: RouterMatch | undefined,
  next: RouterMatch
) {
  if (!previous) {
    return next;
  }

  const previousValues = new Map<string, unknown>(Object.entries(previous));
  const nextEntries = Object.entries(next);
  const shared = Object.fromEntries(
    nextEntries.flatMap(([key, value]) =>
      MATCH_LOAD_BOOKKEEPING.has(key)
        ? []
        : [[key, replaceEqualDeep(previousValues.get(key), value)] as const]
    )
  );
  const changed =
    previousValues.size !== nextEntries.length ||
    Object.entries(shared).some(
      ([key, value]) => value !== previousValues.get(key)
    );

  if (changed) {
    return { ...next, ...shared };
  }

  previous.abortController = next.abortController;
  previous.updatedAt = next.updatedAt;

  return previous;
}

function hasSameItems<T>(previous: readonly T[], next: readonly T[]) {
  return (
    previous.length === next.length &&
    previous.every((item, index) => item === next[index])
  );
}

function getSnapshotState(
  {
    matches,
    router,
    routerLocation,
    routerResolvedLocation,
  }: RouterSnapshotInput,
  previousMatches: readonly RouterMatch[] = []
) {
  const previousByRoute = new Map(
    previousMatches.map((match) => [match.routeId, match])
  );
  // The match already holds the search its validator returned, which is what
  // its loader received. The location's search is the URL's, without what a
  // validator defaults or a middleware strips from it.
  const nextMatches = matches.map((match) =>
    shareSnapshotMatch(previousByRoute.get(match.routeId), { ...match })
  );
  const snapshotMatches = hasSameItems(previousMatches, nextMatches)
    ? previousMatches
    : nextMatches;

  return {
    matches: snapshotMatches,
    state: {
      ...router.stores.__store.get(),
      matches: snapshotMatches,
      location: routerLocation,
      resolvedLocation: routerResolvedLocation,
    },
  };
}

/**
 * A router a retained view renders from. It reads the router's state from its
 * own stores, which follow the router only while its route is the current one,
 * and navigates with the live router.
 */
export function createRouterSnapshot(input: RouterSnapshotInput) {
  const { router, routerLocation, routerResolvedLocation } = input;
  const initial = getSnapshotState(input);
  const matchStores = new Map(
    initial.matches.map((match) => [
      match.routeId,
      createStore<RouterMatch | undefined>(match),
    ])
  );

  const matches = createStore(initial.matches);

  const stores = {
    status: createStore(router.stores.status.get()),
    location: createStore(routerLocation),
    resolvedLocation: createStore(routerResolvedLocation),
    ids: createStore(initial.matches.map((match) => match.routeId)),
    matches,
    // React Router 1.172 draws the pages from this one, earlier versions from
    // `matches`. A snapshot publishes both at once.
    published: matches,
    __store: createStore(initial.state),
    byRoute: matchStores,
    getMatchStore: (routeId: string) => {
      let store = matchStores.get(routeId);

      if (!store) {
        store = createStore<RouterMatch | undefined>(undefined);
        matchStores.set(routeId, store);
      }

      return store;
    },
    setMatches: () => {},
  };

  const update = (nextInput: RouterSnapshotInput) => {
    const next = getSnapshotState(nextInput, stores.matches.get());
    const nextIds = next.matches.map((match) => match.routeId);

    for (const match of next.matches) {
      const store = matchStores.get(match.routeId);

      if (store) {
        store.set(match);
      } else {
        matchStores.set(
          match.routeId,
          createStore<RouterMatch | undefined>(match)
        );
      }
    }

    const nextIdSet = new Set(nextIds);

    for (const routeId of matchStores.keys()) {
      if (!nextIdSet.has(routeId)) {
        matchStores.delete(routeId);
      }
    }

    stores.status.set(nextInput.router.stores.status.get());
    stores.location.set(nextInput.routerLocation);
    stores.resolvedLocation.set(nextInput.routerResolvedLocation);
    if (!hasSameItems(stores.ids.get(), nextIds)) {
      stores.ids.set(nextIds);
    }
    stores.matches.set(next.matches);
    stores.__store.set(next.state);
  };

  // The snapshot inherits every router member; `Object.create` types it `any`.
  const snapshot: unknown = Object.create(router);
  if (!isObject(snapshot)) {
    throw new TypeError("Unable to create the router cache snapshot.");
  }

  Object.defineProperties(snapshot, {
    stores: { value: stores },
    latestLocation: { get: () => stores.location.get() },
    buildLocation: { value: router.buildLocation.bind(router) },
    commitLocation: { value: router.commitLocation.bind(router) },
    invalidate: { value: router.invalidate.bind(router) },
    loadRouteChunk: { value: router.loadRouteChunk.bind(router) },
    navigate: { value: router.navigate.bind(router) },
    preloadRoute: { value: router.preloadRoute.bind(router) },
  });

  snapshotUpdaters.set(snapshot, update);

  return snapshot;
}

function isObject(value: unknown): value is NonNullable<RouterSnapshot> {
  return typeof value === "object" && value !== null;
}

/**
 * Hands a snapshot the router's latest state. False when this cache did not
 * create it.
 */
export function syncRouterSnapshot(
  snapshot: NonNullable<RouterSnapshot>,
  input: RouterSnapshotInput
) {
  const update = snapshotUpdaters.get(snapshot);
  update?.(input);
  return update !== undefined;
}
