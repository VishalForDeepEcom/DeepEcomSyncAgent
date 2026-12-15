import { createMachine } from "xstate";
import { WaitForScreenMachine } from "../../../actors/WaitForScreen/machine";
import { ClickNextMachine } from "../../../actors/ClickNext/machine";

// Step 3b: the wizard creates the ledgers in Tally. Wait for the success
// screen, then click Next.
// input: { page, config }
export const LedgerPostMachine = createMachine({
	context: ({ input }: { input: any }) => ({ input }),
	initial: "waitPosted",
	states: {
		waitPosted: {
			invoke: {
				src: WaitForScreenMachine,
				input: ({ context }: any) => ({
					page: context.input.page,
					name: "03_Ledger/post (wait posted)",
					timeout: context.input.config.stepTimeoutMs,
					success: ['text="Successfully Created New Ledger"'],
					failure: [],
				}),
				onDone: "next",
			},
		},
		next: {
			invoke: {
				src: ClickNextMachine,
				input: ({ context }: any) => ({
					page: context.input.page,
					name: "03_Ledger/post (next)",
					label: "Next",
					click: true,
					timeout: context.input.config.stepTimeoutMs,
				}),
				onDone: "done",
			},
		},
		done: { type: "final" },
	},
});
