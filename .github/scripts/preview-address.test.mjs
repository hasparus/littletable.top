import assert from "node:assert/strict";
import test from "node:test";

import { chooseAddress, POOL } from "./preview-address.mjs";

const domain = "staging.example.com";
const attach = (address, service) => ({ hostname: `${address}.${domain}`, service });
const preview = { domain, worker: "littletable-pr-7" };

test("a redeployed preview keeps its address when an earlier one is free", () => {
  assert.equal(chooseAddress([attach("yellow", "littletable-pr-7")], preview), "yellow");
});

test("a new preview takes an address that no other preview has", () => {
  const attached = [
    attach("red", "littletable-pr-4"),
    attach("yellow", "littletable-pr-5"),
    { hostname: domain, service: "littletable-staging" },
    { hostname: "orange.mcp.staging.example.com", service: "littletable-mcp-pr-9" },
  ];
  assert.equal(chooseAddress(attached, preview), "orange");
});

test("a full pool refuses a new preview and names the pull requests that use it", () => {
  const attached = POOL.map((address, at) => attach(address, `littletable-pr-${at + 20}`));
  assert.throws(() => chooseAddress(attached, preview), /light-violet: littletable-pr-31/u);
});
