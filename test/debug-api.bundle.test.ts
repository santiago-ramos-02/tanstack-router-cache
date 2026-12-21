import { isAbsolute, resolve } from "node:path";

import { build } from "rolldown";
import { describe, expect, it } from "vitest";

const entry = resolve(import.meta.dirname, "../src/index.ts");

/** Bundles the package entry the way an app's bundler does for one mode. */
async function bundleEntry(nodeEnv: "development" | "production") {
  const result = await build({
    // React and the router stay out, as in the published build.
    external: (id) => !(id.startsWith(".") || isAbsolute(id)),
    input: entry,
    output: { format: "es", minify: true },
    transform: {
      define: { "process.env.NODE_ENV": JSON.stringify(nodeEnv) },
    },
    write: false,
  });

  return result.output
    .map((chunk) => (chunk.type === "chunk" ? chunk.code : ""))
    .join("\n");
}

describe("debug API in bundles", () => {
  it("is dropped from a production bundle", async () => {
    expect(await bundleEntry("production")).not.toContain(
      "__TANSTACK_ROUTER_CACHE_DEBUG__"
    );
  });

  it("is kept in a development bundle", async () => {
    expect(await bundleEntry("development")).toContain(
      "__TANSTACK_ROUTER_CACHE_DEBUG__"
    );
  });
});
