// Static files are a closed release surface. The server must not publish a file merely because it
// appeared below public/: bind-mounted development trees and imperfect cleanup are not an
// authorization mechanism. Additions therefore require an intentional source change and test.
export const PUBLIC_ASSET_PATHS = Object.freeze([
  "/apple-touch-icon.png",
  "/brain-host.css",
  "/brain-host.js",
  "/brain-v7.js",
  "/docs.css",
  "/help.html",
  "/help.md",
  "/i18n.js",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable-512.png",
  "/idkit4.js",
  "/idkit_wasm_bg.wasm",
  "/index.html",
  "/index.md",
  "/jetbrains-mono.woff2",
  "/llms.txt",
  "/manifest.webmanifest",
  "/minikit.js",
  "/noosphere.js",
  "/og-card.png",
  "/orbitron-black.woff2",
  "/orbitron-bold.woff2",
  "/orbitron.woff2",
  "/play-models.json",
  "/privacy.html",
  "/privacy.md",
  "/qrcode.js",
  "/robots.txt",
  "/rundown.html",
  "/rundown.js",
  "/runner.py",
  "/sitemap.xml",
  "/styles/the-cartographer.json",
  "/styles/the-founder.json",
  "/styles/the-generalist.json",
  "/styles/the-judge.json",
  "/styles/the-lexicographer.json",
  "/sw.js",
  "/witness.css",
  "/witness.html",
  "/witness.js",
])

const PUBLIC_ASSET_SET = new Set(PUBLIC_ASSET_PATHS)
const PUBLIC_EXTENSIONS = new Set([
  ".css", ".html", ".js", ".json", ".md", ".png", ".py", ".txt", ".wasm", ".webmanifest",
  ".woff2", ".xml",
])
const PRIVATE_SEGMENTS = new Set(["backups", "keys", "node_modules", "secrets", "__pycache__"])
const PRIVATE_SUFFIX = /(?:\.bak|\.backup|\.db(?:-.*)?|\.key|\.log|\.map|\.old|\.orig|\.p12|\.pem|\.pfx|\.sqlite(?:-.*)?|\.tar|\.tgz|\.tmp|\.zip)$/i

export function isPublicAssetPath(value) {
  if (typeof value !== "string" || !value.startsWith("/") || value.includes("\\") || value.includes("\0")) return false
  const segments = value.slice(1).split("/")
  if (!segments.length || segments.some(segment => !segment || segment.startsWith(".") || PRIVATE_SEGMENTS.has(segment.toLowerCase()))) return false
  const basename = segments.at(-1).toLowerCase()
  if (basename === ".env" || basename.startsWith(".env.") || PRIVATE_SUFFIX.test(basename)) return false
  const dot = basename.lastIndexOf(".")
  if (dot < 0 || !PUBLIC_EXTENSIONS.has(basename.slice(dot))) return false
  return PUBLIC_ASSET_SET.has(value)
}
