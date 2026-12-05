// Access tokens of the page's OIDC login, checked by the relay before a Wisp upgrade: a JWT signed by
// a key of the issuer's JWKS (RS256 or ES256), issued by `issuer` for `clientId`, not expired. The
// browser sends it as the second WebSocket subprotocol after TOKEN_PROTOCOL (it cannot set headers).
import { createPublicKey, verify } from "node:crypto";

export const TOKEN_PROTOCOL = "kakurai.bearer";

const DISCOVERY_PATH = "/.well-known/openid-configuration";
const JWKS_TTL_MS = 60 * 60 * 1000;
/** An unknown key id refetches the JWKS at most this often. */
const JWKS_REFETCH_MS = 60 * 1000;
const CLOCK_SKEW_S = 30;
const ALGORITHMS = {
  RS256: { hash: "sha256" },
  ES256: { hash: "sha256", dsaEncoding: "ieee-p1363" },
};

/** The token in a `Sec-WebSocket-Protocol` header, or "" without one. */
export function protocolToken(header) {
  const [marker, token] = String(header ?? "").split(",").map((s) => s.trim());
  return marker === TOKEN_PROTOCOL && token ? token : "";
}

/** A function that resolves whether a token is valid for `issuer` and `clientId`. */
export function tokenVerifier({ issuer, clientId }) {
  let keys = new Map();
  let fetchedAt = -Infinity;

  async function refetch() {
    fetchedAt = Date.now();
    const config = await (await fetch(issuer.replace(/\/$/, "") + DISCOVERY_PATH)).json();
    const set = await (await fetch(config.jwks_uri)).json();
    keys = new Map(set.keys.filter((k) => k.kid).map((k) => [k.kid, createPublicKey({ key: k, format: "jwk" })]));
  }

  async function key(kid) {
    const age = Date.now() - fetchedAt;
    if (age > JWKS_TTL_MS || (!keys.has(kid) && age > JWKS_REFETCH_MS)) await refetch();
    return keys.get(kid);
  }

  return async function valid(token) {
    try {
      const [h, p, s] = token.split(".");
      if (!h || !p || !s) return false;
      const header = JSON.parse(Buffer.from(h, "base64url"));
      const alg = ALGORITHMS[header.alg];
      const k = alg && (await key(header.kid));
      if (!k) return false;
      const { hash, ...opts } = alg;
      if (!verify(hash, Buffer.from(`${h}.${p}`), { key: k, ...opts }, Buffer.from(s, "base64url"))) return false;
      const claims = JSON.parse(Buffer.from(p, "base64url"));
      const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
      return claims.iss === issuer && audience.includes(clientId) &&
        typeof claims.exp === "number" && claims.exp + CLOCK_SKEW_S > Date.now() / 1000;
    } catch {
      return false;
    }
  };
}
