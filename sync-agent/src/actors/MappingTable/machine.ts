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
// After the tick pass an optional rename pass edits "Create Value" cells (the text
// cell right after the checkbox; it is only editable once its checkbox is ticked):
//   for each rule { marketplace, type, value } the Pending rows with that marketplace
//   (col cellColumn-2) and type (col cellColumn-1) whose value (col cellColumn+1)
//   differs get: click first cell -> ArrowRight -> ArrowDown to the row -> Enter
//   (opens the editor) -> Ctrl+A, Backspace -> type -> Enter. At the end the values
//   are read back; a mismatch parks the job as NEEDS_HELP.
//
// input: { page, cellColumn: number, maxRows: number, name: string,
//          renameRules?: { marketplace: string, type: string, value: string }[] }
// cellColumn is the glide column of the checkbox (3 = glide-cell-3-{row}).
export const MappingTableMachine = createMachine({
	context: ({ input }: { input: any }) => ({
		input,
		row: 0,
		rows: 0,
		targets: [] as { row: number; value: string }[],
		t: 0,
	}),
	initial: "ensurePending",
	states: {
		// The wizard opens the Assigned tab when pending is empty. Mapping and
		// rename only apply to Pending, so switch there before touching the grid.
		ensurePending: {
			invoke: {
				src: fromPromise(async ({ input }: any) => {
					const pendingTab = input.page.getByRole("button", {
						name: /^Pending$/i,
					});
					if (await pendingTab.isVisible().catch(() => false)) {
						await pendingTab.click();
						await input.page.waitForTimeout(300);
					}
					const rowCount = Number(
						await input.page
							.locator('table[role="grid"]')
							.first()
							.getAttribute("aria-rowcount")
					);
					// aria-rowcount includes the header. 0 body rows = nothing to map.
					const rows = Number.isFinite(rowCount) ? Math.max(0, rowCount - 1) : -1;
					return { rows };
				}),
				input: ({ context }: any) => context.input,
				onDone: [
					{
						guard: ({ event }: any) => event.output.rows === 0,
						target: "done",
					},
					{ target: "checkNext" },
				],
			},
		},
		// All create boxes already ticked -> Next is enabled; still may need rename.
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
					{ guard: ({ event }: any) => event.output.enabled, target: "readRename" },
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
					{ guard: ({ event }: any) => event.output.enabled, target: "readRename" },
					{ target: "notAllTicked" },
				],
			},
		},
		// Rename pass. Read every row once from the hidden table and list the cells
		// that do not hold their wanted value yet (nothing to do without rules).
		readRename: {
			invoke: {
				src: fromPromise(async ({ input }: any) => {
					const rules: any[] = input.renameRules ?? [];
					if (rules.length === 0) return [];
					const cells: { id: string; text: string }[] = await input.page
						.locator('td[data-testid^="glide-cell-"]')
						.evaluateAll((tds: any[]) =>
							tds.map((td) => ({ id: td.id, text: td.textContent.trim() }))
						);
					const text = (col: number, row: number) =>
						cells.find((c) => c.id === `glide-cell-${col}-${row}`)?.text;
					const wanted: { row: number; value: string }[] = [];
					for (let row = 0; row < input.maxRows; row++) {
						const marketplace = text(input.cellColumn - 2, row);
						if (marketplace === undefined) break;
						const type = text(input.cellColumn - 1, row);
						const rule = rules.find(
							(r) => r.marketplace === marketplace && r.type === type
						);
						if (rule && text(input.cellColumn + 1, row) !== rule.value) {
							wanted.push({ row, value: rule.value });
						}
					}
					return wanted;
				}),
				input: ({ context }: any) => context.input,
				onDone: [
					{
						guard: ({ event }: any) => event.output.length === 0,
						target: "done",
					},
					{
						actions: [assign(({ event }: any) => ({ targets: event.output, t: 0 }))],
						target: "edit",
					},
				],
			},
		},
		// One cell per pass: start from the first cell every time so the position
		// never depends on where the previous edit left the selection.
		edit: {
			invoke: {
				src: fromPromise(async ({ input }: any) => {
					const page = input.page;
					const valueCol = input.cellColumn + 1;
					const valueCell = `glide-cell-${valueCol}-${input.target.row}`;
					const cell = page.locator(`td[data-testid="${valueCell}"]`);
					const box = await page
						.locator('canvas[data-testid="data-grid-canvas"]')
						.first()
						.boundingBox();
					// Marketplace cell, then right to Create Value, then down to the row.
					await page.mouse.click(box.x + 100, box.y + 53);
					await page.waitForTimeout(150);
					for (let i = 0; i < input.cellColumn; i++) {
						await page.keyboard.press("ArrowRight");
						await page.waitForTimeout(40);
					}
					for (let i = 0; i < input.target.row; i++) {
						await page.keyboard.press("ArrowDown");
						await page.waitForTimeout(40);
					}
					await page.waitForTimeout(200);
					const selected = await page
						.locator('td[aria-selected="true"]')
						.evaluateAll((tds: any[]) => tds.map((td) => td.id));
					if (!selected.includes(valueCell)) {
						throw new Error(
							`${input.name}: expected ${valueCell} to be selected before editing, selected: [${selected.join(", ")}]`
						);
					}
					// Enter opens the overlay. Glide keeps the value in React state
					// (tempValue); keyboard.type can change the DOM without updating
					// that state, so Enter would commit the old "AMAZON IN". fill()
					// fires real input events that update tempValue.
					await page.keyboard.press("Enter");
					const editor = page.locator(".gdg-input, input.gdg-input, [class*='gdg'] input").first();
					try {
						await editor.waitFor({ state: "visible", timeout: 3000 });
					} catch {
						// Fallback: double-click the Create Value cell on the canvas.
						// Columns are ~150 / 165 / 40 / 200...; value col starts ~355px
						// past the row marker. Row n is header (36) + n*34 + 17.
						const x = box.x + 32 + 150 + 165 + 40 + 100;
						const y = box.y + 36 + input.target.row * 34 + 17;
						await page.mouse.dblclick(x, y);
						try {
							await editor.waitFor({ state: "visible", timeout: 3000 });
						} catch {
							throw new Error(
								`NEEDS_HELP: ${input.name}: the cell editor did not open on ${valueCell} (is its create checkbox ticked?). Fix the cell on the VM, then press Resume.`
							);
						}
					}
					await editor.click();
					await editor.fill(input.target.value);
					await editor.press("Enter");
					await editor.waitFor({ state: "detached", timeout: 3000 }).catch(() => {});
					// Hidden td text only updates after the selection moves away, and
					// the React state can take a beat to land. Poll until it matches.
					await page.mouse.click(box.x + 100, box.y + 53);
					const deadline = Date.now() + 5000;
					let got = "";
					while (Date.now() < deadline) {
						got = ((await cell.textContent()) ?? "").trim();
						if (got === input.target.value) return;
						await page.waitForTimeout(200);
					}
					throw new Error(
						`NEEDS_HELP: ${input.name}: typed "${input.target.value}" into ${valueCell} but it stayed "${got}". Fix the cell on the VM, then press Resume.`
					);
				}),
				input: ({ context }: any) => ({
					...context.input,
					target: context.targets[context.t],
				}),
				onDone: [
					{
						guard: ({ context }: any) => context.t + 1 < context.targets.length,
						actions: [assign(({ context }: any) => ({ t: context.t + 1 }))],
						target: "edit",
					},
					{ target: "verifyRename" },
				],
			},
		},
		// Final pass: every target must still hold its value.
		verifyRename: {
			invoke: {
				src: fromPromise(async ({ input }: any) => {
					const page = input.page;
					const box = await page
						.locator('canvas[data-testid="data-grid-canvas"]')
						.first()
						.boundingBox();
					await page.mouse.click(box.x + 100, box.y + 53);
					await page.waitForTimeout(300);
					const bad: string[] = [];
					for (const t of input.targets) {
						const id = `glide-cell-${input.cellColumn + 1}-${t.row}`;
						const got = (
							await page.locator(`td[data-testid="${id}"]`).textContent()
						)?.trim();
						if (got !== t.value) bad.push(`${id}="${got}" (wanted "${t.value}")`);
					}
					if (bad.length > 0) {
						throw new Error(
							`NEEDS_HELP: ${input.name}: ledger names were not updated: ${bad.join(", ")}. Fix them on the VM, then press Resume.`
						);
					}
				}),
				input: ({ context }: any) => ({ ...context.input, targets: context.targets }),
				onDone: "done",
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
