import assert from "node:assert/strict";
import test from "node:test";
import {
  ASIDE_HANDLE_WIDTH,
  DEFAULT_ASIDE_WIDTH,
  MIN_ASIDE_WIDTH,
  MIN_BODY_WIDTH,
  clampAsideWidth,
  parseAsideWidth,
} from "./aside-width.ts";

test("parseAsideWidth reads a rounded number and falls back otherwise", () => {
  assert.equal(parseAsideWidth(null), DEFAULT_ASIDE_WIDTH);
  assert.equal(parseAsideWidth(""), DEFAULT_ASIDE_WIDTH);
  assert.equal(parseAsideWidth("  "), DEFAULT_ASIDE_WIDTH);
  assert.equal(parseAsideWidth("nope"), DEFAULT_ASIDE_WIDTH);
  assert.equal(parseAsideWidth("380.4"), 380);
  assert.equal(parseAsideWidth("420"), 420);
});

test("clampAsideWidth keeps the body minimum when the workspace is wide enough", () => {
  const workspace = MIN_BODY_WIDTH + MIN_ASIDE_WIDTH + ASIDE_HANDLE_WIDTH + 200;
  assert.equal(clampAsideWidth(MIN_ASIDE_WIDTH - 40, workspace), MIN_ASIDE_WIDTH);
  assert.equal(
    clampAsideWidth(MIN_ASIDE_WIDTH + 100, workspace),
    MIN_ASIDE_WIDTH + 100,
  );
  assert.equal(
    clampAsideWidth(workspace, workspace),
    workspace - MIN_BODY_WIDTH - ASIDE_HANDLE_WIDTH,
  );
});

test("clampAsideWidth lets the aside shrink when both minima do not fit", () => {
  const workspace = MIN_BODY_WIDTH + ASIDE_HANDLE_WIDTH + 120;
  assert.equal(clampAsideWidth(MIN_ASIDE_WIDTH, workspace), 120);
  assert.equal(clampAsideWidth(40, workspace), 120);
});

test("clampAsideWidth leaves the preferred width alone when the workspace is unknown", () => {
  assert.equal(clampAsideWidth(400, 0), 400);
  assert.equal(clampAsideWidth(200, 0), MIN_ASIDE_WIDTH);
});
