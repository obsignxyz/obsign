import test from "node:test";
import assert from "node:assert/strict";
import { decide, gapBps } from "../server/keeper.mjs";

const owner = "0x00000000000000000000000000000000000a11ce";
const order = { id: 1, owner, expiry: 2000, status: "open" };
const terms = { owner, expiry: 2000, amountIn: 100n, minOut: 50n };
const base = { order, opened: { terms }, now: 1000, balance: 100n, quote: { net: 50n, partial: false } };

test("fills when the live net output meets the sealed minimum exactly", () => assert.equal(decide(base).action, "fill"));
test("holds one unit below the limit", () => assert.equal(decide({ ...base, quote: { net: 49n, partial: false } }).action, "hold"));
test("skips orders that are not open", () => assert.equal(decide({ ...base, order: { ...order, status: "filled" } }).action, "skip"));
test("skips a seal it cannot open", () => assert.match(decide({ ...base, opened: { error: "x" } }).reason, /cannot open/));
test("skips when sealed owner differs from the on-chain owner", () => assert.equal(decide({ ...base, opened: { terms: { ...terms, owner: "0x0000000000000000000000000000000000000bad" } } }).action, "skip"));
test("skips when sealed expiry differs", () => assert.equal(decide({ ...base, opened: { terms: { ...terms, expiry: 1999 } } }).action, "skip"));
test("skips expired", () => assert.equal(decide({ ...base, now: 2001 }).reason, "expired"));
test("waits on short balance (owner withdrew)", () => assert.equal(decide({ ...base, balance: 99n }).action, "wait"));
test("waits on a thin pool", () => assert.equal(decide({ ...base, quote: { net: 99n, partial: true } }).action, "wait"));
test("waits without a quote", () => assert.equal(decide({ ...base, quote: null }).action, "wait"));
test("gap in bps", () => { assert.equal(gapBps(95n, 100n), 500); assert.equal(gapBps(101n, 100n), -100); });
