import type { JobStatus } from "./api";

const pad = (n: number) => String(n).padStart(2, "0");

export const monthLabel = (period: string) => {
	const [y, m] = period.split("-").map(Number);
	return new Date(y, m - 1, 1).toLocaleString("en-US", {
		month: "long",
		year: "numeric",
	});
};

/** The last `count` completed months, newest first, as "YYYY-MM". */
export const recentPeriods = (count = 3, now = new Date()) =>
	Array.from({ length: count }, (_, i) => {
		const d = new Date(now.getFullYear(), now.getMonth() - 1 - i, 1);
		return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
	});

export const STATUS_PILL: Record<JobStatus, { label: string; cls: string }> = {
	DRAFT: { label: "Pending", cls: "pill-pending" },
	QUEUED: { label: "Pending", cls: "pill-pending" },
	RUNNING: { label: "Running", cls: "pill-running" },
	DONE: { label: "Done", cls: "pill-done" },
	NEEDS_HELP: { label: "Needs help", cls: "pill-help" },
	FAILED: { label: "Failed", cls: "pill-failed" },
};
