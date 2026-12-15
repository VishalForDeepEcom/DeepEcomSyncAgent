import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { assign, createMachine, fromPromise } from "xstate";
import { JobMachine } from "./Job/machine";
import {
	claimNext,
	countByStatus,
	countMismatches,
	hasQueued,
	openQueue,
	reportResult,
	requeueStale,
} from "./queue";
import {
	clearLoginAlerts,
	notifyFailed,
	notifyLogin,
	notifyMismatch,
	notifyNeedsHelp,
	notifySummary,
	notifyTallyStartNeeded,
} from "./notify";

// Agent: start the browser, make sure DeepEcom and Tally are logged in, run the
// jobs one after another. Logging in is manual for now.
//
// Two modes:
//  - file mode (default): run every job in JOBS_FILE, then exit.
//  - queue mode (JOBS_MONGO_URI set): keep running, claim QUEUED jobs from the
//    Mongo jobs collection and write the outcome back onto each job.
export const AgentMachine = createMachine(
	{
		context: () => ({
			config: {
				jobsFile: process.env.JOBS_FILE ?? "jobs.json",
				queue: {
					uri: process.env.JOBS_MONGO_URI ?? "",
					db: process.env.JOBS_DB ?? "",
					coll: process.env.JOBS_COLL ?? "",
					resultsColl: process.env.RESULTS_COLL?.trim() || "syncResults",
					agentStatusColl:
						process.env.AGENT_STATUS_COLL?.trim() || "agentStatus",
					pollMs: Number(process.env.QUEUE_POLL_MS ?? 2000),
					leaseMs: Number(process.env.JOB_LEASE_MS ?? 2 * 60 * 60 * 1000),
				},
				userDataDir: process.env.USER_DATA_DIR ?? "./browser-profile",
				extensionPath: process.env.EXTENSION_PATH ?? "",
				deepecomUrl: process.env.DEEPECOM_URL ?? "https://dev.deepecom.com",
				tallyCloudUrl: process.env.TALLY_CLOUD_URL ?? "",
				tallyConfig: {
					protocol: process.env.TALLY_PROTOCOL ?? "http",
					address: process.env.TALLY_ADDRESS ?? "",
					port: process.env.TALLY_PORT ?? "",
					versionLabel: process.env.TALLY_VERSION_LABEL ?? "",
					// How long each Tally reachability probe waits before failing.
					checkTimeoutMs: Number(process.env.TALLY_CHECK_TIMEOUT_MS ?? 10_000),
				},
				loginRetryMs: Number(process.env.LOGIN_RETRY_MS ?? 10000),
				stepTimeoutMs: Number(process.env.STEP_TIMEOUT_MS ?? 180000),
				syncTimeoutMs: Number(process.env.SYNC_TIMEOUT_MS ?? 1800000),
				mappingMaxRows: Number(process.env.MAPPING_MAX_ROWS ?? 200),
				reconcileWaitMs: Number(process.env.RECONCILE_WAIT_MS ?? 10000),
			},
			jobs: [] as any[],
			index: 0,
			results: [] as any[],
			browserContext: undefined as any,
			queue: undefined as any,
			lastResult: undefined as any,
		}),
		output: ({ context }: any) => context.results,
		initial: "loadJobs",
		states: {
			loadJobs: {
				invoke: {
					src: fromPromise(async ({ input }: any) => {
						if (input.queue.uri) {
							if (!input.queue.db || !input.queue.coll) {
								throw new Error("JOBS_DB and JOBS_COLL must be set");
							}
							const queue = await openQueue(input.queue);
							// Jobs this machine was running when it last stopped.
							await requeueStale(queue, false);
							return { jobs: [], queue };
						}
						return {
							jobs: JSON.parse(await readFile(input.jobsFile, "utf8")),
							queue: undefined,
						};
					}),
					input: ({ context }: any) => context.config,
					onDone: {
						actions: [
							assign(({ event }: any) => ({
								jobs: event.output.jobs,
								queue: event.output.queue,
							})),
						],
						target: "launchBrowser",
					},
				},
			},
			launchBrowser: {
				invoke: {
					src: fromPromise(async ({ input }: any) => {
						if (!input.extensionPath) {
							throw new Error("EXTENSION_PATH is not set");
						}
						const browserContext = await chromium.launchPersistentContext(
							input.userDataDir,
							{
								headless: false,
								viewport: null,
								args: [
									`--disable-extensions-except=${input.extensionPath}`,
									`--load-extension=${input.extensionPath}`,
								],
							}
						);
						// Tabs for manual login.
						const first =
							browserContext.pages()[0] ?? (await browserContext.newPage());
						await first.goto(input.deepecomUrl, {
							waitUntil: "domcontentloaded",
							timeout: 120_000,
						});
						// Optional helper tab. Never kill the agent if Tally cloud is
						// unreachable from this host (common on a locked-down EC2).
						if (input.tallyCloudUrl) {
							try {
								const second = await browserContext.newPage();
								await second.goto(input.tallyCloudUrl, {
									waitUntil: "domcontentloaded",
									timeout: 30_000,
								});
							} catch (err: any) {
								console.warn(
									`[agent] TALLY_CLOUD_URL open failed (continuing): ${err?.message ?? err}`
								);
							}
						}
						return browserContext;
					}),
					input: ({ context }: any) => context.config,
					onDone: {
						actions: [
							assign(({ event }: any) => ({ browserContext: event.output })),
						],
						target: "pickJob",
					},
				},
			},
			pickJob: {
				always: [
					{ guard: ({ context }: any) => !!context.queue, target: "waitForJob" },
					{
						guard: ({ context }: any) => context.index >= context.jobs.length,
						target: "closeBrowser",
					},
					{ target: "checkDeepEcom" },
				],
			},
			// Queue mode: idle until a QUEUED job exists. Nothing is claimed yet, so
			// the logins are checked right before a job really starts.
			waitForJob: {
				invoke: {
					src: fromPromise(async ({ input }: any) => {
						const { queue, config } = input;
						let announced = false;
						for (;;) {
							await requeueStale(queue, true);
							if (await hasQueued(queue)) return;
							if (!announced) {
								console.log("[agent] waiting for queued jobs...");
								announced = true;
							}
							await new Promise((r) => setTimeout(r, config.queue.pollMs));
						}
					}),
					input: ({ context }: any) => context,
					onDone: "checkDeepEcom",
				},
			},
			claimJob: {
				invoke: {
					src: fromPromise(async ({ input }: any) =>
						claimNext(input.queue, input.config.queue.leaseMs)
					),
					input: ({ context }: any) => context,
					onDone: [
						// Another agent (or Remove in the SPA) got there first.
						{ guard: ({ event }: any) => !event.output, target: "waitForJob" },
						{
							actions: [
								assign(({ event }: any) => ({ jobs: [event.output], index: 0 })),
							],
							target: "runJob",
						},
					],
				},
			},
			// Both logins are checked by API, never through the UI.
			checkDeepEcom: {
				invoke: {
					src: fromPromise(async ({ input }: any) => {
						const url = new URL("/api/auth/session", input.config.deepecomUrl);
						const res = await input.browserContext.request.get(url.toString());
						if (!res.ok()) {
							throw new Error(
								`DeepEcom session check returned HTTP ${res.status()}`
							);
						}
						const body = await res.json();
						if (!body?.user || new Date(body.expires) <= new Date()) {
							throw new Error("DeepEcom is not logged in");
						}
					}),
					input: ({ context }: any) => context,
					onDone: "checkTally",
					onError: {
						actions: [
							({ event }: any) => {
								console.log(`[agent] waiting for login: ${event.error.message}`);
								void notifyLogin("DeepEcom is not logged in", event.error.message);
							},
						],
						target: "waitForLogin",
					},
				},
			},
			checkTally: {
				invoke: {
					src: fromPromise(async ({ input }: any) => {
						const { protocol, address, port, checkTimeoutMs } = input.tallyConfig;
						const url = `${protocol}://${address}:${port}/`;
						let res: Response;
						try {
							res = await fetch(url, {
								signal: AbortSignal.timeout(checkTimeoutMs),
							});
						} catch (err: any) {
							throw new Error(
								`Tally did not respond within ${checkTimeoutMs / 1000}s at ${url} (${err?.message ?? err})`
							);
						}
						const text = await res.text();
						if (!text.includes("TallyPrime Server is Running")) {
							throw new Error(
								`Tally is reachable at ${url} but not ready (company not logged in / server not running)`
							);
						}
					}),
					input: ({ context }: any) => context.config,
					onDone: [
						{
							guard: ({ context }: any) => !!context.queue,
							// Both logins are fine: the next outage should alert straight away.
							actions: [() => clearLoginAlerts()],
							target: "claimJob",
						},
						{ actions: [() => clearLoginAlerts()], target: "runJob" },
					],
					onError: {
						actions: [
							({ event }: any) => {
								console.log(`[agent] waiting for Tally: ${event.error.message}`);
								void notifyTallyStartNeeded(event.error.message);
							},
						],
						target: "waitForLogin",
					},
				},
			},
			waitForLogin: {
				after: { LOGIN_RETRY: "checkDeepEcom" },
			},
			// Queue mode: write the outcome back onto the job.
			reportJob: {
				invoke: {
					src: fromPromise(async ({ input }: any) => {
						const { queue, lastResult } = input;
						const outcome = await reportResult(queue, lastResult);
						// null: the job was removed or the session cleared meanwhile.
						if (!outcome) return;
						if (outcome.status === "NEEDS_HELP") {
							await notifyNeedsHelp(lastResult.job, outcome.reason);
						} else if (outcome.status === "FAILED") {
							await notifyFailed(lastResult.job, outcome.reason);
						} else if (outcome.status === "DONE" && outcome.summary?.hasMismatch) {
							// The job stays Done; a person is told about the numbers.
							await notifyMismatch(lastResult.job, outcome.summary, outcome.rows ?? []);
						}
						// Last job of the run: one summary.
						const counts = await countByStatus(queue);
						if (!counts.QUEUED && !counts.RUNNING && !counts.DRAFT) {
							await notifySummary(counts, await countMismatches(queue));
						}
					}),
					input: ({ context }: any) => context,
					onDone: "pickJob",
					onError: {
						actions: [
							({ event }: any) =>
								console.error(`[agent] could not report result: ${event.error?.message}`),
						],
						target: "pickJob",
					},
				},
			},
			runJob: {
				entry: [
					({ context }: any) =>
						console.log(
							`[agent] job ${context.index + 1}/${context.jobs.length}: ${context.jobs[context.index]._id}`
						),
				],
				invoke: {
					src: JobMachine,
					input: ({ context }: any) => ({
						browserContext: context.browserContext,
						job: context.jobs[context.index],
						config: context.config,
					}),
					onDone: {
						actions: [
							({ event }: any) =>
								console.log(
									`[agent] job ${event.output.jobId}: ${event.output.status}${event.output.error ? ` - ${event.output.error}` : ""}`
								),
							assign(({ context, event }: any) => ({
								results: [...context.results, event.output],
								index: context.index + 1,
								lastResult: { ...event.output, job: context.jobs[context.index] },
							})),
						],
						target: "afterJob",
					},
				},
			},
			afterJob: {
				always: [
					{ guard: ({ context }: any) => !!context.queue, target: "reportJob" },
					{ target: "pickJob" },
				],
			},
			closeBrowser: {
				invoke: {
					src: fromPromise(async ({ input }: any) => {
						await input.browserContext.close();
					}),
					input: ({ context }: any) => context,
					onDone: "finished",
					onError: "finished",
				},
			},
			finished: { type: "final" },
		},
	},
	{
		delays: {
			LOGIN_RETRY: ({ context }: any) => context.config.loginRetryMs,
		},
	}
);
