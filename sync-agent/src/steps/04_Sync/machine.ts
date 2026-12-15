import { createMachine } from "xstate";
import { ClickNextMachine } from "../../actors/ClickNext/machine";

// Step 4: the wizard posts the vouchers (and reconciles them when the sync mode
// is syncAndReconcile). The only reliable "finished" signal is the bottom button
// turning into an enabled "Completed": the screen in the middle changes from
// "Syncing Expenses" to "Expenses Synced Successfully" and, with reconcile on,
// to the reconciliation report, so no single text is always shown.
// "Completed" is not clicked.
// input: { page, config }
export const SyncMachine = createMachine({
	context: ({ input }: { input: any }) => ({ input }),
	initial: "completed",
	states: {
		completed: {
			invoke: {
				src: ClickNextMachine,
				input: ({ context }: any) => ({
					page: context.input.page,
					name: "04_Sync (completed)",
					label: "Completed",
					click: false,
					timeout: context.input.config.syncTimeoutMs,
				}),
				onDone: "done",
			},
		},
		done: { type: "final" },
	},
});
