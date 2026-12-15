import { createMachine } from "xstate";
import { WaitForScreenMachine } from "../../../actors/WaitForScreen/machine";
import { MappingTableMachine } from "../../../actors/MappingTable/machine";
import { ClickNextMachine } from "../../../actors/ClickNext/machine";

// Step 3a: ledger mapping table. Tick "create" on every pending row, then Next.
// input: { page, config, clientId }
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
					// Every client needs its own Amazon party ledger. Client ids below
					// 1000 keep the wizard's default name.
					//   1001 -> Samp001mh (1000-1099: last 3 digits), 1140 -> Samp1140mh
					renameRules:
						Number(context.input.clientId) >= 1000
							? [
									{
										marketplace: "AMAZON IN",
										type: "Party",
										value: `Samp${
											Number(context.input.clientId) < 1100
												? String(Number(context.input.clientId) % 1000).padStart(3, "0")
												: Number(context.input.clientId)
										}mh`,
									},
								]
							: [],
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
