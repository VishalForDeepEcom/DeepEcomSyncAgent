import { assign, createMachine, fromPromise } from "xstate";

// Reusable actor for every mapping screen (same grid UI in all modules).
// The grid is a canvas. A checkbox cell is toggled by pressing Enter on it, so the
// agent drives it with the keyboard like a user:
//   click the first Marketplace cell -> ArrowRight to the checkbox column ->
//   Enter (toggle) -> ArrowDown -> Enter -> ... down to the last row.
// Enter must be pressed exactly once per row: pressing it twice un-ticks the box.
//
// glide-data-grid keeps a hidden accessibility table next to the canvas:
// <td data-testid="glide-cell-{col}-{row}" aria-selected="true|false"> with the
// cell value as text ("true"/"false" for checkboxes). Its text only updates once
// the selection has moved away from the cell, so it is only read at the very end,
// and only when "Next" is still disabled.
//
// input: { page, cellColumn: number, maxRows: number, name: string }
// cellColumn is the glide column of the checkbox (3 = glide-cell-3-{row}).
export const MappingTableMachine = createMachine({
	context: ({ input }: { input: any }) => ({ input, row: 0, rows: 0 }),
	initial: "checkNext",
	states: {
		// Nothing pending -> Next is already enabled.
		checkNext: {
			invoke: {
				src: fromPromise(async ({ input }: any) => {
					await input.page.waitForTimeout(250);
					const button = input.page
						.getByRole("button", { name: /^(Next|Retry|Completed)$/ })
						.first();
					return {
						enabled: (await button.isVisible()) && (await button.isEnabled()),
					};
				}),
				input: ({ context }: any) => context.input,
				onDone: [
					{ guard: ({ event }: any) => event.output.enabled, target: "done" },
					{ target: "focus" },
				],
			},
		},
		// Click the first Marketplace cell, move right to the checkbox column and
		// report which cell the grid says is selected, plus the number of rows.
		focus: {
			invoke: {
				src: fromPromise(async ({ input }: any) => {
					await input.page.bringToFront();
					const box = await input.page
						.locator('canvas[data-testid="data-grid-canvas"]')
						.first()
						.boundingBox();
					// x: inside the first (150px) column, right of the row-marker column
					// y: header (36px) + half of the first row (34px)
					await input.page.mouse.click(box.x + 100, box.y + 53);
					await input.page.waitForTimeout(200);
					for (let i = 0; i < input.cellColumn - 1; i++) {
						await input.page.keyboard.press("ArrowRight");
					}
					await input.page.waitForTimeout(200);
					const selected = await input.page
						.locator('td[aria-selected="true"]')
						.evaluateAll((cells: any[]) => cells.map((cell) => cell.id));
					const rowCount = Number(
						await input.page
							.locator('table[role="grid"]')
							.first()
							.getAttribute("aria-rowcount")
					);
					return {
						selected,
						// aria-rowcount includes the header row
						rows: Number.isFinite(rowCount)
							? Math.min(rowCount - 1, input.maxRows)
							: input.maxRows,
					};
				}),
				input: ({ context }: any) => context.input,
				onDone: [
					{
						guard: ({ event, context }: any) =>
							event.output.selected.includes(
								`glide-cell-${context.input.cellColumn}-0`
							),
						actions: [assign(({ event }: any) => ({ rows: event.output.rows }))],
						target: "enter",
					},
					{ target: "wrongCell" },
				],
			},
		},
		// Enter on the selected checkbox cell, once.
		enter: {
			invoke: {
				src: fromPromise(async ({ input }: any) => {
					await input.page.keyboard.press("Enter");
					await input.page.waitForTimeout(150);
				}),
				input: ({ context }: any) => context.input,
				onDone: [
					{
						guard: ({ context }: any) => context.row + 1 < context.rows,
						actions: [assign(({ context }: any) => ({ row: context.row + 1 }))],
						target: "down",
					},
					{ target: "flush" },
				],
			},
		},
		down: {
			invoke: {
				src: fromPromise(async ({ input }: any) => {
					await input.page.keyboard.press("ArrowDown");
					await input.page.waitForTimeout(150);
				}),
				input: ({ context }: any) => context.input,
				onDone: "enter",
			},
		},
		// Move the selection off the last checkbox so the grid commits its value.
		flush: {
			invoke: {
				src: fromPromise(async ({ input }: any) => {
					await input.page.keyboard.press("ArrowLeft");
					await input.page.waitForTimeout(300);
				}),
				input: ({ context }: any) => context.input,
				onDone: "verify",
			},
		},
		verify: {
			invoke: {
				src: fromPromise(async ({ input }: any) => {
					await input.page.waitForTimeout(250);
					const button = input.page
						.getByRole("button", { name: /^(Next|Retry|Completed)$/ })
						.first();
					return {
						enabled: (await button.isVisible()) && (await button.isEnabled()),
					};
				}),
				input: ({ context }: any) => context.input,
				onDone: [
					{ guard: ({ event }: any) => event.output.enabled, target: "done" },
					{ target: "notAllTicked" },
				],
			},
		},
		done: { type: "final" },
		wrongCell: {
			invoke: {
				src: fromPromise(async ({ input }: any) => {
					const selected = await input.page
						.locator('td[aria-selected="true"]')
						.evaluateAll((cells: any[]) => cells.map((cell) => cell.id));
					throw new Error(
						`${input.name}: expected glide-cell-${input.cellColumn}-0 to be selected, selected: [${selected.join(", ")}]`
					);
				}),
				input: ({ context }: any) => context.input,
			},
		},
		// Next is still disabled: say which checkbox cells are not "true".
		notAllTicked: {
			invoke: {
				src: fromPromise(async ({ input }: any) => {
					const cells = await input.page
						.locator(`td[data-testid^="glide-cell-${input.cellColumn}-"]`)
						.evaluateAll((tds: any[]) =>
							tds.map((td) => ({ id: td.id, text: td.textContent.trim() }))
						);
					const notTrue = cells
						.filter((cell: any) => cell.text !== "true")
						.map((cell: any) => cell.id);
					// A human has to fix the mapping, so this parks the job as NEEDS_HELP.
					throw new Error(
						`NEEDS_HELP: ${input.name}: some mapping rows could not be ticked (Next still disabled after Enter on ${input.rows} rows). Fix the mapping on the VM, then press Resume. Not true: [${notTrue.join(", ")}] (${cells.length} checkbox cells in the page)`
					);
				}),
				input: ({ context }: any) => ({ ...context.input, rows: context.rows }),
			},
		},
	},
});
