# Architecture

This page explains how `tanstack-router-cache` is built: runtime pieces, state shape, rendering flow, eviction, events, and memory behavior.

## Quick map

`tanstack-router-cache` replaces the normal TanStack Router outlet area with a cache manager. The live route still comes from TanStack Router. Cacheable route trees are captured after they become ready, then rendered from a stored router snapshot when they should stay mounted.

```mermaid
flowchart TD
  router["TanStack Router state"]
  provider["RouterCacheProvider"]
  outlet["RouterCacheOutlet"]
  manager["Cache manager"]
  live["Live Outlet"]
  cache["CachedRoutes map"]
  cachedView["CachedRouteView"]
  snapshot["Router snapshot"]
  activity["React Activity container"]
  hooks["Hooks and debug API"]

  provider --> outlet
  router --> manager
  outlet --> manager
  manager --> live
  manager --> cache
  cache --> cachedView
  cachedView --> snapshot
  snapshot --> activity
  manager --> hooks
```

## Runtime pieces

| Piece | Responsibility |
| --- | --- |
| `RouterCacheProvider` | Owns cache state, cache limits, scope resets, and errored-route tracking. |
| `RouterCacheOutlet` | Replaces TanStack Router's outlet for the route branch that can be cached. |
| Cache manager | Reads live router state, decides whether to render the live outlet or cached outlets, and synchronizes cache entries. |
| `CachedRouteView` | Renders a cached route from its stored router snapshot and root route id, inside `OffScreen`. |
| `OffScreen` | Marks cached content as `visible` or `hidden`, using React `Activity` in `"pause"` mode or retained hidden DOM in `"keep-alive"` mode. |
| Event bus | Carries route activity and cached-navigation lifecycle events from the manager to the hooks. |
| Debug API | Exposes development diagnostics on `window.__TANSTACK_ROUTER_CACHE_DEBUG__`. |
| Transient UI tracker | Tracks external UI added outside the app root and hides or restores it with the owning route. |

## Route lifecycle

A route becomes cacheable only after the current match is resolved, successful, and marked with enabled `staticData.routeCache`.

```mermaid
stateDiagram-v2
  [*] --> LiveRoute: normal TanStack render
  LiveRoute --> WaitingForReady: routeCache enabled
  WaitingForReady --> CachedReady: match success and snapshot stored
  CachedReady --> VisibleCached: pathname is visible
  VisibleCached --> HiddenCached: navigate away
  HiddenCached --> VisibleCached: navigate back
  HiddenCached --> Evicted: cache limit or manual invalidation
  VisibleCached --> Evicted: route error or no longer cacheable
  Evicted --> [*]
```

In normal usage, a cached route alternates between `visible` and `hidden`. It leaves the cache when a limit evicts it, its route `maxAge` expires, the app invalidates it, the route stops being cacheable, or an error boundary marks it as failed.

## Provider state

The provider stores cached routes by normalized pathname. The same object is exposed publicly as `cachedRoutes`.

```ts
type CachedRoutes = {
  [normalizedPathname: string]: CachedRouteData;
};

type ErroredRouteCounts = Record<string, number>;
```

```mermaid
flowchart LR
  provider["RouterCacheProvider"]
  routes["CachedRoutes map"]
  errors["ErroredRouteCounts"]
  limits["Cache limits"]
  scope["cacheScopeKey"]

  provider --> routes
  provider --> errors
  provider --> limits
  scope --> provider
```

`ErroredRouteCounts` prevents failed cached views from being reused: a route left while an error fallback is mounted in it leaves the cache. It is count-based so repeated error-boundary hooks can retain and release the same pathname safely.

The provider exposes these operations to the cache manager and hooks:

| Operation | Purpose |
| --- | --- |
| Set cached route | Apply the desired entry for one pathname after normalizing it, or remove the entry when none is desired. The cache manager makes this single call on each synchronization. |
| Delete cached routes | Remove cached entries. Used by invalidation and the `useRouterCache` helpers. |
| Touch cached routes | Update `lastVisibleAt` when a cached route is about to become visible. |
| Retain errored route | Mark a pathname as currently errored. The cache manager removes its cached entry when the user leaves it. |
| Release errored route | Release one error retain count for a pathname. |

