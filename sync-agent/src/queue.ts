import { hostname } from "node:os";
import { MongoClient, type Collection } from "mongodb";
import {
	summarizeReconcile,
	type ReconcileRow,
	type ReconcileSummary,
} from "./reconcile";

// The jobs collection is the queue. The SPA writes DRAFT jobs and flips them to
// QUEUED on "Start run"; the agent claims QUEUED jobs one at a time and writes
// the outcome back onto the same document.
//
//   DRAFT -> QUEUED -> RUNNING -> DONE | NEEDS_HELP | FAILED
//
// A job that throws an error starting with "NEEDS_HELP:" is parked as
// NEEDS_HELP (a human fixes it, the SPA's Resume puts it back in the queue).

export const AGENT_ID = process.env.AGENT_ID || hostname();
export const NEEDS_HELP_PREFIX = "NEEDS_HELP:";

export type Queue = {
	coll: Collection<any>;
	/** Persistent results (survive new sessions). One document per job id. */
	results: Collection<any>;
	/** Heartbeat for SPA VM status (alive if updated recently). */
	agentStatus: Collection<any>;
	close: () => Promise<void>;
};

const AGENT_STATUS_ID = "sync-agent";

/** Upsert heartbeat so the SPA knows the agent is up (not just the VM). */
export const touchHeartbeat = async (
	queue: Queue,
	status: "idle" | "running"
) => {
	const now = new Date();
	await queue.agentStatus.updateOne(
		{ _id: AGENT_STATUS_ID },
		{
			$set: {
				agentId: AGENT_ID,
				status,
				updatedAt: now,
			},
		},
		{ upsert: true }
	);
};

/** Heartbeat status derived from whether this agent holds a RUNNING job. */
export const touchHeartbeatAuto = async (queue: Queue) => {
	const running = await queue.coll.countDocuments(
		{ status: "RUNNING", claimedBy: AGENT_ID },
		{ limit: 1 }
	);
	await touchHeartbeat(queue, running > 0 ? "running" : "idle");
};

export const openQueue = async (cfg: {
	uri: string;
	db: string;
	coll: string;
	resultsColl: string;
	agentStatusColl?: string;
}): Promise<Queue> => {
	const client = new MongoClient(cfg.uri);
	await client.connect();
	const db = client.db(cfg.db);
	let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
	const queue: Queue = {
		coll: db.collection(cfg.coll),
		results: db.collection(cfg.resultsColl),
		agentStatus: db.collection(cfg.agentStatusColl || "agentStatus"),
		close: async () => {
			if (heartbeatTimer) clearInterval(heartbeatTimer);
			await client.close();
		},
	};
	const heartbeatMs = Number(process.env.AGENT_HEARTBEAT_MS ?? 15_000);
	heartbeatTimer = setInterval(() => {
		void touchHeartbeatAuto(queue).catch((err) =>
			console.error("[queue] heartbeat failed:", err?.message ?? err)
		);
	}, heartbeatMs);
	await touchHeartbeatAuto(queue);
	return queue;
};

/** Put jobs back in the queue when their agent died or their lease ran out. */
export const requeueStale = async (queue: Queue, leaseOnly: boolean) => {
	const now = new Date();
	const filter = leaseOnly
		? { status: "RUNNING", leaseUntil: { $lt: now } }
		: { status: "RUNNING", claimedBy: AGENT_ID };
	const res = await queue.coll.updateMany(filter, {
		$set: {
			status: "QUEUED",
			claimedBy: null,
			leaseUntil: null,
			message: "Waiting in the queue (agent restarted)",
			updatedAt: now,
		},
	});
	if (res.modifiedCount > 0) {
		console.log(`[queue] requeued ${res.modifiedCount} interrupted job(s)`);
	}
};

export const hasQueued = async (queue: Queue) =>
	(await queue.coll.countDocuments({ status: "QUEUED" }, { limit: 1 })) > 0;

