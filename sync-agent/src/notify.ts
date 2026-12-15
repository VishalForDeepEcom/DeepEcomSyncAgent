import { hostname } from "node:os";

// Google Chat alerts through an incoming webhook (one-way, no callbacks).
// Everything here is best effort: a failed alert is logged and never fails a job.
// With GCHAT_WEBHOOK_URL unset all of it is a no-op.

const webhook = () => process.env.GCHAT_WEBHOOK_URL?.trim() ?? "";
const spaUrl = () => process.env.SPA_URL?.trim() || "http://localhost:5173/jobs";
// "<users/all>" is Google Chat's @all. Set GCHAT_MENTION= (empty) to turn it off.
const mention = () => process.env.GCHAT_MENTION ?? "<users/all>";
const loginCooldownMs = () => Number(process.env.LOGIN_ALERT_MS ?? 30 * 60 * 1000);

const esc = (s: string) =>
	s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

type Card = {
	title: string;
	subtitle?: string;
	lines: string[];
	link?: boolean;
	/** Which SPA page the button opens. */
	page?: "jobs" | "results";
};

// SPA_URL points at the jobs page; the results page lives next to it.
const linkFor = (page: "jobs" | "results" = "jobs") =>
	page === "jobs" ? spaUrl() : new URL("/results", spaUrl()).toString();

const post = async (text: string, card: Card) => {
	const url = webhook();
	if (!url) return;
	const widgets: any[] = [
		{ textParagraph: { text: card.lines.map(esc).join("<br>") } },
	];
	if (card.link !== false) {
		widgets.push({
			buttonList: {
				buttons: [
					{
						text: card.page === "results" ? "Open results" : "Open jobs",
						onClick: { openLink: { url: linkFor(card.page) } },
					},
				],
			},
		});
	}
	try {
		const res = await fetch(url, {
			method: "POST",
			headers: { "Content-Type": "application/json; charset=UTF-8" },
			signal: AbortSignal.timeout(10_000),
			body: JSON.stringify({
				text: `${mention()} ${text}`.trim(),
				cardsV2: [
					{
						cardId: `sync-${Date.now()}`,
						card: {
							header: { title: card.title, subtitle: card.subtitle },
							sections: [{ widgets }],
						},
					},
				],
			}),
		});
		if (!res.ok) {
			console.error(`[notify] Google Chat answered HTTP ${res.status}`);
		}
	} catch (err: any) {
		console.error(`[notify] could not reach Google Chat: ${err?.message ?? err}`);
	}
};

const MODULE_NAMES: Record<string, string> = { EX: "Expenses" };

const jobTitle = (job: any) =>
	`${job?.clientName ?? "Unknown client"} (${job?.clientId ?? "?"})`;
const jobWhen = (job: any) =>
	`${MODULE_NAMES[job?.module] ?? job?.module ?? ""} ${job?.period ?? ""}`.trim();
const where = () => `Agent: ${hostname()}`;

/** A job is parked until a human fixes something and presses Resume. */
export const notifyNeedsHelp = (job: any, reason: string) =>
	post(`Needs help: ${jobTitle(job)}`, {
		title: `Needs help: ${jobTitle(job)}`,
		subtitle: jobWhen(job),
		lines: [
			reason,
			...(/resume/i.test(reason)
				? []
				: ["Fix it on the VM, then press Resume on the jobs page."]),
			where(),
		],
	});

/** Something broke that a person cannot simply fix and resume. */
export const notifyFailed = (job: any, error: string) =>
	post(`Failed: ${jobTitle(job)}`, {
		title: `Failed: ${jobTitle(job)}`,
		subtitle: jobWhen(job),
		lines: [error, "Check the agent log. Use Retry on the jobs page once it is sorted.", where()],
	});

// One alert per kind until the logins recover, then again after the cooldown.
const lastLoginAlert = new Map<string, number>();

export const notifyLogin = (kind: string, reason: string) => {
	const now = Date.now();
	const last = lastLoginAlert.get(kind);
	if (last !== undefined && now - last < loginCooldownMs()) return Promise.resolve();
	lastLoginAlert.set(kind, now);
	return post(`Agent is blocked: ${kind}`, {
		title: `Agent is blocked: ${kind}`,
		subtitle: "No job can start until this is fixed",
		lines: [reason, "Log in / start it on the VM. The agent keeps checking by itself.", where()],
	});
};

/**
 * Tally is down / not started on the VM. We do not auto-start it yet — ask a
 * human over Chat, then keep polling. Cooldown uses LOGIN_ALERT_MS (default 30m).
 */
export const notifyTallyStartNeeded = (detail: string) => {
	const kind = "Tally is not running";
	const now = Date.now();
	const last = lastLoginAlert.get(kind);
	if (last !== undefined && now - last < loginCooldownMs()) return Promise.resolve();
	lastLoginAlert.set(kind, now);
	return post("Please start Tally on the sync VM", {
		title: "Please start Tally on the sync VM",
		subtitle: "Agent is waiting — jobs cannot run",
		lines: [
			detail,
			"RDP into the sync VM and start TallyPrime (company logged in).",
			"The agent keeps checking on its own; no need to restart it.",
			where(),
		],
	});
};

/** Call when the logins check out, so the next outage alerts straight away. */
export const clearLoginAlerts = () => lastLoginAlert.clear();

const inr = (n: number) => `Rs ${n.toLocaleString("en-IN")}`;

/** Reconciliation did not match. The job is Done; this is information, not a request. */
export const notifyMismatch = (
	job: any,
	summary: {
		groups: number;
		matched: number;
		mismatched: number;
		totalDataAmount: number;
		totalTallyAmount: number;
		totalDifference: number;
	},
	rows: Array<{
		marketplace: string;
		transactionType: string;
		dataAmount: number;
		tallyAmount: number;
		difference: number;
		ok: boolean;
	}>
) => {
	const worst = rows
		.filter((r) => !r.ok)
		.sort((a, b) => Math.abs(b.difference) - Math.abs(a.difference))
		.slice(0, 5)
		.map(
			(r) =>
				`${r.marketplace} / ${r.transactionType}: exported ${inr(r.dataAmount)}, Tally ${inr(r.tallyAmount)}, difference ${inr(r.difference)}`
		);
	const more = summary.mismatched - worst.length;
	return post(`Reconciliation mismatch: ${jobTitle(job)}`, {
		title: `Reconciliation mismatch: ${jobTitle(job)}`,
		subtitle: jobWhen(job),
		page: "results",
		lines: [
			`${summary.matched} of ${summary.groups} rows matched. Exported ${inr(summary.totalDataAmount)}, Tally ${inr(summary.totalTallyAmount)}, difference ${inr(summary.totalDifference)}.`,
			...worst,
			...(more > 0 ? [`...and ${more} more`] : []),
			"The job is marked Done. The full table is on the Results page.",
			where(),
		],
	});
};

export const notifySummary = (counts: Record<string, number>, mismatches = 0) => {
	const n = (s: string) => counts[s] ?? 0;
	const line = `${n("DONE")} done${mismatches ? ` (${mismatches} with reconciliation mismatches)` : ""}, ${n("NEEDS_HELP")} needs help, ${n("FAILED")} failed`;
	return post(`Run finished: ${line}`, {
		title: "Run finished",
		subtitle: line,
		lines: [where()],
	});
};
