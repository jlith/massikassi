/**
 * Per-IP limits for the anonymous endpoints that cost something: creating
 * events, sending email and the front page's status check.
 *
 * Counters live in Cosmos DB (container "ratelimits", one small document per
 * IP, action and time window) so that every Function instance sees the same
 * numbers. Each document deletes itself through Cosmos TTL when its window is
 * over. IP addresses are stored only as a keyed hash.
 */
import { CosmosClient, type Container } from "@azure/cosmos";
import { createHmac } from "node:crypto";

export interface Limit {
  /** Name used in the counter key, e.g. "create-hour". */
  name: string;
  max: number;
  windowSeconds: number;
}

export interface Counter {
  /** Adds one to the counter for `key` in the current window and returns the new count. */
  hit(key: string, windowSeconds: number): Promise<number>;
}

const envNumber = (name: string, fallback: number) => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};

const HOUR = 3600;
const DAY = 24 * HOUR;

export const limits = {
  createEvent: (): Limit[] => [
    { name: "create-hour", max: envNumber("RATE_LIMIT_CREATE_PER_HOUR", 10), windowSeconds: HOUR },
    { name: "create-day", max: envNumber("RATE_LIMIT_CREATE_PER_DAY", 30), windowSeconds: DAY },
  ],
  email: (): Limit[] => [{ name: "email-day", max: envNumber("RATE_LIMIT_EMAIL_PER_DAY", 3), windowSeconds: DAY }],
  /** The front page's settled check for favorites: one request reads up to STATUS_MAX_CODES events. */
  status: (): Limit[] => [
    { name: "status-hour", max: envNumber("RATE_LIMIT_STATUS_PER_HOUR", 120), windowSeconds: HOUR },
  ],
  /** Across all IPs: a ceiling on email in case many addresses are used at once. */
  emailGlobal: (): Limit[] => [
    { name: "email-all-day", max: envNumber("RATE_LIMIT_EMAIL_GLOBAL_PER_DAY", 200), windowSeconds: DAY },
  ],
};

/**
 * The caller's address from x-forwarded-for (set by Static Web Apps), without
 * a port. IPv6 addresses are cut to their /64 network, which is what one
 * household or phone usually gets.
 */
export function clientNetwork(forwardedFor: string | null): string {
  let ip = (forwardedFor ?? "").split(",")[0].trim();
  if (!ip) return "unknown";
  const bracketed = ip.match(/^\[([^\]]+)\](?::\d+)?$/);
  if (bracketed) ip = bracketed[1];
  else if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(ip)) ip = ip.slice(0, ip.lastIndexOf(":"));
  if (!ip.includes(":")) return ip;
  const [head, tail = ""] = ip.toLowerCase().split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const full = [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return full.slice(0, 4).map((part) => part.replace(/^0+(?=.)/, "")).join(":") + "::/64";
}

function hashKey(value: string): string {
  const salt = process.env.RATE_LIMIT_SALT ?? "massikassi-local-dev";
  return createHmac("sha256", salt).update(value).digest("base64url").slice(0, 22);
}

export class RateLimitError extends Error {
  constructor(public readonly retryAfterSeconds: number) {
    super("Too many requests");
  }
}

/** Counts one use of every limit; throws RateLimitError if any is now over its maximum. */
export async function consume(counter: Counter, subject: string, list: Limit[]): Promise<void> {
  let retryAfter = 0;
  for (const limit of list) {
    const count = await counter.hit(`${limit.name}:${hashKey(subject)}`, limit.windowSeconds);
    if (count > limit.max) {
      const now = Math.floor(Date.now() / 1000);
      retryAfter = Math.max(retryAfter, limit.windowSeconds - (now % limit.windowSeconds));
    }
  }
  if (retryAfter > 0) throw new RateLimitError(retryAfter);
}

/** For tests and STORAGE=memory. */
export class MemoryCounter implements Counter {
  private counts = new Map<string, { count: number; expires: number }>();

  async hit(key: string, windowSeconds: number) {
    const now = Date.now() / 1000;
    const window = Math.floor(now / windowSeconds);
    const id = `${key}:${window}`;
    const entry = this.counts.get(id);
    const count = entry && entry.expires > now ? entry.count + 1 : 1;
    this.counts.set(id, { count, expires: (window + 1) * windowSeconds });
    return count;
  }
}

interface CounterDoc {
  id: string;
  count: number;
  ttl: number;
}

export class CosmosCounter implements Counter {
  private containerPromise?: Promise<Container>;

  constructor(
    private client: CosmosClient,
    private database: string,
    private createIfMissing: boolean,
    private containerId = "ratelimits",
  ) {}

  private get container(): Promise<Container> {
    if (!this.containerPromise) {
      this.containerPromise = this.connect();
      this.containerPromise.catch(() => (this.containerPromise = undefined));
    }
    return this.containerPromise;
  }

  private async connect(): Promise<Container> {
    if (!this.createIfMissing) return this.client.database(this.database).container(this.containerId);
    const { database } = await this.client.databases.createIfNotExists({ id: this.database });
    const { container } = await database.containers.createIfNotExists({
      id: this.containerId,
      partitionKey: { paths: ["/id"] },
      defaultTtl: -1, // documents expire by their own ttl
    });
    return container;
  }

  async hit(key: string, windowSeconds: number) {
    const container = await this.container;
    const now = Math.floor(Date.now() / 1000);
    const window = Math.floor(now / windowSeconds);
    const id = `${key}:${window}`;
    const item = container.item(id, id);
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        // Atomic increment, so parallel requests on different instances all count.
        const { resource } = await item.patch<CounterDoc>([{ op: "incr", path: "/count", value: 1 }]);
        return resource!.count;
      } catch (e) {
        if ((e as { code?: number }).code !== 404) throw e;
      }
      try {
        const ttl = (window + 1) * windowSeconds - now + 60;
        await container.items.create<CounterDoc>({ id, count: 1, ttl });
        return 1;
      } catch (e) {
        // Another request created it first: go back and increment it.
        if ((e as { code?: number }).code !== 409) throw e;
      }
    }
    throw new Error("Could not update the rate limit counter");
  }
}
