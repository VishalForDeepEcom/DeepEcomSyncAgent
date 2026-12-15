import { assign, createMachine, fromPromise } from "xstate";
import { ClickNextMachine } from "../../actors/ClickNext/machine";

// Step 2: Tally config screen.
// - If the wizard already knows the Tally address (saved in localStorage by an
//   earlier run) it checks Tally by itself and moves on to the ledger screens.
// - If the config form is shown, fill protocol, address, port and Tally version,
//   click Next/Retry, then look again (max 3 tries).
// - "Wrong Company Selected" fails the job (the right company is not open).
// input: { page, config }
export const TallyConfigMachine = createMachine(
	{
		context: ({ input }: { input: any }) => ({ input, attempts: 0 }),
		initial: "waiting",
		states: {
			waiting: {
				id: "waiting",
				initial: "poll",
				after: {
					TIMEOUT: "timedOut",
				},
				states: {
					poll: {
						invoke: {
							src: fromPromise(async ({ input }: any) => {
								const ledger =
									(await input.page
										.locator('text="Fetching your Existing Ledgers"')
										.first()
										.isVisible()) ||
									(await input.page
										.locator('text="Transforming Your Data"')
										.first()
										.isVisible()) ||
									(await input.page
										.locator('canvas[data-testid="data-grid-canvas"]')
										.first()
										.isVisible());
								const wrong = await input.page
									.locator('text="Wrong Company Selected"')
									.first()
									.isVisible();
								const form = await input.page
									.locator('text="Tally Configuration"')
									.first()
									.isVisible();
								return {
									screen: ledger ? "ledger" : wrong ? "wrong" : form ? "form" : "none",
								};
							}),
							input: ({ context }: any) => context.input,
							onDone: [
								{
									guard: ({ event }: any) => event.output.screen === "ledger",
									target: "#done",
								},
								{
									guard: ({ event }: any) => event.output.screen === "wrong",
									target: "#wrongCompany",
								},
								{
									guard: ({ event, context }: any) =>
										event.output.screen === "form" && context.attempts >= 3,
									target: "#tooManyAttempts",
								},
								{
									guard: ({ event }: any) => event.output.screen === "form",
									target: "#protocol",
								},
								{ target: "wait" },
							],
						},
					},
					wait: {
						after: { 500: "poll" },
					},
				},
			},
			// Fill the form: protocol -> address -> port -> version -> Next/Retry
			protocol: {
				id: "protocol",
				invoke: {
					src: fromPromise(async ({ input }: any) => {
						await input.page.getByRole("combobox").nth(0).click();
						await input.page
							.getByRole("option", {
								name: input.config.tallyConfig.protocol,
								exact: true,
							})
							.click();
					}),
					input: ({ context }: any) => context.input,
					onDone: "address",
				},
			},
			address: {
				invoke: {
					src: fromPromise(async ({ input }: any) => {
						await input.page
							.getByPlaceholder("eg : 127.0.0.1")
							.fill(input.config.tallyConfig.address);
					}),
					input: ({ context }: any) => context.input,
					onDone: "port",
				},
			},
			port: {
				invoke: {
					src: fromPromise(async ({ input }: any) => {
						await input.page
							.getByPlaceholder("eg : 9000")
							.fill(input.config.tallyConfig.port);
					}),
					input: ({ context }: any) => context.input,
					onDone: "version",
				},
			},
			version: {
				invoke: {
					src: fromPromise(async ({ input }: any) => {
						await input.page.getByRole("combobox").nth(1).click();
						await input.page
							.getByRole("option", {
								name: input.config.tallyConfig.versionLabel,
								exact: true,
							})
							.click();
					}),
					input: ({ context }: any) => context.input,
					onDone: "clickButton",
				},
			},
			clickButton: {
				invoke: {
					src: ClickNextMachine,
					input: ({ context }: any) => ({
						page: context.input.page,
						name: "02_TallyConfig (next/retry)",
						label: "Next",
						acceptRetry: true,
						click: true,
						timeout: context.input.config.stepTimeoutMs,
					}),
					onDone: {
						actions: [
							assign(({ context }: any) => ({ attempts: context.attempts + 1 })),
						],
						target: "settle",
					},
				},
			},
			// Give the wizard a moment to leave the form before looking again.
			settle: {
				after: { 1500: "waiting" },
			},
			done: { id: "done", type: "final" },
			wrongCompany: {
				id: "wrongCompany",
				invoke: {
					src: fromPromise(async () => {
						// "NEEDS_HELP:" parks the job for a human instead of failing it.
						throw new Error(
							"NEEDS_HELP: Wrong company is open in Tally (Wrong Company Selected). Open the right company in Tally, then press Resume."
						);
					}),
				},
			},
			tooManyAttempts: {
				id: "tooManyAttempts",
				invoke: {
					src: fromPromise(async () => {
						throw new Error(
							"02_TallyConfig: config form still shown after 3 attempts (Tally not reachable?)"
						);
					}),
				},
			},
			timedOut: {
				invoke: {
					src: fromPromise(async ({ input }: any) => {
						throw new Error(
							`02_TallyConfig: timed out after ${input.config.stepTimeoutMs} ms`
						);
					}),
					input: ({ context }: any) => context.input,
				},
			},
		},
	},
	{
		delays: {
			TIMEOUT: ({ context }: any) => context.input.config.stepTimeoutMs,
		},
	}
);
