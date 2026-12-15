import { createMachine } from "xstate";
import { FetchDataMachine } from "../../steps/01_FetchData/machine";
import { TallyConfigMachine } from "../../steps/02_TallyConfig/machine";
import { LedgerTableMachine } from "../../steps/03_Ledger/table/machine";
import { LedgerPostMachine } from "../../steps/03_Ledger/post/machine";
import { SyncMachine } from "../../steps/04_Sync/machine";

// UST (Settlements) wizard: fetchData -> tallyConfig -> ledgerTable -> ledgerPost -> sync.
// Mirrors Tally web app: features/accounting-page/Tally/UST/machine.ts, which reuses
// USR/02_TallyConfig and Settlements/{03_Ledger,04_Sync,05_Reconcile}. Those screens
// match the UEX ones (same "Tally Configuration" form, same grid with the create
// checkbox in column 3, same "Completed" button), so the steps are shared.
// The wizard logs "Settlement reconcile table [...]" at the end; reconcile.ts reads it.
// input: { page, config }. Fails by throwing, the Job machine catches it.
export const USTMachine = createMachine({
	initial: "fetchData",
	states: {
		fetchData: {
			invoke: {
				src: FetchDataMachine,
				input: ({ context }: any) => ({
					page: context.page,
					config: context.config,
				}),
				onDone: "tallyConfig",
			},
		},
		tallyConfig: {
			invoke: {
				src: TallyConfigMachine,
				input: ({ context }: any) => ({
					page: context.page,
					config: context.config,
				}),
				onDone: "ledgerTable",
			},
		},
		ledgerTable: {
			invoke: {
				src: LedgerTableMachine,
				input: ({ context }: any) => ({
					page: context.page,
					config: context.config,
					clientId: context.clientId,
				}),
				onDone: "ledgerPost",
			},
		},
		ledgerPost: {
			invoke: {
				src: LedgerPostMachine,
				input: ({ context }: any) => ({
					page: context.page,
					config: context.config,
				}),
				onDone: "sync",
			},
		},
		sync: {
			invoke: {
				src: SyncMachine,
				input: ({ context }: any) => ({
					page: context.page,
					config: context.config,
				}),
				onDone: "done",
			},
		},
		done: { type: "final" },
	},
	context: ({ input }: { input: any }) => ({
		page: input.page,
		config: input.config,
		clientId: input.clientId,
	}),
});
