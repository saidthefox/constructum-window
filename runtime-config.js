import { posix } from "node:path"

const RELEASE_TIERS = new Set(["production", "staging"])
const BOOLEAN_FLAGS = ["PUBLIC_INDEXABLE", "AGENT_DOOR", "HUMAN_SEAL_DOOR", "FORGE_DOOR"]

function required(env, name) {
  const value = String(env[name] || "").trim()
  if (!value) throw new Error(`${name} is required in a release environment`)
  return value
}

function exactOrigin(value, name, { https = false } = {}) {
  let url
  try { url = new URL(value) } catch { throw new Error(`${name} must be an absolute HTTP(S) origin`) }
  if (!(["http:", "https:"].includes(url.protocol)) || (https && url.protocol !== "https:")) {
    throw new Error(`${name} must use ${https ? "HTTPS" : "HTTP(S)"}`)
  }
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash || url.origin !== value) {
    throw new Error(`${name} must be a credential-free origin without a path, query, fragment, or trailing slash`)
  }
  return url
}

function absolutePrivatePath(value, name) {
  if (!posix.isAbsolute(value) || value === "/" || value.includes("\0") ||
      value.includes("\\") || posix.normalize(value) !== value) {
    throw new Error(`${name} must be a normalized absolute non-root path`)
  }
}

export function validateRuntimeConfig(env = process.env) {
  const tier = String(env.SYSTEMA_ENVIRONMENT || "").trim()
  if (!tier) {
    if (env.NODE_ENV === "production") {
      throw new Error("SYSTEMA_ENVIRONMENT is required in a production image")
    }
    return { tier: "local" }
  }
  if (!RELEASE_TIERS.has(tier)) throw new Error("SYSTEMA_ENVIRONMENT must be production or staging")

  for (const name of BOOLEAN_FLAGS) {
    if (env[name] !== undefined && env[name] !== "0" && env[name] !== "1") {
      throw new Error(`${name} must be exactly 0 or 1`)
    }
  }

  const port = String(env.PORT || "3011")
  if (!/^[1-9][0-9]{0,4}$/.test(port) || Number(port) > 65535) {
    throw new Error("PORT must be an integer from 1 through 65535")
  }
  const statusTtl = String(env.STATUS_TTL_MS || "10000")
  if (!/^(0|[1-9][0-9]{0,7})$/.test(statusTtl)) {
    throw new Error("STATUS_TTL_MS must be an integer from 0 through 99999999")
  }

  const publicOrigin = exactOrigin(required(env, "PUBLIC_ORIGIN"), "PUBLIC_ORIGIN", { https: true })
  for (const name of ["SYSTEMA_APP", "SYSTEMA_CHAIN", "MCP_UPSTREAM"]) {
    exactOrigin(required(env, name), name)
  }

  const witnessHost = required(env, "WITNESS_HOST").toLowerCase()
  if (witnessHost !== env.WITNESS_HOST || !/^(?=.{1,253}$)(?![-.])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(witnessHost)) {
    throw new Error("WITNESS_HOST must be one lowercase DNS hostname")
  }
  if (witnessHost === publicOrigin.hostname.toLowerCase()) {
    throw new Error("WITNESS_HOST must be distinct from the public application host")
  }

  absolutePrivatePath(required(env, "LOG_PUBLIC_DIR"), "LOG_PUBLIC_DIR")
  absolutePrivatePath(required(env, "WITNESS_PUBLIC_DIR"), "WITNESS_PUBLIC_DIR")
  absolutePrivatePath(String(env.MESSAGES_PATH || "/messages/messages.jsonl"), "MESSAGES_PATH")

  if (env.BRAIN_ORIGIN) {
    const brainOrigin = exactOrigin(String(env.BRAIN_ORIGIN).trim(), "BRAIN_ORIGIN", { https: true })
    if (brainOrigin.hostname.toLowerCase() === publicOrigin.hostname.toLowerCase() || brainOrigin.hostname.toLowerCase() === witnessHost) {
      throw new Error("BRAIN_ORIGIN must be a host of its own, distinct from the public application and witness hosts")
    }
  }
  if (env.BRAIN_UPSTREAM) throw new Error("BRAIN_UPSTREAM is local-tooling only and forbidden in a release environment")
  if (env.AGENT_DOOR === "1") throw new Error("AGENT_DOOR is forbidden in a public release environment")
  if (env.PUBLIC_INDEXABLE !== "0") {
    throw new Error("public release tiers require PUBLIC_INDEXABLE=0; canonical hosts are recognized explicitly")
  }

  return { tier, publicOrigin: publicOrigin.origin }
}
