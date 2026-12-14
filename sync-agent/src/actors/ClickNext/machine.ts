import { createMachine, fromPromise } from "xstate";

// Reusable actor. Waits until the wizard's bottom-right button is enabled and
// shows `label`, then clicks it (or only waits when `click` is false).
// If the button turns into "Retry", the step has failed, unless `acceptRetry`
// is true (then Retry is clicked like Next).
//
// input: { page, label: "Next" | "Completed", click: boolean, acceptRetry?: boolean, timeout: number, name: string }
export const ClickNextMachine = createMachine(
	{
		context: ({ input }: { input: any }) => ({ input }),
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
								const button = input.page
									.getByRole("button", { name: /^(Next|Retry|Completed)$/ })
									.first();
								if (!(await button.isVisible())) {
									return { label: "", enabled: false };
								}
								return {
									label: (await button.innerText()).trim(),
									enabled: await button.isEnabled(),
								};
							}),
							input: ({ context }: any) => context.input,
							onDone: [
								{
									guard: ({ event, context }: any) =>
										event.output.enabled &&
										event.output.label === "Retry" &&
										!context.input.acceptRetry,
									target: "#retryShown",
								},
								{
									guard: ({ event, context }: any) =>
										event.output.enabled &&
										(event.output.label === context.input.label ||
											(context.input.acceptRetry &&
												event.output.label === "Retry")),
									target: "ready",
								},
								{ target: "wait" },
							],
						},
					},
					wait: {
						after: { 500: "poll" },
					},
					ready: {
						always: [
							{
								guard: ({ context }: any) => context.input.click,
								target: "clicking",
							},
							{ target: "#done" },
						],
					},
					clicking: {
						invoke: {
							src: fromPromise(async ({ input }: any) => {
								// the button currently shown and enabled: Next, or Retry when allowed
								await input.page
									.getByRole("button", {
										name: input.acceptRetry
											? new RegExp(`^(${input.label}|Retry)$`)
											: input.label,
										exact: !input.acceptRetry,
									})
									.first()
									.click();
							}),
							input: ({ context }: any) => context.input,
							onDone: "#done",
						},
					},
				},
			},
			done: { id: "done", type: "final" },
			retryShown: {
				id: "retryShown",
				invoke: {
					src: fromPromise(async ({ input }: any) => {
						throw new Error(`${input.name}: wizard is asking for Retry`);
					}),
					input: ({ context }: any) => context.input,
				},
			},
			timedOut: {
				invoke: {
					src: fromPromise(async ({ input }: any) => {
						throw new Error(
							`${input.name}: "${input.label}" button not enabled after ${input.timeout} ms`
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
