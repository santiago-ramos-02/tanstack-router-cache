import type { RouteMatch } from "@tanstack/react-router";
import { describe, expect, test } from "vitest";

import { presentRouterMatches } from "../src/components/route-cache-manager";

const match: RouteMatch<
  string,
  string,
  unknown,
  unknown,
  unknown,
  unknown,
  unknown
> = {
  _strictParams: {},
  _strictSearch: {},
  abortController: new AbortController(),
  cause: "enter",
  context: {},
  error: undefined,
  fullPath: "/",
  id: "root",
  index: 0,
  invalid: false,
  isFetching: false,
  loaderDeps: {},
  params: {},
  paramsError: undefined,
  pathname: "/",
  preload: false,
  routeId: "root",
  search: {},
  searchError: undefined,
  staticData: {},
  status: "success",
  updatedAt: 0,
};

describe("presentRouterMatches", () => {
  test("keeps the identity of a list with every match", () => {
    const matches = [match];

    expect(presentRouterMatches(matches)).toBe(matches);
  });

  test("drops the empty slot of a route that is leaving", () => {
    expect(presentRouterMatches([undefined, match])).toEqual([match]);
  });
});
