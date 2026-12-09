/**
 * Integration test against a real Cosmos DB (the local emulator).
 * Runs only when COSMOS_ENDPOINT is set, e.g.:
 *   docker compose up -d cosmos
 *   COSMOS_ENDPOINT=http://localhost:8081 npm test
 */
import { beforeAll, describe, expect, it } from "vitest";
import { addParticipant, createEvent } from "../src/domain";
import { CosmosClient } from "@azure/cosmos";
import { CosmosCounter } from "../src/rateLimit";
import { CosmosEventStore } from "../src/store";

const endpoint = process.env.COSMOS_ENDPOINT;
const EMULATOR_KEY = "C2y6yDjf5/R+ob0N8A7Cgv30VRDJIWEHLM+4QDU5DE2nQ9nDuVTqobD4b8mGGyPMbIZnqyMsEcaGQy67XIw/Jw==";

describe.skipIf(!endpoint)("CosmosEventStore", () => {
  let store: CosmosEventStore;
  beforeAll(() => {
    store = new CosmosEventStore({
      endpoint: endpoint!,
      key: process.env.COSMOS_KEY ?? EMULATOR_KEY,
      database: "massikassi-test",
      container: "events",
      createIfMissing: true,
    });
  });

  it("creates, reads and updates one document per event", async () => {
    const created = await store.create(createEvent({ name: "Test", creatorName: "A" }));
    expect(await store.get(created.id)).toEqual(created);
    expect(await store.get("doesnotexist0000000000")).toBeUndefined();

    const updated = await store.update(created.id, (e) => addParticipant(e, { name: "B" }));
    expect(updated.participants.map((p) => p.name)).toEqual(["A", "B"]);
    expect(Object.keys(updated)).not.toContain("_etag");
  });

  it("does not lose concurrent updates", async () => {
    const created = await store.create(createEvent({ name: "Race", creatorName: "A" }));
    const names = Array.from({ length: 8 }, (_, i) => `P${i}`);
    await Promise.all(names.map((name) => store.update(created.id, (e) => addParticipant(e, { name }))));
    const final = await store.get(created.id);
    expect(final!.participants.map((p) => p.name).sort()).toEqual(["A", ...names].sort());
  });

  it("counts rate limit hits atomically across parallel requests", async () => {
    const counter = new CosmosCounter(
      new CosmosClient({ endpoint: endpoint!, key: process.env.COSMOS_KEY ?? EMULATOR_KEY }),
      "massikassi-test",
      true,
    );
    const key = `test:${Date.now()}:${Math.random()}`;
    const counts = await Promise.all(Array.from({ length: 10 }, () => counter.hit(key, 3600)));
    expect([...counts].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });
});
