import { mkdir } from "node:fs/promises";
import { assign, createMachine, fromPromise } from "xstate";
import { UEXMachine } from "../modules/UEX/machine";
import { USTMachine } from "../modules/UST/machine";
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
		module: "",
		clientId: "" as string | number,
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
							// The wizard module (UEX, UST, ...) is inside the base64 token.
							const token =
								new URL(input.job.syncUrl).searchParams.get("token") ?? "";
							const params = new URLSearchParams(
								Buffer.from(token, "base64").toString("utf8")
							);
							// The queue job carries clientId; fall back to the token's.
							return {
								page,
								module: params.get("module") ?? "",
								clientId: input.job.clientId ?? params.get("clientId") ?? "",
							};
						}),
						input: ({ context }: any) => ({
							...context.input,
							reconcile: context.reconcile,
						}),
						onDone: {
							actions: [
								assign(({ event }: any) => ({
									page: event.output.page,
									module: event.output.module,
									clientId: event.output.clientId,
								})),
							],
							target: "pickModule",
						},
					},
				},
				// Which wizard is on the other end of the syncUrl? One state per module.
				pickModule: {
					always: [
						{ guard: ({ context }: any) => context.module === "UEX", target: "UEX" },
						{ guard: ({ context }: any) => context.module === "UST", target: "UST" },
						{ target: "unsupportedModule" },
					],
				},
				UST: {
					invoke: {
						src: USTMachine,
						input: ({ context }: any) => ({
							page: context.page,
							config: context.input.config,
							clientId: context.clientId,
						}),
						onDone: "#collectReconcile",
					},
				},
				UEX: {
					invoke: {
						src: UEXMachine,
						input: ({ context }: any) => ({
							page: context.page,
							config: context.input.config,
							clientId: context.clientId,
						}),
						onDone: "#collectReconcile",
					},
				},
				unsupportedModule: {
					invoke: {
						src: fromPromise(async ({ input }: any) => {
							throw new Error(
								`Unsupported module "${input.module}" in syncUrl token`
							);
						}),
						input: ({ context }: any) => ({ module: context.module }),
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
