import { assign, createMachine, fromPromise } from "xstate";

// Reusable actor. Polls the wizard page until one of the `success` selectors is
// visible. Fails as soon as one of the `failure` selectors is visible, or when
// `timeout` runs out. A failure is thrown, so the parent machine receives an
// error event.
//
// input: { page, success: string[], failure: string[], timeout: number, name: string }
export const WaitForScreenMachine = createMachine(
	{
		context: ({ input }: { input: any }) => ({ input, failedSelector: "" }),
		initial: "active",
		states: {
			active: {
				initial: "poll",
				after: {
					TIMEOUT: "timedOut",
				},
				states: {
					poll: {
						invoke: {
							src: fromPromise(async ({ input }: any) => {
								let failed = "";
								for (const selector of input.failure) {
									if (await input.page.locator(selector).first().isVisible()) {
										failed = selector;
										break;
									}
								}
								let succeeded = false;
								for (const selector of input.success) {
									if (await input.page.locator(selector).first().isVisible()) {
										succeeded = true;
										break;
									}
								}
								return { failed, succeeded };
							}),
							input: ({ context }: any) => context.input,
							onDone: [
								{
									guard: ({ event }: any) => event.output.failed !== "",
									actions: [
										assign(({ event }: any) => ({
											failedSelector: event.output.failed,
										})),
									],
									target: "#failed",
								},
								{
									guard: ({ event }: any) => event.output.succeeded,
									target: "#done",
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
			done: { id: "done", type: "final" },
			failed: {
				id: "failed",
				invoke: {
					src: fromPromise(async ({ input }: any) => {
						throw new Error(
							`${input.name}: failure screen visible (${input.failedSelector})`
						);
					}),
					input: ({ context }: any) => ({
						name: context.input.name,
						failedSelector: context.failedSelector,
					}),
				},
			},
			timedOut: {
				invoke: {
					src: fromPromise(async ({ input }: any) => {
						throw new Error(
							`${input.name}: timed out after ${input.timeout} ms`
						);
					}),
					input: ({ context }: any) => context.input,
				},
			},
		},
	},
	{
		delays: {
			TIMEOUT: ({ context }: any) => context.input.timeout,
		},
	}
);
