import test from "node:test";
import assert from "node:assert/strict";
import { _test, tokenLive } from "../server/admin.mjs";

const { applyChanges, normalise, DEFAULTS } = _test;
const CA = "0x1111111111111111111111111111111111111111";
const base = () => normalise({});

test("defaults are pre-launch with no token data", () => {
  const cfg = base();
  assert.equal(cfg.ca, "");
  assert.equal(cfg.flags.launched, false);
  assert.equal(tokenLive(cfg), false);
  assert.equal(Object.isFrozen(DEFAULTS), true);
});

test("launched cannot be switched on without a valid CA", () => {
  assert.throws(() => applyChanges(base(), { flags: { launched: true } }), /CA first/);
  assert.throws(() => applyChanges(base(), { ca: "0x123", flags: { launched: true } }), /40 hex/);
});

test("valid CA + launched turns the token UI on and leaves the input untouched", () => {
  const before = base();
  const next = applyChanges(before, { ca: CA, buyUrl: "https://pons.example/coin", flags: { launched: true } });
  assert.equal(tokenLive(next), true);
  assert.equal(next.buyUrl, "https://pons.example/coin");
  assert.equal(before.flags.launched, false);
  assert.ok(next.updatedAt);
});

test("buy URL must be https and credential-free; unknown flags are refused", () => {
  assert.throws(() => applyChanges(base(), { buyUrl: "http://pons.example" }), /https/);
  assert.throws(() => applyChanges(base(), { buyUrl: "https://a:b@pons.example" }), /credentials/);
  assert.throws(() => applyChanges(base(), { flags: { hacked: true } }), /unknown flag/);
  assert.throws(() => applyChanges(base(), ["x"]), /JSON object/);
});
