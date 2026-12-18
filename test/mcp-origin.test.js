import assert from "node:assert/strict"
import test from "node:test"
import { isMcpOriginAllowed } from "../mcp-origin.js"

const releaseRequest = (overrides = {}) => ({
  origin: "https://systema.example",
  fetchSite: "same-origin",
  requestOrigin: "https://systema.example",
  publicOrigin: "https://systema.example",
  releaseTier: true,
  ...overrides,
})

test("native MCP clients may omit Origin", () => {
  assert.equal(isMcpOriginAllowed(releaseRequest({ origin: undefined, fetchSite: undefined })), true)
})

test("release browser MCP is bound to the configured canonical origin", () => {
  assert.equal(isMcpOriginAllowed(releaseRequest()), true)
  assert.equal(isMcpOriginAllowed(releaseRequest({ origin: "https://foreign.example" })), false)
  assert.equal(isMcpOriginAllowed(releaseRequest({ fetchSite: "cross-site" })), false)
})

test("matching attacker Host and Origin cannot satisfy a release policy", () => {
  assert.equal(isMcpOriginAllowed(releaseRequest({
    origin: "https://attacker.example",
    requestOrigin: "https://attacker.example",
  })), false)
})

test("local rehearsal permits its exact current origin but rejects malformed origins", () => {
  assert.equal(isMcpOriginAllowed(releaseRequest({
    origin: "http://127.0.0.1:3011",
    requestOrigin: "http://127.0.0.1:3011",
    releaseTier: false,
  })), true)
  for (const origin of ["null", "https://systema.example/path", "not an origin"]) {
    assert.equal(isMcpOriginAllowed(releaseRequest({ origin })), false)
  }
})