/** Atomically claim the next QUEUED job (lowest `order`), or null. */
export const claimNext = async (queue: Queue, leaseMs: number) => {
	const now = new Date();
	return queue.coll.findOneAndUpdate(
		{ status: "QUEUED" },
		{
			$set: {
				status: "RUNNING",
				claimedBy: AGENT_ID,
				startedAt: now,
				leaseUntil: new Date(now.getTime() + leaseMs),
				message: "Running",
				error: null,
				updatedAt: now,
			},
			$inc: { attempts: 1 },
		},
		{ sort: { order: 1 }, returnDocument: "after" }
	);
};

const inr = (n: number) => `Rs ${n.toLocaleString("en-IN")}`;

export type ReportOutcome = {
	status: "DONE" | "NEEDS_HELP" | "FAILED";
	reason: string;
	summary: ReconcileSummary | null;
	rows: ReconcileRow[] | null;
};

/**
 * Write the outcome onto the job and upsert it into the results collection.
 * Returns null if the SPA removed/cleared the job meanwhile (the result is still
 * saved, only the job update and the alerts are skipped).
 */
export const reportResult = async (
	queue: Queue,
	result: {
		jobId: string;
		status: string;
		error: string;
		reconciliation: ReconcileRow[] | null;
		job: any;
	}
): Promise<ReportOutcome | null> => {
	const now = new Date();
	const rows = result.reconciliation;
	const summary = rows ? summarizeReconcile(rows) : null;

	let set: Record<string, unknown>;
	if (result.status === "done") {
		const message = !summary
			? "Synced (no reconciliation data was captured)"
			: summary.hasMismatch
				? `Synced, reconciliation has mismatches (${summary.mismatched} of ${summary.groups} rows, difference ${inr(summary.totalDifference)})`
				: `Synced, reconciliation matched (${summary.groups} rows)`;
		set = {
			status: "DONE",
			message,
			error: null,
			mismatch: summary ? summary.hasMismatch : null,
		};
	} else if (result.error.startsWith(NEEDS_HELP_PREFIX)) {
		const reason = result.error.slice(NEEDS_HELP_PREFIX.length).trim();
		set = { status: "NEEDS_HELP", message: reason, error: null };
	} else {
		set = { status: "FAILED", message: "Failed", error: result.error };
	}

	// Persistent result. _id = the job id (client + module + month), so a re-run of
	// the same month updates the same document. A failed re-run keeps the last
	// reconciliation but stamps its own status/time.
	const job = result.job ?? {};
	const resultSet: Record<string, unknown> = {
		jobId: result.jobId,
		sessionId: job.sessionId ?? null,
		clientId: job.clientId ?? null,
		clientName: job.clientName ?? null,
		module: job.module ?? null,
		syncModule: job.syncModule ?? null,
		period: job.period ?? null,
		status: set.status,
		message: set.message,
		error: set.error,
		agent: AGENT_ID,
		startedAt: job.startedAt ?? null,
		finishedAt: now,
		durationMs: job.startedAt ? now.getTime() - new Date(job.startedAt).getTime() : null,
		updatedAt: now,
	};
	if (rows && summary) {
		resultSet.rows = rows;
		resultSet.summary = summary;
		resultSet.hasMismatch = summary.hasMismatch;
		resultSet.reconciledAt = now;
	}
	await queue.results.updateOne(
		{ _id: result.jobId },
		{ $set: resultSet, $setOnInsert: { createdAt: now }, $inc: { runCount: 1 } },
		{ upsert: true }
	);

	const res = await queue.coll.updateOne(
		{ _id: result.jobId, status: "RUNNING", claimedBy: AGENT_ID },
		{
			$set: {
				...set,
				finishedAt: now,
				leaseUntil: null,
				updatedAt: now,
			},
		}
	);
	if (res.matchedCount === 0) return null;
	return {
		status: set.status as ReportOutcome["status"],
		reason: String(set.status === "FAILED" ? result.error : set.message),
		summary,
		rows,
	};
};

/** Jobs per status in the current session (the collection only holds one). */
export const countByStatus = async (queue: Queue) => {
	const rows = await queue.coll
		.aggregate([{ $group: { _id: "$status", n: { $sum: 1 } } }])
		.toArray();
	return Object.fromEntries(rows.map((r) => [String(r._id), r.n as number]));
};

export const countMismatches = (queue: Queue) =>
	queue.coll.countDocuments({ status: "DONE", mismatch: true });
