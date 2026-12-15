import { createMachine } from "xstate";
import { FetchDataMachine } from "../../steps/01_FetchData/machine";
import { TallyConfigMachine } from "../../steps/02_TallyConfig/machine";
import { LedgerTableMachine } from "../../steps/03_Ledger/table/machine";
import { LedgerPostMachine } from "../../steps/03_Ledger/post/machine";
import { SyncMachine } from "../../steps/04_Sync/machine";

// UEX (Expenses) wizard: fetchData -> tallyConfig -> ledgerTable -> ledgerPost -> sync.
// Mirrors Tally web app: features/accounting-page/Tally/UEX/machine.ts
// input: { page, config }. Fails by throwing, the Job machine catches it.
export const UEXMachine = createMachine({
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
