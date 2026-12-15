import { Router } from "express";
import { config } from "./config";
import { agentStatusColl, jobsColl } from "./db";
import {
	describeInstance,
	startInstance,
	stopInstance,
	type InstanceInfo,
} from "./ec2";

export const router = Router();

const AGENT_STATUS_ID = "sync-agent";

export type AgentLiveness = {
	alive: boolean;
	agentId: string | null;
	status: string | null;
	updatedAt: string | null;
};

const readAgent = async (): Promise<AgentLiveness> => {
	const doc = await agentStatusColl().findOne({ _id: AGENT_STATUS_ID });
	if (!doc?.updatedAt) {
		return { alive: false, agentId: null, status: null, updatedAt: null };
	}
	const updatedAt = new Date(doc.updatedAt);
	const ageMs = Date.now() - updatedAt.getTime();
	return {
		alive: ageMs <= config.aws.agentStaleMs,
		agentId: doc.agentId ? String(doc.agentId) : null,
		status: doc.status ? String(doc.status) : null,
		updatedAt: updatedAt.toISOString(),
	};
};

const vmPayload = async (info: InstanceInfo) => {
	const agent = await readAgent();
	return {
		instanceId: info.instanceId,
		powerState: info.powerState,
		publicIp: info.publicIp,
		publicDns: info.publicDns,
		agent,
	};
};

// GET /api/vm — EC2 power state + public IP (for RDP) + agent heartbeat.
router.get("/vm", async (_req, res) => {
	try {
		res.json(await vmPayload(await describeInstance()));
	} catch (err) {
		res.status(503).json({
			error: err instanceof Error ? err.message : "Could not read VM state",
		});
	}
});

// POST /api/vm/start
router.post("/vm/start", async (req, res) => {
	const email = String((req as any).user?.email ?? "");
	try {
		const info = await startInstance();
		console.log(`[vm] start by ${email}: ${info.instanceId} -> ${info.powerState}`);
		res.json(await vmPayload(info));
	} catch (err) {
		console.error(`[vm] start failed (${email})`, err);
		res.status(502).json({
			error: err instanceof Error ? err.message : "Could not start VM",
		});
	}
});

// POST /api/vm/stop — refuses while a job is RUNNING unless ?force=1
router.post("/vm/stop", async (req, res) => {
	const email = String((req as any).user?.email ?? "");
	const force =
		req.query.force === "1" ||
		req.query.force === "true" ||
		req.body?.force === true;

	try {
		if (!force) {
			const running = await jobsColl().countDocuments(
				{ status: "RUNNING" },
				{ limit: 1 }
			);
			if (running > 0) {
				res.status(409).json({
					error:
						"A job is still RUNNING. Wait for it to finish, or stop with force=1.",
				});
				return;
			}
		}
		const info = await stopInstance();
		console.log(
			`[vm] stop by ${email}${force ? " (force)" : ""}: ${info.instanceId} -> ${info.powerState}`
		);
		res.json(await vmPayload(info));
	} catch (err) {
		console.error(`[vm] stop failed (${email})`, err);
		res.status(502).json({
			error: err instanceof Error ? err.message : "Could not stop VM",
		});
	}
});
