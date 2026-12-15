// The wizard logs its reconciliation table to the browser console:
//   Expense reconcile table [ { "key": "AMAZON IN::Commission", ... }, ... ]
// We read that log (never the screen). Depending on how the page logs it, the
// payload is part of the same string, a second string argument, or an array.

// Each module's wizard logs its own label (the page only logs its own module):
//   UEX: "Expense reconcile table"
//   UST: "Settlement reconcile table"  (rows carry transactionId + narration)
export const RECONCILE_LABELS = [
	"Expense reconcile table",
	"Settlement reconcile table",
];

export type ReconcileRow = {
	key: string;
	marketplace: string;
	/** Expense groups: the type. Settlements: the settlement id (so the table has something to show). */
	transactionType: string;
	/** Expense groups only (0 for settlements). */
	transactions: number;
	/** Settlements only. */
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
	/** Percentage of groups that matched, 0-100. */
	matchRate: number;
	totalTransactions: number;
	totalDataAmount: number;
	totalTallyAmount: number;
	totalDifference: number;
	hasMismatch: boolean;
};

export type ReconcileHolder = { rows: ReconcileRow[] | null };

const num = (v: unknown) => {
	const n = Number(v);
	return Number.isFinite(n) ? n : 0;
};

const normalize = (r: any): ReconcileRow => ({
	key: String(
		r?.key ?? r?.transactionId ?? `${r?.marketplace ?? ""}::${r?.transactionType ?? ""}`
	),
	marketplace: String(r?.marketplace ?? ""),
	transactionType: String(r?.transactionType ?? r?.transactionId ?? ""),
	transactions: num(r?.transactions),
	...(r?.transactionId !== undefined && { transactionId: String(r.transactionId) }),
	...(r?.narration !== undefined && { narration: String(r.narration) }),
	dataAmount: num(r?.dataAmount),
	tallyAmount: num(r?.tallyAmount),
	difference: num(r?.difference),
	ok: r?.ok === true,
	status: String(r?.status ?? (r?.ok === true ? "Match" : "Mismatch")),
});

/** Turn the logged payload (string or array) into rows, or null if unusable. */
export const parseReconcilePayload = (value: unknown): ReconcileRow[] | null => {
	let v: unknown = value;
	if (typeof v === "string") {
		const text = v.trim();
		if (!text) return null;
		try {
			v = JSON.parse(text);
		} catch {
			return null;
		}
	}
	if (!Array.isArray(v) || v.length === 0) return null;
	return v.map(normalize);
};

export const summarizeReconcile = (rows: ReconcileRow[]): ReconcileSummary => {
	const matched = rows.filter((r) => r.ok).length;
	const sum = (f: (r: ReconcileRow) => number) =>
		rows.reduce((total, r) => total + f(r), 0);
	return {
		groups: rows.length,
		matched,
		mismatched: rows.length - matched,
		matchRate: rows.length === 0 ? 0 : Math.round((matched / rows.length) * 100),
		totalTransactions: sum((r) => r.transactions),
		totalDataAmount: sum((r) => r.dataAmount),
		totalTallyAmount: sum((r) => r.tallyAmount),
		totalDifference: sum((r) => r.difference),
		hasMismatch: matched !== rows.length,
	};
};

/**
 * Listen to the page console and keep the latest reconciliation table in
 * `holder`. Attach before navigating, the log can come at any time.
 */
export const watchReconcile = (page: any, holder: ReconcileHolder) => {
	// The test double has no event emitter.
	page.on?.("console", async (msg: any) => {
		try {
			const args = msg.args?.() ?? [];
			const first = args.length > 0 ? await args[0].jsonValue() : msg.text();
			if (typeof first !== "string") return;
			const label = RECONCILE_LABELS.find((l) => first.startsWith(l));
			if (!label) return;
			let payload: unknown = first.slice(label.length).trim();
			if (!payload && args.length > 1) payload = await args[1].jsonValue();
			const rows = parseReconcilePayload(payload);
			if (rows) holder.rows = rows;
		} catch {
			// A console message that cannot be read must never break the job.
		}
	});
};

/** Wait (up to `ms`) for the table; the log can land just after "Completed". */
export const waitForReconcile = async (holder: ReconcileHolder, ms: number) => {
	const end = Date.now() + ms;
	while (holder.rows === null && Date.now() < end) {
		await new Promise((r) => setTimeout(r, 250));
	}
	return holder.rows;
};
