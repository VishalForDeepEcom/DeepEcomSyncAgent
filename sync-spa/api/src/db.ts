import { MongoClient } from "mongodb";
import { config } from "./config";

// One MongoClient per distinct URI (the three DBs may share a cluster).
const clients = new Map<string, MongoClient>();
const client = (uri: string) => {
	let c = clients.get(uri);
	if (!c) {
		c = new MongoClient(uri);
		clients.set(uri, c);
	}
	return c;
};

export type JobStatus =
	| "DRAFT"
	| "QUEUED"
	| "RUNNING"
	| "DONE"
	| "NEEDS_HELP"
	| "FAILED";

export type JobDoc = {
	_id: string;
	sessionId: string;
	module: string;
	syncModule: string;
	clientId: number;
	clientName: string;
	period: string;
	syncUrl: string;
	status: JobStatus;
	order: number;
	message: string;
	error: string | null;
	attempts: number;
	claimedBy: string | null;
	leaseUntil: Date | null;
	createdAt: Date;
	updatedAt: Date;
	startedAt: Date | null;
	finishedAt: Date | null;
};

export type SessionDoc = {
	_id: "current";
	sessionId: string;
	module: string;
	period: string;
	createdAt: Date;
	runStartedAt: Date | null;
};

export const jobsColl = () =>
	client(config.jobs.uri).db(config.jobs.db).collection<JobDoc>(config.jobs.coll);

export const sessionColl = () =>
	client(config.jobs.uri)
		.db(config.jobs.db)
		.collection<SessionDoc>(config.jobs.sessionColl);

// One document per job id (client + module + month), upserted by the agent.
export const resultsColl = () =>
	client(config.jobs.uri)
		.db(config.jobs.db)
		.collection(config.jobs.resultsColl);

export type AgentStatusDoc = {
	_id: "sync-agent";
	agentId: string;
	status: "idle" | "running" | string;
	updatedAt: Date;
};

export const agentStatusColl = () =>
	client(config.jobs.uri)
		.db(config.jobs.db)
		.collection<AgentStatusDoc>(config.aws.agentStatusColl);

// Users collection uses email string as `_id` (same as the Tally web app).
export type UserDoc = {
	_id: string;
	role?: string;
	userDisplayName?: string;
	erpClients?: Array<{ clientId: number; clientName: string }>;
	[key: string]: unknown;
};

export const usersColl = () =>
	client(config.users.uri)
		.db(config.users.db)
		.collection<UserDoc>(config.users.coll);

export const transColl = (name: string) =>
	client(config.trans.uri).db(config.trans.db).collection(name);
