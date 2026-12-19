import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buyErrorFromResponse, parseBuyError } from "./buy-error.ts";
import { comingSoonUrlOf, trustedComingSoonUrl } from "./coming-soon.ts";

const PROJECT = "tstProj123";
const SOON = `https://bitsnap.pl/payment/unavailable/${PROJECT}?reason=soon&product=var1`;
const context = { projectID: PROJECT, productId: "var1", host: "https://sklep.example.pl" };

describe("trustedComingSoonUrl", () => {
  it("accepts this shop's page on bitsnap.pl, also when requests go through a shop domain", () => {
    assert.equal(trustedComingSoonUrl(SOON, context), SOON);
    const noProduct = `https://bitsnap.pl/payment/unavailable/${PROJECT}?reason=soon`;
    assert.equal(trustedComingSoonUrl(noProduct, context), noProduct);
  });

  it("accepts the configured host's origin (a self-hosted or local backend)", () => {
    const url = `http://localhost:4321/payment/unavailable/${PROJECT}?reason=soon&product=var1`;
    assert.equal(
      trustedComingSoonUrl(url, { ...context, host: "http://localhost:4321" }),
      url,
    );
  });

  const forged: Array<[string, string]> = [
    ["another host", `https://evil.example/payment/unavailable/${PROJECT}?reason=soon&product=var1`],
    ["a look-alike host", `https://bitsnap.pl.evil.example/payment/unavailable/${PROJECT}?reason=soon`],
    ["plain http on bitsnap.pl", `http://bitsnap.pl/payment/unavailable/${PROJECT}?reason=soon`],
    ["another port", `https://bitsnap.pl:8443/payment/unavailable/${PROJECT}?reason=soon`],
    ["user info", `https://user:pw@bitsnap.pl/payment/unavailable/${PROJECT}?reason=soon`],
    ["another shop", "https://bitsnap.pl/payment/unavailable/otherProj?reason=soon&product=var1"],
    ["another product", `https://bitsnap.pl/payment/unavailable/${PROJECT}?reason=soon&product=var9`],
    ["two products", `https://bitsnap.pl/payment/unavailable/${PROJECT}?reason=soon&product=var1&product=var1`],
    ["another reason", `https://bitsnap.pl/payment/unavailable/${PROJECT}?reason=gone`],
    ["no reason", `https://bitsnap.pl/payment/unavailable/${PROJECT}?product=var1`],
    ["two reasons", `https://bitsnap.pl/payment/unavailable/${PROJECT}?reason=soon&reason=soon`],
    ["an extra parameter", `https://bitsnap.pl/payment/unavailable/${PROJECT}?reason=soon&next=https://evil.example`],
    ["a fragment", `https://bitsnap.pl/payment/unavailable/${PROJECT}?reason=soon#x`],
    ["another path", `https://bitsnap.pl/payment/unavailable/${PROJECT}/x?reason=soon`],
    ["a path that walks out", `https://bitsnap.pl/payment/unavailable/${PROJECT}/../../login?reason=soon`],
    ["a relative path", `/payment/unavailable/${PROJECT}?reason=soon`],
    ["a protocol-relative URL", `//evil.example/payment/unavailable/${PROJECT}?reason=soon`],
    ["javascript:", "javascript:alert(1)"],
    ["data:", "data:text/html,<script>alert(1)</script>"],
    ["an empty string", ""],
  ];
  for (const [name, url] of forged) {
    it(`rejects ${name}`, () => {
      assert.equal(trustedComingSoonUrl(url, context), undefined);
    });
  }

  it("rejects a product parameter when the request named no product, and non-strings", () => {
    assert.equal(trustedComingSoonUrl(SOON, { projectID: PROJECT }), undefined);
    assert.equal(trustedComingSoonUrl(42, context), undefined);
    assert.equal(trustedComingSoonUrl({ href: SOON }, context), undefined);
  });
});

describe("the buy error keeps only a trusted page", () => {
  const body = (extra: Record<string, unknown>) =>
    JSON.stringify({ success: false, code: "no-payment-gateway", error: "Brak bramki", ...extra });

  it("parseBuyError reads comingSoonUrl only for no-payment-gateway", () => {
    assert.equal(parseBuyError(body({ comingSoonUrl: SOON })).comingSoonUrl, SOON);
    assert.equal(
      parseBuyError(
        JSON.stringify({ success: false, code: "gateway-not-configured", error: "x", comingSoonUrl: SOON }),
      ).comingSoonUrl,
      undefined,
    );
    assert.equal(parseBuyError(body({ comingSoonUrl: 7 })).comingSoonUrl, undefined);
  });

  it("buyErrorFromResponse puts a trusted page in data, and keeps the old shape otherwise", () => {
    const trusted = buyErrorFromResponse(400, body({ comingSoonUrl: SOON }), context);
    assert.deepEqual(trusted.data, { message: "Brak bramki", comingSoonUrl: SOON });
    assert.equal(comingSoonUrlOf(trusted), SOON);

    const forgedErr = buyErrorFromResponse(
      400,
      body({ comingSoonUrl: "https://evil.example/payment/unavailable/tstProj123?reason=soon" }),
      context,
    );
    assert.deepEqual(forgedErr.data, { message: "Brak bramki" });
    assert.equal(comingSoonUrlOf(forgedErr), undefined);

    // Without a context (createCheckout, other callers) nothing is kept.
    assert.deepEqual(buyErrorFromResponse(400, body({ comingSoonUrl: SOON })).data, {
      message: "Brak bramki",
    });
    // An older backend: no address.
    assert.deepEqual(buyErrorFromResponse(400, body({}), context).data, { message: "Brak bramki" });
  });

  it("comingSoonUrlOf ignores other codes", () => {
    assert.equal(
      comingSoonUrlOf({ error: "gateway-not-configured", data: { comingSoonUrl: SOON } }),
      undefined,
    );
    assert.equal(comingSoonUrlOf({ error: "no-payment-gateway", data: null }), undefined);
  });
});
