import { Router } from "express";
import { resultsColl } from "./db";
import { MODULES } from "./modules";

export const router = Router();

const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
const STATUSES = ["DONE", "NEEDS_HELP", "FAILED"];
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Cosmos DB's Mongo API only sorts on indexed fields. Best effort, once.
let indexes: Promise<unknown> | null = null;
const ensureIndexes = () =>
	(indexes ??= Promise.all([
		resultsColl().createIndex({ updatedAt: -1 }),
		resultsColl().createIndex({ clientId: 1, period: -1 }),
	]).catch((err) => {
		console.error("[api] could not create results indexes:", err?.message ?? err);
	}));

// List (no reconciliation rows; they can be long) with filters and paging.
router.get("/results", async (req, res) => {
	await ensureIndexes();
	const filter: Record<string, unknown> = {};

	const q = String(req.query.q ?? "").trim();
	if (q) {
		// A number matches the client id, anything else the client name.
		filter.$or = /^\d+$/.test(q)
			? [{ clientId: Number(q) }]
			: [{ clientName: { $regex: escapeRegex(q), $options: "i" } }];
	}
	const period = String(req.query.period ?? "");
	if (period) {
		if (!PERIOD.test(period))
			return void res.status(400).json({ error: "period must be YYYY-MM" });
		filter.period = period;
	}
	const status = String(req.query.status ?? "");
	if (status) {
		if (!STATUSES.includes(status))
			return void res.status(400).json({ error: "Unknown status" });
		filter.status = status;
	}
	const module = String(req.query.module ?? "");
	if (module) {
		if (!MODULES.some((m) => m.code === module))
			return void res.status(400).json({ error: "Unknown module" });
		filter.module = module;
	}
	if (req.query.mismatch === "true") filter.hasMismatch = true;

	const pageSize = Math.min(Math.max(Number(req.query.pageSize) || 25, 1), 100);
	const page = Math.max(Number(req.query.page) || 1, 1);

	const [items, total] = await Promise.all([
		resultsColl()
			.find(filter, { projection: { rows: 0 } })
			.sort({ updatedAt: -1 })
			.skip((page - 1) * pageSize)
			.limit(pageSize)
			.toArray(),
		resultsColl().countDocuments(filter),
	]);
	res.json({ items, total, page, pageSize });
});

// One result with its full reconciliation table.
router.get("/results/:id", async (req, res) => {
	const doc = await resultsColl().findOne({ _id: req.params.id as any });
	if (!doc) return void res.status(404).json({ error: "Result not found" });
	res.json(doc);
});
