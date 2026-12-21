# Debugging

`RouterCacheOutlet` exposes development diagnostics for the cache.

In non-production environments, diagnostics are available at:

```ts
window.__TANSTACK_ROUTER_CACHE_DEBUG__;
```

The package reads `process.env.NODE_ENV`, as React does. Bundlers replace it with a literal, so a production build (`"production"`) drops the debug API from the bundle; outside a bundler, it needs Node's `process`.

## Debug API

| Field | Type | Description |
| --- | --- | --- |
| `getSnapshot` | `() => RouterCacheDebugSnapshot` | Returns the last recorded snapshot. |
| `refresh` | `() => RouterCacheDebugSnapshot` | Recomputes and returns a snapshot. |
| `lastSnapshot` | `RouterCacheDebugSnapshot | undefined` | Most recent snapshot. |
| `setWarningThreshold` | `(nextThreshold?: number | null) => void` | Sets a development warning threshold for cached route count. `null` or no argument clears it. |
| `warningThreshold` | `number | null | undefined` | Current warning threshold. It is kept across navigations. |

## Warning threshold

When the cached route count goes over the threshold, the cache logs one `console.warn` with the count and the cached pathnames. It stays silent while the count stays over the threshold, and warns again only after the count drops back to the threshold or below and goes over it once more. Setting a threshold the count already exceeds warns once.

```ts
window.__TANSTACK_ROUTER_CACHE_DEBUG__?.setWarningThreshold(20);
```

## Snapshot fields

| Field | Type | Description |
| --- | --- | --- |
| `totalCachedRouteCount` | `number` | Total cached route count. |
| `cachedRoutePathnames` | `string[]` | Cached route pathnames. |
| `dynamicLookingRouteCount` | `number` | Count of cached routes with id-like dynamic segments. |
| `dynamicLookingRoutePathnames` | `string[]` | Cached pathnames that look dynamic. |
| `hiddenCachedRouteCount` | `number` | Cached routes that are not currently visible. |
| `hiddenContainerCount` | `number` | Hidden DOM containers managed by the package. |
| `visiblePathname` | `string` | Current visible cached pathname. |
