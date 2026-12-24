import { generatePrivateKey } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { registerSecret, redact } from "../lib/env.js";

/** The shapes in which an auditor got a secret past `redact` (P7-F). Invented values only. */
const token = "k7f3a9c2e4b1d8f6a0c5e9b3d7f1a2c4e69Z";
const sub = "s4b8d2f6a1c3e5b7d9f01";
const query = "q9e7c5a3b1d8f6e4c2a0b9d7";
const PATH = `https://bsc-testnet.node-co.io/v2/${token}`;
const SUB = `https://${sub}.bsc-testnet.node-co.pro/`;
const QUERY = `https://rpc.other-co.io/bsc?apikey=${query}`;
const key = generatePrivateKey();
for (const s of [PATH, SUB, QUERY, key]) registerSecret(s);

describe("no part of a secret passes redact", () => {
  it.each([
    ["the whole URL", PATH, token],
    ["the token alone, as a provider names it", `Unauthorized: API key ${token} is not active`, token],
    ["the token in another path", `/v3/${token}`, token],
    ["the URL with escaped slashes", PATH.replaceAll("/", "\\/"), token],
    ["the URL with percent signs", encodeURIComponent(PATH), token],
    ["the URL in capitals", PATH.toUpperCase(), token.toUpperCase()],
    ["a token in the host name", `getaddrinfo ENOTFOUND ${new URL(SUB).host}`, sub],
    ["that token alone", `unknown endpoint ${sub}`, sub],
    ["a token in the query", `apikey ${query} is over its limit`, query],
    ["a key without 0x", `bad key ${key.slice(2)}`, key.slice(2)],
    ["a key in capitals", key.toUpperCase(), key.slice(2).toUpperCase()],
  ])("%s", (_what, text, secret) => {
    expect(redact(text).includes(secret), "the secret is still there").toBe(false); // the message must not repeat it
  });
  it("leaves ordinary text alone", () => {
    const text = "bsc-testnet returned block 150230535 for 0x967b16e95e3426A8cAC01555Ef06DA8090e99777";
    expect(redact(text)).toBe(text);
  });
});
