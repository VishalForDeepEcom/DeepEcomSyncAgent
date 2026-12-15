export class ApiError extends Error {
	constructor(
		message: string,
		public status: number
	) {
		super(message);
	}
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
	const res = await fetch(url, {
		method,
		credentials: "same-origin",
		headers: body === undefined ? undefined : { "Content-Type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const data = await res.json().catch(() => ({}));
	if (!res.ok) throw new ApiError(data?.error ?? `Request failed (${res.status})`, res.status);
	return data as T;
}

export type User = { email: string; name: string; role: string };
export type ModuleInfo = { code: string; name: string; enabled: boolean };
export type ClientRow = { clientId: number; clientName: string };
export type Counts = Record<number, { total: number; pending: number }>;
export type JobStatus =
	| "DRAFT"
	| "QUEUED"
	| "RUNNING"
	| "DONE"
	| "NEEDS_HELP"
	| "FAILED";
export type Job = {
	_id: string;
	clientId: number;
	clientName: string;
	period: string;
	status: JobStatus;
	order: number;
	message: string;
	error: string | null;
};
export type Session = {
	sessionId: string;
	module: string;
	period: string;
	runStartedAt: string | null;
} | null;

export type ReconcileRow = {
	key: string;
	marketplace: string;
	transactionType: string;
	transactions: number;
	/** Settlements (ST) only. */
	transactionId?: string;
	narration?: string;
	dataAmount: number;
	tallyAmount: number;
	difference: number;
	ok: boolean;
	status: string;
};
export type ReconcileSummary = {
	groups: number;
	matched: number;
	mismatched: number;
	matchRate: number;
	totalTransactions: number;
	totalDataAmount: number;
	totalTallyAmount: number;
	totalDifference: number;
	hasMismatch: boolean;
};
export type ResultDoc = {
	_id: string;
	clientId: number;
	clientName: string;
	module: string;
	period: string;
	status: "DONE" | "NEEDS_HELP" | "FAILED";
	message: string;
	error: string | null;
	updatedAt: string;
	finishedAt: string;
	durationMs: number | null;
	runCount: number;
	hasMismatch?: boolean;
	summary?: ReconcileSummary;
	reconciledAt?: string;
	rows?: ReconcileRow[];
};
export type ResultFilters = {
	q: string;
	period: string;
	status: string;
	module: string;
	mismatch: boolean;
	page: number;
};

export type VmStatus = {
	instanceId: string;
	powerState: string;
	publicIp: string | null;
	publicDns: string | null;
	agent: {
		alive: boolean;
		agentId: string | null;
		status: string | null;
		updatedAt: string | null;
	};
};

export const api = {
	logout: () => request<{ ok: true }>("POST", "/api/auth/logout"),
	me: () => request<User>("GET", "/api/auth/me"),
	modules: () => request<ModuleInfo[]>("GET", "/api/modules"),
	clients: () => request<ClientRow[]>("GET", "/api/clients"),
	counts: (module: string, period: string) =>
		request<Counts>(
			"GET",
			`/api/counts?module=${encodeURIComponent(module)}&period=${encodeURIComponent(period)}`
		),
	results: (f: ResultFilters) => {
		const p = new URLSearchParams({ page: String(f.page), pageSize: "25" });
		if (f.q.trim()) p.set("q", f.q.trim());
		if (f.period) p.set("period", f.period);
		if (f.status) p.set("status", f.status);
		if (f.module) p.set("module", f.module);
		if (f.mismatch) p.set("mismatch", "true");
		return request<{ items: ResultDoc[]; total: number; page: number; pageSize: number }>(
			"GET",
			`/api/results?${p}`
		);
	},
	result: (id: string) =>
		request<ResultDoc>("GET", `/api/results/${encodeURIComponent(id)}`),
	jobs: () => request<{ session: Session; jobs: Job[] }>("GET", "/api/jobs"),
	createSession: (module: string, period: string, clientIds: number[]) =>
		request<{ sessionId: string }>("POST", "/api/session", { module, period, clientIds }),
	startRun: () => request<{ queued: number }>("POST", "/api/run"),
	removeJob: (id: string) =>
		request<{ ok: true }>("DELETE", `/api/jobs/${encodeURIComponent(id)}`),
	resumeJob: (id: string) =>
		request<{ ok: true }>("POST", `/api/jobs/${encodeURIComponent(id)}/resume`),
	vm: () => request<VmStatus>("GET", "/api/vm"),
	vmStart: () => request<VmStatus>("POST", "/api/vm/start"),
	vmStop: (force = false) =>
		request<VmStatus>(
			"POST",
			force ? "/api/vm/stop?force=1" : "/api/vm/stop"
		),
};
