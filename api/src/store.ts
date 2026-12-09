import { CosmosClient, type Container } from "@azure/cosmos";
import { LIMITS, type MassikassiEvent } from "../../shared/src/event";
import { HttpError } from "./domain";
import { CosmosCounter, MemoryCounter, type Counter } from "./rateLimit";

export interface EventStore {
  get(code: string): Promise<MassikassiEvent | undefined>;
  create(event: MassikassiEvent): Promise<MassikassiEvent>;
  /** Read, change and write back one event, retrying if someone else wrote it in between. */
  update(code: string, change: (event: MassikassiEvent) => MassikassiEvent): Promise<MassikassiEvent>;
}

const notFound = () => new HttpError(404, "Event not found");

/** Refuses a change that would make the event's document too big for Cosmos DB. */
export function ensureFits(event: MassikassiEvent, maxBytes: number = LIMITS.maxEventBytes) {
  if (Buffer.byteLength(JSON.stringify(event)) > maxBytes) {
    throw new HttpError(409, "This event is full and can't take more expenses. Start a new event to keep going.");
  }
}
const MAX_RETRIES = 10;
const pause = (attempt: number) => new Promise((r) => setTimeout(r, Math.random() * 25 * (attempt + 1)));

/** Keeps events in process memory. For tests and for trying the app without Docker. */
export class MemoryEventStore implements EventStore {
  private events = new Map<string, MassikassiEvent>();

  constructor(private maxBytes: number = LIMITS.maxEventBytes) {}

  async get(code: string) {
    const event = this.events.get(code);
    return event && structuredClone(event);
  }

  async create(event: MassikassiEvent) {
    if (this.events.has(event.id)) throw new HttpError(409, "Event already exists");
    this.events.set(event.id, structuredClone(event));
    return structuredClone(event);
  }

  async update(code: string, change: (event: MassikassiEvent) => MassikassiEvent) {
    const current = await this.get(code);
    if (!current) throw notFound();
    const next = change(current);
    ensureFits(next, this.maxBytes);
    this.events.set(code, structuredClone(next));
    return structuredClone(next);
  }
}

type CosmosDoc = MassikassiEvent & { type: "event"; schemaVersion: 1; _etag?: string };

function strip(doc: CosmosDoc): MassikassiEvent {
  const { id, name, createdBy, created, participants, payments, log } = doc;
  return { id, name, createdBy, created, participants, payments, ...(log ? { log } : {}) };
}

/** One document per event, partitioned by the event code (/id). */
export class CosmosEventStore implements EventStore {
  private client: CosmosClient;
  private containerPromise?: Promise<Container>;

  constructor(
    private options: { endpoint: string; key: string; database: string; container: string; createIfMissing: boolean },
    client?: CosmosClient,
  ) {
    this.client = client ?? new CosmosClient({ endpoint: options.endpoint, key: options.key });
  }

  private get ready(): Promise<Container> {
    if (!this.containerPromise) {
      this.containerPromise = this.connect();
      // Let a failed start be retried on the next request instead of failing forever.
      this.containerPromise.catch(() => (this.containerPromise = undefined));
    }
    return this.containerPromise;
  }

  private async connect(): Promise<Container> {
    const { client, options } = this;
    if (!options.createIfMissing) return client.database(options.database).container(options.container);
    const { database } = await client.databases.createIfNotExists({ id: options.database });
    const { container } = await database.containers.createIfNotExists({
      id: options.container,
      partitionKey: { paths: ["/id"] },
    });
    return container;
  }

  private async read(code: string): Promise<CosmosDoc | undefined> {
    const container = await this.ready;
    const { resource } = await container.item(code, code).read<CosmosDoc>();
    return resource;
  }

  async get(code: string) {
    const doc = await this.read(code);
    return doc && strip(doc);
  }

  async create(event: MassikassiEvent) {
    const container = await this.ready;
    const doc: CosmosDoc = { ...event, type: "event", schemaVersion: 1 };
    const { resource } = await container.items.create<CosmosDoc>(doc);
    return strip(resource!);
  }

  async update(code: string, change: (event: MassikassiEvent) => MassikassiEvent) {
    const container = await this.ready;
    for (let attempt = 0; ; attempt++) {
      const doc = await this.read(code);
      if (!doc) throw notFound();
      const changed = change(strip(doc));
      ensureFits(changed);
      const next: CosmosDoc = { ...changed, type: "event", schemaVersion: 1 };
      try {
        const { resource } = await container
          .item(code, code)
          .replace<CosmosDoc>(next, { accessCondition: { type: "IfMatch", condition: doc._etag! } });
        return strip(resource!);
      } catch (e) {
        const status = (e as { code?: number }).code;
        if (status === 412 && attempt < MAX_RETRIES) {
          await pause(attempt);
          continue;
        }
        throw e;
      }
    }
  }
}

let store: EventStore | undefined;
let counter: Counter | undefined;
let client: CosmosClient | undefined;

const useMemory = () => (process.env.STORAGE ?? "cosmos").toLowerCase() === "memory";

function cosmosSettings() {
  const endpoint = process.env.COSMOS_ENDPOINT;
  const key = process.env.COSMOS_KEY;
  if (!endpoint || !key) throw new Error("COSMOS_ENDPOINT and COSMOS_KEY must be set (or set STORAGE=memory)");
  client ??= new CosmosClient({ endpoint, key });
  return {
    client,
    endpoint,
    key,
    database: process.env.COSMOS_DATABASE ?? "massikassi",
    container: process.env.COSMOS_CONTAINER ?? "events",
    createIfMissing: process.env.COSMOS_CREATE_IF_MISSING === "true",
  };
}

export function getStore(): EventStore {
  if (store) return store;
  if (useMemory()) {
    store = new MemoryEventStore();
  } else {
    const { client, ...options } = cosmosSettings();
    store = new CosmosEventStore(options, client);
  }
  return store;
}

/** Rate limit counters, kept next to the events. */
export function getCounter(): Counter {
  if (counter) return counter;
  if (useMemory()) {
    counter = new MemoryCounter();
  } else {
    const { client, database, createIfMissing } = cosmosSettings();
    counter = new CosmosCounter(client, database, createIfMissing);
  }
  return counter;
}

export function setStore(next: EventStore | undefined) {
  store = next;
}

export function setCounter(next: Counter | undefined) {
  counter = next;
}
