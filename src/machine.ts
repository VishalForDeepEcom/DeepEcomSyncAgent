import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { assign, createMachine, fromPromise } from "xstate";
import { JobMachine } from "./Job/machine";

// Agent: start the browser, make sure DeepEcom and Tally are logged in, run the
// jobs one after another. Logging in is manual for now.
export const AgentMachine = createMachine(
	{
		context: () => ({
			config: {
				jobsFile: process.env.JOBS_FILE ?? "jobs.json",
				userDataDir: process.env.USER_DATA_DIR ?? "./browser-profile",
				extensionPath: process.env.EXTENSION_PATH ?? "",
				deepecomUrl: process.env.DEEPECOM_URL ?? "https://dev.deepecom.com",
				tallyCloudUrl: process.env.TALLY_CLOUD_URL ?? "",
				tallyConfig: {
					protocol: process.env.TALLY_PROTOCOL ?? "http",
					address: process.env.TALLY_ADDRESS ?? "",
					port: process.env.TALLY_PORT ?? "",
					versionLabel: process.env.TALLY_VERSION_LABEL ?? "",
				},
				loginRetryMs: Number(process.env.LOGIN_RETRY_MS ?? 10000),
				stepTimeoutMs: Number(process.env.STEP_TIMEOUT_MS ?? 180000),
				syncTimeoutMs: Number(process.env.SYNC_TIMEOUT_MS ?? 1800000),
				mappingMaxRows: Number(process.env.MAPPING_MAX_ROWS ?? 200),
			},
			jobs: [] as any[],
			index: 0,
			results: [] as any[],
			browserContext: undefined as any,
		}),
		output: ({ context }: any) => context.results,
		initial: "loadJobs",
		states: {
			loadJobs: {
				invoke: {
					src: fromPromise(async ({ input }: any) =>
						JSON.parse(await readFile(input.jobsFile, "utf8"))
					),
					input: ({ context }: any) => context.config,
					onDone: {
						actions: [assign(({ event }: any) => ({ jobs: event.output }))],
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
						await first.goto(input.deepecomUrl);
						if (input.tallyCloudUrl) {
							const second = await browserContext.newPage();
							await second.goto(input.tallyCloudUrl);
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
					{
						guard: ({ context }: any) => context.index >= context.jobs.length,
						target: "closeBrowser",
					},
					{ target: "checkDeepEcom" },
				],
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
							({ event }: any) =>
								console.log(`[agent] waiting for login: ${event.error.message}`),
						],
						target: "waitForLogin",
					},
				},
			},
			checkTally: {
				invoke: {
					src: fromPromise(async ({ input }: any) => {
						const { protocol, address, port } = input.tallyConfig;
						const res = await fetch(`${protocol}://${address}:${port}/`, {
							signal: AbortSignal.timeout(5000),
						});
						const text = await res.text();
						if (!text.includes("TallyPrime Server is Running")) {
							throw new Error("Tally is not logged in / not running");
						}
					}),
					input: ({ context }: any) => context.config,
					onDone: "runJob",
					onError: {
						actions: [
							({ event }: any) =>
								console.log(`[agent] waiting for login: ${event.error.message}`),
						],
						target: "waitForLogin",
					},
				},
			},
			waitForLogin: {
				after: { LOGIN_RETRY: "checkDeepEcom" },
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
							})),
						],
						target: "pickJob",
					},
				},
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
