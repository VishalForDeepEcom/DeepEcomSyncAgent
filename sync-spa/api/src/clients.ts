import { transColl, usersColl } from "./db";
import type { ModuleDef } from "./modules";

export type Client = { clientId: number; clientName: string };

// Same union Tally's loadTallyAccess gives a DeepEcomAdmin: every distinct
// erpClients entry across the whole users collection.
const ALL_ERP_CLIENTS_PIPELINE = [
	{ $unwind: { path: "$erpClients", preserveNullAndEmptyArrays: false } },
	{ $match: { "erpClients.clientId": { $exists: true, $ne: null } } },
	{
		$group: {
			_id: "$erpClients.clientId",
			clientName: { $first: "$erpClients.clientName" },
		},
	},
	{ $project: { _id: 0, clientId: "$_id", clientName: 1 } },
];

export const loadAllClients = async (): Promise<Client[]> => {
	const rows = await usersColl().aggregate(ALL_ERP_CLIENTS_PIPELINE).toArray();
	const seen = new Set<number>();
	const clients: Client[] = [];
	for (const row of rows) {
		const clientId = Number(row.clientId);
		if (!Number.isFinite(clientId) || seen.has(clientId)) continue;
		seen.add(clientId);
		clients.push({
			clientId,
			clientName: String(row.clientName ?? "").trim(),
		});
	}
	return clients.sort((a, b) => a.clientId - b.clientId);
};

export type Counts = { total: number; pending: number };

/** Records per client for one module and month ("YYYY-MM"), like the sync overview. */

// Cosmos DB answers "429 Request rate is large" (code 16500) when the RU budget is
// used up, and tells us how long to wait. The driver does not retry that itself.
const isThrottled = (err: any) =>
	err?.code === 16500 || /TooManyRequests|429/.test(String(err?.message));

const retryAfterMs = (err: any) => {
	const m = /RetryAfterMs=(\d+)/.exec(String(err?.message));
	return m ? Number(m[1]) : 1000;
};

const withRetry = async <T>(fn: () => Promise<T>, attempts = 6): Promise<T> => {
	for (let i = 1; ; i++) {
		try {
			return await fn();
		} catch (err) {
			if (!isThrottled(err) || i >= attempts) throw err;
			await new Promise((r) => setTimeout(r, retryAfterMs(err) + 100));
		}
	}
};

const CHUNK = 10; // clients per query, so no single request eats the whole RU budget
const CACHE_MS = 60_000;
const cache = new Map<string, { at: number; value: Promise<Map<number, Counts>> }>();

const queryCounts = async (
	mod: ModuleDef,
	period: string,
	clientIds: number[]
): Promise<Map<number, Counts>> => {
	const collName = mod.collEnv ? process.env[mod.collEnv]?.trim() : "";
	if (!collName) throw new Error(`${mod.collEnv} is not set`);
	const out = new Map<number, Counts>();
	for (let i = 0; i < clientIds.length; i += CHUNK) {
		const ids = clientIds.slice(i, i + CHUNK);
		const rows = await withRetry(() =>
			transColl(collName)
				.aggregate(
					[
						{
							$match: {
								clientID: { $in: ids },
								"index.module": mod.code,
								period,
							},
						},
						{
							$group: {
								_id: "$clientID",
								total: { $sum: 1 },
								pending: {
									$sum: { $cond: [{ $eq: ["$status", "PENDING"] }, 1, 0] },
								},
							},
						},
					],
					{ allowDiskUse: true, maxTimeMS: 60_000 }
				)
				.toArray()
		);
		for (const r of rows)
			out.set(Number(r._id), { total: r.total, pending: r.pending });
	}
	return out;
};

/** Cached for a minute and shared between concurrent callers (single flight). */
export const loadCounts = (
	mod: ModuleDef,
	period: string,
	clientIds: number[]
): Promise<Map<number, Counts>> => {
	const key = `${mod.code}|${period}`;
	const hit = cache.get(key);
	if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
	const value = queryCounts(mod, period, clientIds);
	cache.set(key, { at: Date.now(), value });
	// Never cache a failure.
	value.catch(() => cache.get(key)?.value === value && cache.delete(key));
	return value;
};
