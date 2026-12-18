// Streamable HTTP permits native MCP clients to omit Origin. Browser callers must be exact
// same-origin requests; release tiers additionally bind that origin to the configured public
// origin so an attacker-controlled Host header cannot turn DNS rebinding into "same origin".
export function isMcpOriginAllowed({ origin, fetchSite, requestOrigin, publicOrigin, releaseTier }) {
  if (!origin) return true
  if (fetchSite && String(fetchSite).toLowerCase() !== "same-origin") return false

  let parsed
  try { parsed = new URL(String(origin)) } catch { return false }
  if (!["http:", "https:"].includes(parsed.protocol) || parsed.origin !== origin) return false
  if (parsed.origin !== requestOrigin) return false
  if (releaseTier && parsed.origin !== publicOrigin) return false
  return true
}
