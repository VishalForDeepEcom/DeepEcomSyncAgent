import { describe, expect, it } from "vitest";
import {
	parseReconcilePayload,
	summarizeReconcile,
	watchReconcile,
	type ReconcileHolder,
} from "./reconcile";

const rows = [
	{
		key: "AMAZON IN::Commission",
		marketplace: "AMAZON IN",
		transactionType: "Commission",
		transactions: 30,
		dataAmount: 30962,
		tallyAmount: 0,
		difference: 30962,
		ok: false,
		status: "Mismatch",
	},
	{
		key: "AMAZON IN::Storage Fee",
		marketplace: "AMAZON IN",
		transactionType: "Storage Fee",
		transactions: 2,
		dataAmount: 927,
		tallyAmount: 927,
		difference: 0,
		ok: true,
		status: "Match",
	},
];

// Fake console message: args are JSHandle-like objects with jsonValue().
const msg = (...values: unknown[]) => ({
	args: () => values.map((v) => ({ jsonValue: async () => v })),
	text: () => values.join(" "),
});

const watch = () => {
	let handler: (m: any) => Promise<void> = async () => {};
	const page = { on: (_: string, h: any) => (handler = h) };
	const holder: ReconcileHolder = { rows: null };
	watchReconcile(page, holder);
	return { holder, emit: (m: any) => handler(m) };
};

describe("parseReconcilePayload", () => {
	it("accepts a JSON string and an array", () => {
		expect(parseReconcilePayload(JSON.stringify(rows, null, 2))).toHaveLength(2);
		expect(parseReconcilePayload(rows)).toHaveLength(2);
	});
	it("rejects junk and empty tables", () => {
		expect(parseReconcilePayload("not json")).toBeNull();
		expect(parseReconcilePayload("")).toBeNull();
		expect(parseReconcilePayload([])).toBeNull();
		expect(parseReconcilePayload({ a: 1 })).toBeNull();
	});
});

describe("summarizeReconcile", () => {
	it("counts groups and totals", () => {
		const s = summarizeReconcile(parseReconcilePayload(rows)!);
		expect(s).toMatchObject({
			groups: 2,
			matched: 1,
			mismatched: 1,
			matchRate: 50,
			totalTransactions: 32,
			totalDataAmount: 31889,
			totalDifference: 30962,
			hasMismatch: true,
		});
	});
	it("reports no mismatch when every row is ok", () => {
		const s = summarizeReconcile(parseReconcilePayload([rows[1]])!);
		expect(s.hasMismatch).toBe(false);
		expect(s.matchRate).toBe(100);
	});
});

describe("watchReconcile", () => {
	it("reads the table when the log is label + JSON string", async () => {
		const { holder, emit } = watch();
		await emit(msg("Expense reconcile table", JSON.stringify(rows, null, 2)));
		expect(holder.rows).toHaveLength(2);
	});
	it("reads the table when the log is label + array", async () => {
		const { holder, emit } = watch();
		await emit(msg("Expense reconcile table", rows));
		expect(holder.rows).toHaveLength(2);
	});
	it("reads the table when everything is one string", async () => {
		const { holder, emit } = watch();
		await emit(msg(`Expense reconcile table ${JSON.stringify(rows, null, 2)}`));
		expect(holder.rows).toHaveLength(2);
	});
	it("ignores other console output and keeps the latest table", async () => {
		const { holder, emit } = watch();
		await emit(msg("something else", rows));
		expect(holder.rows).toBeNull();
		await emit(msg("Expense reconcile table", [rows[0]]));
		await emit(msg("Expense reconcile table", rows));
		expect(holder.rows).toHaveLength(2);
	});
	it("reads a settlement table (transactionId, no transactions count)", async () => {
		const { holder, emit } = watch();
		const settlements = [
			{ key: "ZERO_PAYMENT_ADVICE", transactionId: "ZERO_PAYMENT_ADVICE", marketplace: "FLIPKART", narration: "SETTLEMENT - ZERO_PAYMENT_ADVICE", dataAmount: 0, tallyAmount: 0, difference: 0, ok: true, status: "Matched" },
			{ key: "26604245692", transactionId: "26604245692", marketplace: "AMAZON IN", narration: "SETTLEMENT - 26604245692", dataAmount: 2811, tallyAmount: 0, difference: -2811, ok: false, status: "Mismatch" },
		];
		await emit(msg("Settlement Row Counts", 2));
		expect(holder.rows).toBeNull();
		await emit(msg("Settlement reconcile table", JSON.stringify(settlements, null, 2)));
		expect(holder.rows).toHaveLength(2);
		expect(holder.rows![1]).toMatchObject({
			key: "26604245692",
			transactionId: "26604245692",
			transactionType: "26604245692",
			transactions: 0,
			difference: -2811,
			ok: false,
		});
		expect(summarizeReconcile(holder.rows!)).toMatchObject({
			groups: 2,
			matched: 1,
			mismatched: 1,
			hasMismatch: true,
		});
	});
	it("does not throw on a page without events", () => {
		expect(() => watchReconcile({}, { rows: null })).not.toThrow();
	});
});
