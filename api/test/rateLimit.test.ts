import { describe, expect, it } from "vitest";
import { clientNetwork, consume, MemoryCounter, RateLimitError } from "../src/rateLimit";

describe("clientNetwork", () => {
  it.each([
    ["203.0.113.7", "203.0.113.7"],
    ["203.0.113.7:51234", "203.0.113.7"],
    ["203.0.113.7, 10.0.0.1", "203.0.113.7"],
    ["[2001:db8:85a3::8a2e:370:7334]:443", "2001:db8:85a3:0::/64"],
    ["2001:db8:85a3:0000:1111:8a2e:370:7334", "2001:db8:85a3:0::/64"],
    ["2001:db8::1", "2001:db8:0:0::/64"],
    ["", "unknown"],
  ])("%s -> %s", (header, expected) => {
    expect(clientNetwork(header)).toBe(expected);
  });

  it("treats a missing header as unknown", () => {
    expect(clientNetwork(null)).toBe("unknown");
  });
});

describe("consume", () => {
  it("allows up to the maximum per window", async () => {
    const counter = new MemoryCounter();
    const limit = [{ name: "t", max: 2, windowSeconds: 3600 }];
    await consume(counter, "a", limit);
    await consume(counter, "a", limit);
    await expect(consume(counter, "a", limit)).rejects.toBeInstanceOf(RateLimitError);
    await consume(counter, "b", limit);
  });
});
