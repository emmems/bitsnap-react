const DIGITS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/**
 * The client names its order (`c_`), so that a payment whose answer is lost can be looked up, and the purchase it belongs to
 * (`pu_`). The server takes these prefixes with a ULID.
 */
export function newID(prefix: "c_" | "pu_"): string {
  let id = "";
  for (let time = Date.now(), at = 0; at < 10; at++, time = Math.floor(time / 32)) id = DIGITS[time % 32] + id;
  for (const byte of crypto.getRandomValues(new Uint8Array(16))) id += DIGITS[byte % 32];
  return prefix + id;
}
