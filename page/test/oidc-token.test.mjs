// tokenVerifier() against a local issuer: valid, expired, foreign audience, foreign key, tampered.
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import http from "node:http";
import { after, before, test } from "node:test";
import { protocolToken, tokenVerifier, TOKEN_PROTOCOL } from "../oidc-token.mjs";

const CLIENT_ID = "kakurai";
const issuerKey = generateKeyPairSync("rsa", { modulusLength: 2048 });
const foreignKey = generateKeyPairSync("rsa", { modulusLength: 2048 });
let server, issuer, valid;

function jwt(claims, { key = issuerKey.privateKey, kid = "k1" } = {}) {
  const part = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const body = `${part({ alg: "RS256", kid })}.${part(claims)}`;
  return `${body}.${sign("sha256", Buffer.from(body), key).toString("base64url")}`;
}

const now = () => Math.floor(Date.now() / 1000);
const claims = (extra = {}) => ({ iss: issuer, aud: CLIENT_ID, exp: now() + 300, ...extra });

before(async () => {
  server = http.createServer((req, res) => {
    const body = req.url.endsWith("/.well-known/openid-configuration")
      ? { issuer, jwks_uri: `${issuer}jwks/` }
      : { keys: [{ ...issuerKey.publicKey.export({ format: "jwk" }), kid: "k1" }] };
    res.end(JSON.stringify(body));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  issuer = `http://127.0.0.1:${server.address().port}/application/o/kakurai/`;
  valid = tokenVerifier({ issuer, clientId: CLIENT_ID });
});
after(() => server.close());

test("accepts a token of the issuer for the client", async () => {
  assert.equal(await valid(jwt(claims())), true);
  assert.equal(await valid(jwt(claims({ aud: ["other", CLIENT_ID] }))), true);
});

test("refuses expired, foreign, unsigned and tampered tokens", async () => {
  assert.equal(await valid(jwt(claims({ exp: now() - 120 }))), false);
  assert.equal(await valid(jwt(claims({ aud: "other" }))), false);
  assert.equal(await valid(jwt(claims({ iss: "https://evil.example/" }))), false);
  assert.equal(await valid(jwt(claims(), { key: foreignKey.privateKey })), false);
  assert.equal(await valid(jwt(claims(), { kid: "unknown" })), false);
  const [h, , s] = jwt(claims()).split(".");
  const forged = Buffer.from(JSON.stringify(claims({ aud: CLIENT_ID, sub: "admin" }))).toString("base64url");
  assert.equal(await valid(`${h}.${forged}.${s}`), false);
  assert.equal(await valid("not-a-jwt"), false);
});

test("reads the token from the subprotocol header", () => {
  assert.equal(protocolToken(`${TOKEN_PROTOCOL}, abc.def.ghi`), "abc.def.ghi");
  assert.equal(protocolToken("wisp"), "");
  assert.equal(protocolToken(undefined), "");
});