Every operation that changes cached entries first prunes expired entries (see [Cache synchronization](#cache-synchronization)) and then applies its own change, all in the same state update. There is no separate cleanup pass after commit.

## Cached route data

Each cache entry is small. The large memory cost is the retained React tree, not this data object.

```ts
type CachedRouteData = {
  createdAt?: number;
  href?: string;
  lastVisibleAt?: number;
  routeId?: string;
  staticData: StaticDataRouteOption;
  rootRouteId?: string;
  routerSnapshot?: RouterSnapshot;
  ready?: boolean;
};
```

```mermaid
classDiagram
  class CachedRouteData {
    createdAt
    href
    lastVisibleAt
    routeId
    staticData
    rootRouteId
    routerSnapshot
    ready
  }

  class RouterSnapshot {
    snapshot stores
    snapshot matches
    live navigate
    live invalidate
    live preloadRoute
  }

  CachedRouteData --> RouterSnapshot : uses
```

| Field | Role |
| --- | --- |
| `createdAt` | First time the entry was stored. Used as an eviction fallback. |
| `href` | Full route href, including search and hash when available. Used for restoration. |
| `lastVisibleAt` | Last time the entry became visible. Primary eviction timestamp. |
| `routeId` | Route id of the deepest match, the page itself. Used by `maxEntriesPerRouteId`. |
| `staticData` | Route static data. The route is cacheable when `routeCache` is `true` or an options object. |
| `rootRouteId` | Route id of the outlet root match rendered by the cached outlet. |
| `routerSnapshot` | Router-like object with isolated snapshot stores used by the cached route tree. |
| `ready` | Marks that the route has a complete snapshot and can be rendered from cache. |

Pathnames are normalized by removing trailing slashes except for `/`, so `/customers/` and `/customers` share one cache key.

## Router snapshot

Cached route trees still expect TanStack Router context. Instead of connecting every cached tree directly to the live router stores, the package creates a router-like snapshot when a route becomes ready.

```mermaid
flowchart TD
  liveRouter["Live router"]
  matches["Current matches"]
  location["Current location"]
  snapshotStores["Snapshot stores"]
  liveMethods["Bound live methods"]
  routerSnapshot["Router snapshot"]
  cachedView["CachedRouteView"]
  match["Match by cached rootRouteId"]

  liveRouter --> matches
  liveRouter --> location
  matches --> snapshotStores
  location --> snapshotStores
  liveRouter --> liveMethods
  snapshotStores --> routerSnapshot
  liveMethods --> routerSnapshot
  routerSnapshot --> cachedView
  cachedView --> match
```

The snapshot owns isolated stores for the current matches, location, resolved location, and match stores. It also keeps selected live router methods bound to the real router, including `navigate`, `invalidate`, `preloadRoute`, and location builders.

When the cached entry is refreshed, the cache manager updates those snapshot stores in place. This lets route hooks read current match and search data without remounting the retained route tree. Imperative router actions still call through to the real router.

The router renews every match on each navigation, even when its data is the same. The snapshot shares each new match with the one it already holds, as the router's structural sharing does: what did not change keeps its identity, and a match whose data did not change stays the same object. The load bookkeeping the router renews on every load (`abortController`, `updatedAt`) is carried into it without publishing a change. TanStack Router's `Match` renders its route again for every new match object, and a runtime without React's bailout on an element it already rendered, such as TanStack Redact, would then render the whole route each time it is revealed. A match whose data changed, such as a new search or loader data, is published as before.

`CachedRouteView` renders that snapshot like this:

```tsx
<RouterContextProvider router={routerSnapshot}>
  <Match routeId={rootRouteId} />
</RouterContextProvider>
```

## Cache synchronization

On every relevant router state change, the cache manager checks the current route state and updates the cache in a single provider call: either the desired entry for the current pathname or its removal. That call prunes expired entries, writes or deletes the entry, and enforces the limits in one state update, so a navigation commits at most one cache state change.

This runs as a layout effect on the render rather than from a router event for two reasons. TanStack Router publishes no event when a loader revalidates in the background and replaces the matches of the visible route, so only the render sees that change. And a route's first visit already renders from the snapshot it is about to store (see [Rendering model](#rendering-model)), so the entry must commit before paint, which a state update scheduled from a router event would not guarantee.

```mermaid
flowchart TD
  start["Router state changed"]
  read["Read pathname, href, matches, status"]
  normalize["Normalize pathnames"]
  staticData["Find deepest routeCache static data"]
  errored{"Current match errored?"}
  resolved{"Match resolved?"}
  cacheable{"routeCache enabled?"}
  ready{"Match successful?"}
  write["Create or refresh cache entry"]
  deleteEntry["Delete cache entry"]
  wait["Wait for next router update"]
  render["Render cached outlets and maybe live outlet"]

  start --> read --> normalize --> staticData --> errored
  errored -- yes --> deleteEntry --> render
  errored -- no --> resolved
  resolved -- no --> wait
  resolved -- yes --> cacheable
  cacheable -- no --> deleteEntry
  cacheable -- yes --> ready
  ready -- no --> wait
  ready -- yes --> write --> render
  deleteEntry --> render
```

The current entry being written is protected during limit enforcement so the route that just became ready is not immediately evicted.

Cached entries with a route `maxAge` are treated as expired when their age exceeds that value. Expired entries are never rendered from the snapshot. They are pruned inside the next cache update of any kind (set, delete, or touch), so no extra render follows the update to clean them up.

## Visible pathname

The manager tracks three pathnames:

| Name | Meaning |
| --- | --- |
| `routerPathname` | Current router location pathname, the destination once a navigation starts. |
| `currentMatchPathname` | Pathname of the matches the router renders, which change once the destination resolves. |
| `visiblePathname` | Pathname whose view is on screen. |

```mermaid
flowchart TD
  resolved{"Destination resolved?"}
  readyDestination{"Destination is ready cached route?"}
  readyLeaving{"Route being left is ready cached route?"}
  useRouter["visiblePathname = routerPathname"]
  useLeaving["visiblePathname = currentMatchPathname"]

  resolved -- yes --> useRouter
  resolved -- no --> readyDestination
  readyDestination -- yes --> useRouter
  readyDestination -- no --> readyLeaving
  readyLeaving -- yes --> useLeaving
  readyLeaving -- no --> useRouter
```

A ready cached destination is shown as soon as the navigation starts. Otherwise the router keeps rendering the route being left until the destination resolves, so a retained route being left stays visible until then. Hiding it at once would leave only the live outlet, and the router would mount a second copy of the route being left in it.

## Rendering model

Every ready cached entry is rendered through `CachedRouteView`, a memo boundary around `OffScreen` that keeps its outlet element across renders.

A route mounts once, on its first visit. When the destination resolves with `routeCache` enabled and has no entry yet, the manager creates its snapshot during that render and renders it through a `CachedRouteView` in the same keyed list as the retained views. The cache then stores that same snapshot, so the entry takes the first visit's place without remounting it. A route still loading (with a pending component) or not cached renders in the live outlet, keyed by the pathname of the matches the router renders, so a route being left keeps its outlet until the destination resolves. With `maxEntries` set to `0` nothing is retained and every visit renders in the live outlet.

```tsx
<CachedRouteView
  key={pathname}
  mode={visiblePathname === pathname ? "visible" : "hidden"}
  pathname={pathname}
  rootRouteId={route.rootRouteId}
  routerSnapshot={route.routerSnapshot}
/>
```

```mermaid
flowchart TD
  routes["CachedRoutes entries"]
  entry["Ready cache entry"]
  offscreen["OffScreen"]
  effectMode{"effectMode"}
  activity["React Activity"]
  retainedDom["Retained hidden DOM"]
  mode{"Visible pathname matches entry?"}
  visible["mode = visible"]
  hidden["mode = hidden"]
  dom["data-router-cache attributes"]

  routes --> entry --> offscreen --> effectMode
  effectMode -- pause --> activity --> mode
  effectMode -- keep-alive --> retainedDom --> mode
  mode -- yes --> visible --> dom
  mode -- no --> hidden --> dom
```

`OffScreen` uses React `Activity` in the default `"pause"` effect mode. In `"keep-alive"` mode it hides the retained DOM directly, leaving child effects mounted.

A visible route's wrapping element is `display: contents`: it generates no box and imposes no layout, so the route's own elements are the children of the app's frame. A frame that centers its direct children (`*:mx-auto` with pages that set their own `max-w-*`), or lays them out as flex or grid items, lays a kept route out exactly as one that is not kept.

A hidden route whose effects are still connected (a `"keep-alive"` route, or a paused route not yet retired) keeps its layout. Its observers stay connected, and `display: none` would hand them every element at zero size: a virtualized list that measures its rows would then render all of them, or load another page each time the route is left. The wrapping element becomes a block with `content-visibility: hidden` instead, so the browser neither lays out nor paints its contents and their sizes stay as they were, and it takes no space, with `visibility: hidden`, `inert` and `aria-hidden` keeping it out of sight and reach, also where `content-visibility` is not supported. Once a paused route is retired, its effects are disconnected and the element gets `display: none`.

The wrapping element gets these attributes:

```html
<div
  data-router-cache-container="true"
  data-router-cache-effect-mode="pause"
  data-router-cache-mode="hidden"
  data-router-cache-pathname="/customers"
>
  ...
</div>
```

Those attributes are used by diagnostics and transient UI tracking. The wrapping element sits outside the `Activity`, so changing them never renders the retained subtree.

## Revealing and retiring

A navigation should cost only the route it shows. React renders hidden `Activity` content at a lower priority than visible content, but runtimes such as TanStack Redact render it synchronously, in the same pass. Hiding a large route in the navigation's commit then renders it and lays it out again, in the same task as the route being revealed. So a navigation is split in two:

1. **Reveal**, in the navigation's commit: the destination's `Activity` turns visible and its effects connect. The route left is hidden with its layout kept (see above), its external portals are hidden, and the activity context reports it hidden, so only the components that read `useRouteCacheActive`, `useRouteCacheEffect` or `useRouteCacheActivity` render. Nothing else of its subtree renders.
2. **Retire**, in a task after the revealed route paints: the left route's transient UI is dismissed while its listeners are still connected, then its `Activity` turns hidden, which disconnects its effects, and its wrapping element gets `display: none`.

Routes whose mode does not change are not rendered at all: `CachedRouteView` and the boundary around each `Activity` are memoized, and their children keep their element. The revealed route itself renders only what changed while it was hidden, because its snapshot keeps the match objects whose data did not change (see [Router snapshot](#router-snapshot)). Returning to a route before it is retired cancels the retire, so its effects never disconnect.

```mermaid
sequenceDiagram
  participant Nav as Navigation commit
  participant Shown as Revealed route
  participant Left as Route left
  participant Task as Task after paint

  Nav->>Shown: Activity visible, effects connect
  Nav->>Left: display none, portals hidden
  Note over Nav: Browser paints the revealed route
  Task->>Left: Dismiss transient UI
  Task->>Left: Activity hidden, effects disconnect
```

## Scroll and transient UI

The hidden route container is not enough for every UI primitive. Popovers, menus, dialogs, tooltips, and command palettes often render into portals outside the route container.

The tracker takes for a route's portal only an element added outside the app root while that route is visible. The app root is the child of `<body>` that holds the route containers (usually the element React renders into), so the library knows it without configuration. Portals render into `<body>`, beside it. What the app's own frame adds late around the routes, such as menu icons that finish loading or a menu group the person opens, belongs to no route and is never hidden. A portal rendered into an element inside the app root is not tracked either.

```mermaid
sequenceDiagram
  participant Route as Visible route
  participant DOM as Document
  participant Tracker as Transient UI tracker
  participant Portal as External portal element

  Route->>DOM: Opens menu, dialog, tooltip, or popover
  DOM->>Tracker: MutationObserver sees added element
  Tracker->>Tracker: Assign owner pathname
  Route->>Tracker: Route becomes hidden
  Tracker->>Portal: Set display none, aria-hidden, inert
  Route->>Tracker: Route is retired after the next paint
  Tracker->>Portal: Dispatch hover exit and Escape
  Route->>Tracker: Route becomes visible
  Tracker->>Portal: Restore previous DOM state
```

From React 19.3, a hidden `<Activity>` also hides the portals rendered inside it (`display: none !important`) during the retire's commit and shows them again itself. The tracker leaves `display` to React for those elements and still applies `aria-hidden` and `inert`, so restoring a route never re-applies React's hiding. In `keep-alive` effect mode there is no `<Activity>`, and the tracker manages `display` too.

External elements can opt out of this ownership behavior with:

```html
<div data-router-cache-persistent-external="true">...</div>
```

Use it for UI that lives outside the cached routes but portals into `<body>` while a route is visible, such as a global toaster. Elements inside the app root need no mark. A portal rendered from inside a cached route belongs to that route: React 19.3 hides it with the route regardless of this attribute.

Each retained view also remembers the window scroll its route was left at. When the route becomes visible again, the view restores that scroll after two animation frames, and again for one second while late content grows the page, until the user scrolls. A first visit has no saved position, so it stays where the router puts it, at the top: until those two frames have run, the window's scroll may still belong to the page navigated from. The position goes with the view, so a route that was evicted, or whose cache was reset, opens at the top.

```mermaid
sequenceDiagram
  participant Window as window
  participant View as Retained view

  Window->>View: Scroll event while visible
  View->>View: Save x and y
  Note over View: Hidden, then visible again
  Window-->>View: Animation frame
  Window-->>View: Animation frame
  View->>Window: scrollTo saved x and y
```

## Eviction

The provider accepts two limits:

| Limit | Meaning |
| --- | --- |
| `maxEntries` | Maximum cached entries in the provider. |
| `maxEntriesPerRouteId` | Maximum cached entries for the same TanStack route id. |

Invalid, missing, `NaN`, and non-finite limits are normalized to `Infinity`. Negative values are normalized to `0`. `maxEntries={0}` disables caching and clears existing entries.

```mermaid
flowchart TD
  input["Next CachedRoutes map"]
  disabled{"maxEntries is 0?"}
  protect["Protect current pathname"]
  perRoute["Apply maxEntriesPerRouteId"]
  global["Apply maxEntries"]
  sort["Sort evictable entries by lastVisibleAt, createdAt, pathname"]
  delete["Delete selected entries"]
  output["Bounded CachedRoutes map"]

  input --> disabled
  disabled -- yes --> delete
  disabled -- no --> protect --> perRoute --> global --> sort --> delete --> output
```

Limit enforcement runs in this order:

1. Apply `maxEntriesPerRouteId`.
2. Apply `maxEntries`.
3. Keep protected keys, usually the route currently being written.
4. Evict least recently visible entries first.
5. If timestamps tie, sort by pathname for deterministic eviction.

The timestamp used for eviction is `lastVisibleAt`, then `createdAt`, then `0`.

## Router events

The manager subscribes to the router's `onBeforeNavigate` event. TanStack Router emits it for every navigation before it loads the destination, with the destination (`toLocation`), the last resolved location (`fromLocation`), and whether the pathname changed. When the destination pathname has a non-expired cached entry, the handler:

1. Touches the entry (updates `lastVisibleAt`) if the pathname changed.
2. Restores the cached href if the rules below ask for it.

The handler reads the latest cache state through `useEffectEvent`, so the subscription is created once per router.

## Href restoration

The cache key is pathname-based, but a route can be cached with a fuller href that includes search params or a hash.

```mermaid
flowchart TD
  enter["Navigate to cached pathname"]
  cachedHref{"Cached href exists?"}
  bareHref{"Current href is bare pathname?"}
  changed{"Cached href differs?"}
  restore["navigate with replace true and resetScroll false"]
  skip["Do nothing"]

  enter --> cachedHref
  cachedHref -- no --> skip
  cachedHref -- yes --> bareHref
  bareHref -- no --> skip
  bareHref -- yes --> changed
  changed -- no --> skip
  changed -- yes --> restore
```

When restoration is needed, the package navigates back to the cached href:

```ts
router.navigate({
  href: cachedHref,
  replace: true,
  resetScroll: false,
});
```

Because this runs in `onBeforeNavigate`, the new navigation supersedes the load of the bare location before it matches routes, resolves, renders, or reaches the cache. The bare href never overwrites the cached href, the history keeps a single entry carrying the cached href, and the cached href is not a bare pathname, so the redirect cannot loop.

This keeps cached list filters, tabs, anchors, or search state aligned with the retained route view.

## Events and hooks

The package uses one internal event bus: the manager emits and the hooks listen.

```mermaid
flowchart LR
  manager["Cache manager"]
  bus["Event bus"]
  active["activeChange"]
  navStart["cachedNavigationStart"]
  navComplete["cachedNavigationComplete"]
  navCancel["cachedNavigationCancel"]
  hooks["Public hooks"]

  manager --> bus
  bus --> active
  bus --> navStart
  bus --> navComplete
  bus --> navCancel
  active --> hooks
  navStart --> hooks
  navComplete --> hooks
  navCancel --> hooks
```

| Event | Payload | Used by |
| --- | --- | --- |
| `activeChange` | `{ pathname, mode }` | `useRouteCacheActive`, `useRouteCacheEffect`, `useRouteCacheActivity`, `useRouterCache` refreshes. |
| `cachedNavigationStart` | `{ pathname, startedAt }` | `useRouteCacheNavigation`. |
| `cachedNavigationComplete` | `{ pathname, startedAt, visibleAt, paintedAt, duration }` | `useRouteCacheNavigation`. |
| `cachedNavigationCancel` | `{ pathname, startedAt }` | Clears pending cached navigation state. |

`cachedNavigationComplete` waits until the cached route is visible and then waits for two animation frames. This makes `duration` closer to "restored and painted" timing rather than just "state changed" timing.

## Error handling

Cached errored routes are intentionally discarded.

```mermaid
flowchart TD
  route["Current route"]
  routerError{"TanStack match status is error?"}
  boundary["useRouteCacheErrorBoundary"]
  retain["Retain errored pathname"]
  stay["Keep the view mounted while visible"]
  leave["The user leaves the route"]
  drop["Delete cached entry, unmount the view"]
  deleteEntry["Delete cached entry"]
  live["Render live route or error boundary"]
  release["Release errored pathname when the fallback unmounts"]

  route --> routerError
  routerError -- yes --> deleteEntry --> live
  routerError -- no --> live
  boundary --> retain --> stay --> leave --> drop --> release
  stay -- "recovers in place" --> release
```

There are two error paths:

- If TanStack Router reports the current match status as `error`, the cache manager deletes that pathname's cached entry.
- If an app-level error fallback calls `useRouteCacheErrorBoundary`, the provider increments an errored count for that pathname until the fallback unmounts. The view stays mounted while it is visible, and the cache manager deletes its cached entry when the user leaves it.

While a match is errored, the cache manager bypasses its cached outlet and lets the live route render. It does not do this for an app-level fallback: moving the screen to the live outlet would mount it again without the fallback, the route would return to the cache, and a read that keeps failing would repeat the swap without end.

## Memory model

The package does not clone React component state. It keeps selected route trees mounted and hides them. Memory is bounded by the number and size of cached route trees that remain mounted.

```mermaid
flowchart LR
  optIn["routeCache opt in"]
  limits["maxEntries and maxEntriesPerRouteId"]
  scope["cacheScopeKey reset"]
  manual["destroy, destroyAll, invalidateWhere"]
  errors["error cleanup"]
  memory["Retained mounted route trees"]

  optIn --> memory
  limits --> memory
  scope --> memory
  manual --> memory
  errors --> memory
```

The memory controls are:

- route opt-in through `staticData.routeCache`,
- `maxEntries` for global cache size,
- `maxEntriesPerRouteId` for dynamic routes,
- route-level `maxAge` for expiring retained views,
- `cacheScopeKey` for tenant, user, workspace, or environment resets,
- `destroy`, `destroyAll`, and `invalidateWhere` for manual invalidation,
- automatic deletion when a route stops being cacheable or enters an error state.

Dynamic routes are the most important case to bound. For routes such as `/customers/$customerId`, every distinct pathname can retain a separate route tree unless `maxEntriesPerRouteId` or manual invalidation removes older entries.
