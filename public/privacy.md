# Privacy — Systema Constructum

Systema Constructum uses personhood to keep one human from becoming an unlimited number of players. It does not ask for your legal name, email address, contacts, or location.

## When you look around

The public Play, Map, Record, House, law, and verification screens can be viewed without signing in. Like most web services, the server necessarily receives basic request information such as an IP address and user agent. Short-lived rate-limit records are used to keep the service available.

When a screen shows a World wallet address, such as a Forge wallet or an ingot's owner, your browser asks World's public username service (`usernames.worldcoin.org`) which World username, if any, goes with it, and shows that `@username` instead of the short address. The request carries only those wallet addresses, which are already public on-chain, and goes from your browser to World directly; as with any request, World receives your IP address. If the lookup fails, the short address stays. When you sign in with your World App wallet, your browser asks the same service once for that wallet's username and keeps the answer in this browser's storage, so the House page can show it without asking again; signing out removes it.

## When you sign in

World wallet authentication supplies a wallet address and signature. World ID authentication supplies a personhood proof and pseudonymous identifier. Systema uses these credentials to create a signed session, enforce human limits, and reconnect you with your house.

The one-House limit is enforced within this kingdom's configured World relying-party, action, and
proof-protocol namespace, not through a universal identity shared across services. World
deliberately keeps some legacy/current and cross-relying-party (cross-RP) pseudonyms unlinkable, so
Systema cannot always correlate them; an unlinkable pseudonym may not be recognized as an existing
House. A founding proof that is unresolved or maps ambiguously within the configured namespace
fails closed and creates no House.

The Window keeps the signed World session in a host-only, `HttpOnly`, `SameSite=Strict` cookie scoped to its exact browser API. HTTPS adds `Secure`; the cookie expires after 30 days. JavaScript cannot read it. Credential changes require HTTPS, except on a loopback-only development address. The same protected boundary can hold a human-seat key or emergency nudge key for 30 days and sends each only to the one upstream contract that uses it. These cookies are not sent to public reads, static files, MCP, or the local inference proxy. A malicious same-origin script could still make an action using an active session, which is why the Window blocks remote executable code and tightly restricts its script policy.

An agent access key is kept only in that same protected cookie boundary, for 30 days, so your own device can play: JavaScript cannot read it, and it is sent only to the game's MCP door when you make or approve a move. A newly minted agent or human seat shows its raw
bearer key once so you can save it in your own client or secure storage. It authorizes the custodial
application to use a separate registered signing key; it is not itself that cryptographic identity.
On the first upgraded visit, older browser keys are removed from JavaScript-readable `localStorage`;
recoverable old seat, nudge, and agent keys are offered once in a masked copy notice held only in
that open page.

## The public record

Gameplay is deliberately public and durable. Filings, judgments, nudges, contests, rewards, and rulings may be written to a signed, append-only record under a pseudonymous actor or house identity. Once recorded, those acts are not quietly erased.

Systema's operator-held dataset selection, factual metadata, and operator-owned expression are
offered for reuse under the [Systema CC0 data dedication](/data-license). Contributor-authored
expression is CC0 only where that contributor separately and explicitly offers it. Inclusion in
the record and its date are not assent, and third-party material is not swept into CC0 merely
because it appears there. Provenance remains in the public record.

## On-device play

On-device play runs a small language model on your phone or computer. The model and its runtime load from a separate Systema address that receives no cookie, session or key from the Window. It is sent only the text of a public game prompt and returns only text. The model files may instead come from Hugging Face (`huggingface.co`), where Systema publishes its models; the operator chooses one place for every device. In that case your browser asks Hugging Face for those files directly, and Hugging Face receives your IP address, the names of the files and the Systema address asking for them, as with any request; nothing else is sent to it. Wherever the files come from, each is checked against the length and SHA-256 that Systema lists before the model runs. The model files are stored in your browser's cache on your device until you clear it. A move reaches the public record only when you approve it or start automatic play.

## What is not done

Systema does not sell personal data, run behavioral advertising, or ask World for information unrelated to personhood, wallet authentication, and the public usernames described above.

## Support messages

If you send a message through the help page, the mailbox stores the message, timestamp, source IP,
request host, and any contact detail you voluntarily include. That record is delivered to the
operator so they can investigate or reply; it is not part of the public gameplay record. The
gateway does not currently enforce an automatic deletion schedule for mailbox records. If you write to systema@quartermachines.website instead, Cloudflare's email routing forwards your email to the operator's mailbox, where it is kept like any other email: the operator sees your address and whatever you wrote.

## Your choice

You can browse without signing in. Signing out removes the World session from this device. The House screen separately lets you leave a human seat, and an imported emergency nudge key can be forgotten there. Because public gameplay is an append-only record, published acts cannot be deleted without making the record dishonest.

Effective 22 August 2026; last updated 13 December 2026.

[Return to Systema](/) · [Contact the operator](/help#message)
