import { mkdir } from "node:fs/promises";
import { assign, createMachine, fromPromise } from "xstate";
import { FetchDataMachine } from "./01_FetchData/machine";
import { TallyConfigMachine } from "./02_TallyConfig/machine";
import { LedgerTableMachine } from "./03_Ledger/table/machine";
import { LedgerPostMachine } from "./03_Ledger/post/machine";
import { SyncMachine } from "./04_Sync/machine";
import {
	waitForReconcile,
	watchReconcile,
	type ReconcileHolder,
} from "../reconcile";

// One job = one trip through the sync wizard.
// input: { browserContext, job: { _id, syncUrl }, config }
// output: { jobId, status: "done" | "failed", error, reconciliation }
// `reconciliation` is the table the wizard logs to the console (null if it never did).
export const JobMachine = createMachine({
	context: ({ input }: { input: any }) => ({
		input,
		page: undefined as any,
		error: "",
		reconcile: { rows: null } as ReconcileHolder,
	}),
	output: ({ context }: any) => ({
		jobId: context.input.job._id,
		status: context.error === "" ? "done" : "failed",
		error: context.error,
		reconciliation: context.reconcile.rows,
	}),
	initial: "running",
	states: {
		running: {
			// Any step that throws ends up here.
			on: {
				"xstate.error.actor.*": {
					actions: [
						assign(({ event }: any) => ({
							error: String(event.error?.message ?? event.error),
						})),
					],
					target: "failed",
				},
			},
			initial: "openPage",
			states: {
				openPage: {
					invoke: {
						src: fromPromise(async ({ input }: any) => {
							// Only ever open URLs on the DeepEcom origin.
							const allowed = new URL(input.config.deepecomUrl).origin;
							if (new URL(input.job.syncUrl).origin !== allowed) {
								throw new Error(
									`syncUrl is not on ${allowed}: ${input.job.syncUrl}`
								);
							}
							const page = await input.browserContext.newPage();
							// Before goto: the console log can come at any moment.
							watchReconcile(page, input.reconcile);
							await page.bringToFront();
							await page.goto(input.job.syncUrl, {
								waitUntil: "domcontentloaded",
							});
							return page;
						}),
						input: ({ context }: any) => ({
							...context.input,
							reconcile: context.reconcile,
						}),
						onDone: {
							actions: [assign(({ event }: any) => ({ page: event.output }))],
							target: "fetchData",
						},
					},
				},
				fetchData: {
					invoke: {
						src: FetchDataMachine,
						input: ({ context }: any) => ({
							page: context.page,
							config: context.input.config,
						}),
						onDone: "tallyConfig",
					},
				},
				tallyConfig: {
					invoke: {
						src: TallyConfigMachine,
						input: ({ context }: any) => ({
							page: context.page,
							config: context.input.config,
						}),
						onDone: "ledgerTable",
					},
				},
				ledgerTable: {
					invoke: {
						src: LedgerTableMachine,
						input: ({ context }: any) => ({
							page: context.page,
							config: context.input.config,
						}),
						onDone: "ledgerPost",
					},
				},
				ledgerPost: {
					invoke: {
						src: LedgerPostMachine,
						input: ({ context }: any) => ({
							page: context.page,
							config: context.input.config,
						}),
						onDone: "sync",
					},
				},
				sync: {
					invoke: {
						src: SyncMachine,
						input: ({ context }: any) => ({
							page: context.page,
							config: context.input.config,
						}),
						onDone: "#collectReconcile",
					},
				},
			},
		},
		// The reconciliation log normally arrives before "Completed" enables; give
		// it a few seconds more, then move on (the job is still done without it).
		collectReconcile: {
			id: "collectReconcile",
			invoke: {
				src: fromPromise(async ({ input }: any) => {
					await waitForReconcile(
						input.reconcile,
						input.input.config.reconcileWaitMs ?? 0
					);
				}),
				input: ({ context }: any) => context,
				onDone: "closePage",
				onError: "closePage",
			},
		},
		closePage: {
			id: "closePage",
			invoke: {
				src: fromPromise(async ({ input }: any) => {
					await input.page?.close();
				}),
				input: ({ context }: any) => context,
				onDone: "succeeded",
				onError: "succeeded",
			},
		},
		// On failure: keep a screenshot for debugging, then close the tab.
		failed: {
			invoke: {
				src: fromPromise(async ({ input }: any) => {
					if (!input.page) return;
					await mkdir("artifacts", { recursive: true });
					const name = String(input.input.job._id).replace(/[^\w.-]/g, "_");
					await input.page.screenshot({
						path: `artifacts/${name}-${Date.now()}.png`,
						fullPage: true,
					});
					await input.page.close();
				}),
				input: ({ context }: any) => context,
				onDone: "failedEnd",
				onError: "failedEnd",
			},
		},
		succeeded: { type: "final" },
		failedEnd: { type: "final" },
	},
});
