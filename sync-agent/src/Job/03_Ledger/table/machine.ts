import { createMachine } from "xstate";
import { WaitForScreenMachine } from "../../../actors/WaitForScreen/machine";
import { MappingTableMachine } from "../../../actors/MappingTable/machine";
import { ClickNextMachine } from "../../../actors/ClickNext/machine";

// Step 3a: ledger mapping table. Tick "create" on every pending row, then Next.
// input: { page, config }
export const LedgerTableMachine = createMachine({
	context: ({ input }: { input: any }) => ({ input }),
	initial: "waitTable",
	states: {
		waitTable: {
			invoke: {
				src: WaitForScreenMachine,
				input: ({ context }: any) => ({
					page: context.input.page,
					name: "03_Ledger/table (wait table)",
					timeout: context.input.config.stepTimeoutMs,
					success: ['canvas[data-testid="data-grid-canvas"]'],
					failure: [],
				}),
				onDone: "mapping",
			},
		},
		mapping: {
			invoke: {
				src: MappingTableMachine,
				input: ({ context }: any) => ({
					page: context.input.page,
					name: "03_Ledger/table (mapping)",
					// glide-cell-3-{row} = the "create" checkbox column
					cellColumn: 3,
					maxRows: context.input.config.mappingMaxRows,
				}),
				onDone: "next",
			},
		},
		next: {
			invoke: {
				src: ClickNextMachine,
				input: ({ context }: any) => ({
					page: context.input.page,
					name: "03_Ledger/table (next)",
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
