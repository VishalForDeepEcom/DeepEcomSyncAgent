import { randomUUID } from "node:crypto";
import { Router } from "express";
import { loadAllClients, loadCounts } from "./clients";
import { config } from "./config";
import { jobsColl, sessionColl, type JobDoc } from "./db";
import { findModule, MODULES } from "./modules";

export const router = Router();

const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
const pad = (n: number) => String(n).padStart(2, "0");

// Identical to the token the Tally web app builds on its sync page.
export const buildSyncUrl = (
	syncModule: string,
	clientId: number,
	clientName: string,
	period: string
) => {
	const [y, m] = period.split("-").map(Number);
	const last = new Date(y, m, 0).getDate();
	const token = Buffer.from(
		Object.entries({
			routeType: "tally",
			module: syncModule,
			clientId,
			company: clientName,
			startDate: `${period}-01`,
			endDate: `${period}-${pad(last)}`,
			periodRange: "false",
			status: "PENDING",
			mode: "Manual",
			marketplace: "undefined",
		})
			.map(([k, v]) => `${k}=${v}`)
			.join("&")
	).toString("base64");
	return `${config.deepecomUrl}/accounting/tally?token=${token}`;
};

router.get("/modules", (_req, res) => {
	res.json(
		MODULES.map(({ code, name, enabled }) => ({ code, name, enabled }))
	);
});

// Client list for the New run page. Cheap: it only reads the users collection.
router.get("/clients", async (_req, res) => {
	res.json(await loadAllClients());
});

// Pending records per client for one month. This scans the transactions
// collection, so it is a separate call and may be slow or throttled.
router.get("/counts", async (req, res) => {
	const mod = findModule(req.query.module);
	const period = String(req.query.period ?? "");
	if (!mod) return void res.status(400).json({ error: "Unknown module" });
	if (!PERIOD.test(period))
		return void res.status(400).json({ error: "period must be YYYY-MM" });
	const clients = await loadAllClients();
	const counts = await loadCounts(
		mod,
		period,
		clients.map((c) => c.clientId)
	);
	res.json(
		Object.fromEntries(
			clients.map((c) => [
				c.clientId,
				counts.get(c.clientId) ?? { total: 0, pending: 0 },
			])
		)
	);
});

// Current session + its jobs. The SPA polls this.
router.get("/jobs", async (_req, res) => {
	const [session, jobs] = await Promise.all([
		sessionColl().findOne({ _id: "current" }),
		jobsColl()
			.find({}, { projection: { syncUrl: 0 } })
			.sort({ order: 1 })
			.toArray(),
	]);
	res.json({ session, jobs });
});

// New session: clear the queue and create DRAFT jobs for the chosen clients.
router.post("/session", async (req, res) => {
	const mod = findModule(req.body?.module);
	const period = String(req.body?.period ?? "");
	const rawIds: unknown[] = Array.isArray(req.body?.clientIds)
		? req.body.clientIds
		: [];
	const clientIds = [...new Set(rawIds.map(Number))];
	if (!mod) return void res.status(400).json({ error: "Unknown module" });
	if (!PERIOD.test(period))
		return void res.status(400).json({ error: "period must be YYYY-MM" });
	if (
		clientIds.length === 0 ||
		clientIds.length > 500 ||
		clientIds.some((id) => !Number.isInteger(id))
	)
		return void res
			.status(400)
			.json({ error: "Pick between 1 and 500 clients" });

	const busy = await jobsColl().countDocuments({
		status: { $in: ["QUEUED", "RUNNING"] },
	});
	if (busy > 0)
		return void res.status(409).json({
			error: "A run is in progress. Wait for it to finish before starting a new run.",
		});

	// Names always come from the server, never from the browser.
	const byId = new Map((await loadAllClients()).map((c) => [c.clientId, c]));
	const unknown = clientIds.filter((id) => !byId.has(id));
	if (unknown.length > 0)
		return void res
			.status(400)
			.json({ error: `Unknown client(s): ${unknown.join(", ")}` });

	const now = new Date();
	const sessionId = randomUUID();
	const docs: JobDoc[] = clientIds.map((clientId, i) => {
		const client = byId.get(clientId)!;
		return {
			_id: `${clientId}::${mod.syncModule}::${period}`,
			sessionId,
			module: mod.code,
			syncModule: mod.syncModule,
			clientId,
			clientName: client.clientName,
			period,
			syncUrl: buildSyncUrl(mod.syncModule, clientId, client.clientName, period),
			status: "DRAFT",
			order: i + 1,
			message: "Waiting to start",
			error: null,
			attempts: 0,
			claimedBy: null,
			leaseUntil: null,
			createdAt: now,
			updatedAt: now,
			startedAt: null,
			finishedAt: null,
		};
	});

	await jobsColl().deleteMany({});
	await sessionColl().replaceOne(
		{ _id: "current" },
		{
			sessionId,
			module: mod.code,
			period,
			createdAt: now,
			runStartedAt: null,
		},
		{ upsert: true }
	);
	await jobsColl().insertMany(docs);
	res.status(201).json({ sessionId, jobs: docs.length });
});

// Start run: every DRAFT becomes QUEUED. The agent only ever sees QUEUED jobs.
router.post("/run", async (_req, res) => {
	const now = new Date();
	const result = await jobsColl().updateMany(
		{ status: "DRAFT" },
		{ $set: { status: "QUEUED", message: "Waiting in the queue", updatedAt: now } }
	);
	if (result.modifiedCount > 0) {
		await sessionColl().updateOne(
			{ _id: "current", runStartedAt: null },
			{ $set: { runStartedAt: now } }
		);
	}
	res.json({ queued: result.modifiedCount });
});

// Remove a job that has not started.
router.delete("/jobs/:id", async (req, res) => {
	const result = await jobsColl().deleteOne({
		_id: req.params.id,
		status: { $in: ["DRAFT", "QUEUED"] },
	});
	if (result.deletedCount === 0)
		return void res
			.status(409)
			.json({ error: "Only jobs that have not started can be removed" });
	res.json({ ok: true });
});

// Resume (NEEDS_HELP) or retry (FAILED): back to the end of the queue.
router.post("/jobs/:id/resume", async (req, res) => {
	const last = await jobsColl()
		.find({}, { projection: { order: 1 } })
		.sort({ order: -1 })
		.limit(1)
		.toArray();
	const result = await jobsColl().updateOne(
		{ _id: req.params.id, status: { $in: ["NEEDS_HELP", "FAILED"] } },
		{
			$set: {
				status: "QUEUED",
				order: (last[0]?.order ?? 0) + 1,
				message: "Waiting in the queue",
				error: null,
				finishedAt: null,
				updatedAt: new Date(),
			},
		}
	);
	if (result.matchedCount === 0)
		return void res
			.status(409)
			.json({ error: "Only jobs that need help or failed can be resumed" });
	res.json({ ok: true });
});
