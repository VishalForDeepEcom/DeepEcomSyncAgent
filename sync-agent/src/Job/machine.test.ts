import { describe, expect, it } from "vitest";
import { createActor, toPromise } from "xstate";
import { JobMachine } from "./machine";

// Fake wizard page: (config form) -> canvas table -> post screen -> sync screen.
const makeBrowserContext = (options: { breakAt?: string; startAtForm?: boolean } = {}) => {
	const wizard = {
		stage: options.startAtForm ? "form" : "table",
		spaces: 0,
		fills: 0,
		currentRow: 0,
		selected: [0, 0],
		checked: new Set<number>(),
		closed: false,
		// Hidden table: col 1 marketplace, 2 type, 3 create checkbox, 4 create value.
		grid: [
			{ marketplace: "AMAZON IN", type: "Party", value: "AMAZON IN" },
			{ marketplace: "AMAZON IN", type: "TDS", value: "AMAZON IN TDS" },
		],
		editing: false,
		buffer: "",
		rowCount: 3, // aria-rowcount: header + 2 rows
	};
	const cellText = (col: number, row: number) => {
		const r = wizard.grid[row];
		if (!r) return undefined;
		if (col === 1) return r.marketplace;
		if (col === 2) return r.type;
		if (col === 3) return wizard.checked.has(row) ? "true" : "false";
		return r.value;
	};
	const button = () => {
		if (wizard.stage === "form")
			return { label: "Retry", enabled: wizard.fills >= 4 };
		if (wizard.stage === "table")
			return {
				label: "Next",
				// Empty pending (Assigned only) -> wizard enables Next immediately.
				enabled: wizard.grid.length === 0 || wizard.checked.size >= 2,
			};
		if (wizard.stage === "post") return { label: "Next", enabled: true };
		return { label: "Completed", enabled: true };
	};
	const visible = (selector: string) => {
		if (options.breakAt === "fetch")
			return selector === 'text="Technical issue faced."';
		if (wizard.stage === "form") return selector === 'text="Tally Configuration"';
		if (wizard.stage === "table")
			return selector === 'canvas[data-testid="data-grid-canvas"]';
		if (wizard.stage === "post")
			return selector === 'text="Successfully Created New Ledger"';
		return selector === 'text="Expenses Synced Successfully"';
	};
	const click = async (name: any) => {
		const matches =
			name instanceof RegExp ? name.test(button().label) : name === "Next";
		if (!matches) return;
		wizard.stage =
			wizard.stage === "form"
				? "table"
				: wizard.stage === "table"
					? "post"
					: "sync";
	};
	const page = {
		goto: async () => {},
		bringToFront: async () => {},
		waitForTimeout: async () => {},
		screenshot: async () => {},
		close: async () => {
			wizard.closed = true;
		},
		keyboard: {
			type: async (text: string) => {
				wizard.buffer += text;
			},
			press: async (key: string) => {
				if (wizard.editing) {
					if (key === "Control+A") return;
					if (key === "Backspace") wizard.buffer = "";
					if (key === "Enter") {
						wizard.grid[wizard.selected[1]].value = wizard.buffer;
						wizard.editing = false;
					}
					return;
				}
				// Enter on the value cell opens the editor
				if (key === "Enter" && wizard.selected[0] === 4) {
					wizard.editing = true;
					wizard.buffer = wizard.grid[wizard.selected[1]].value;
					return;
				}
				if (key === "ArrowRight") wizard.selected[0]++;
				if (key === "ArrowLeft") wizard.selected[0]--;
				if (key === "ArrowDown") wizard.selected[1]++;
				// Enter toggles the selected checkbox cell
				if (key === "Enter" && wizard.selected[0] === 3) {
					const row = wizard.selected[1];
					if (wizard.checked.has(row)) wizard.checked.delete(row);
					else wizard.checked.add(row);
				}
			},
		},
		locator: (selector: string) => {
			const isEditor =
				selector.includes("input") ||
				selector.includes("textarea") ||
				selector.includes("gdg");
			const tip = () => ({
				waitFor: async ({ state }: any) => {
					if (isEditor) {
						if (state === "visible" && !wizard.editing) throw new Error("no editor");
						if (state === "detached" && wizard.editing) throw new Error("editor stuck");
					}
				},
				click: async () => {},
				fill: async (text: string) => {
					wizard.buffer = text;
				},
				inputValue: async () => wizard.buffer,
				press: async (key: string) => {
					await page.keyboard.press(key);
				},
				isVisible: async () => visible(selector),
				boundingBox: async () => ({ x: 0, y: 0, width: 800, height: 400 }),
				evaluate: async (fn: any, value?: any) => {
					if (isEditor && typeof value === "string") {
						wizard.buffer = value;
						return;
					}
					return typeof fn === "function" ? fn({}) : 0;
				},
				getAttribute: async () =>
					selector.includes("aria-selected")
						? `glide-cell-${wizard.selected[0]}-${wizard.selected[1]}`
						: String(wizard.rowCount),
			});
			return {
				textContent: async () => {
					const m = /glide-cell-(\d+)-(\d+)/.exec(selector)!;
					return cellText(Number(m[1]), Number(m[2]));
				},
				first: tip,
				last: tip,
				evaluateAll: async (fn: any) => {
					if (selector.includes("aria-selected"))
						return fn([
							{ id: `glide-cell-${wizard.selected[0]}-${wizard.selected[1]}` },
						]);
					return fn(
						wizard.grid.flatMap((_, row) =>
							[1, 2, 3, 4].map((col) => ({
								id: `glide-cell-${col}-${row}`,
								textContent: ` ${cellText(col, row)} `,
							}))
						)
					);
				},
			};
		},
		// Columns: marker 0-32, Marketplace 32-182, Type 182-347, checkbox 347-387.
		// A click toggles the checkbox only near its middle (367 +- 10).
		mouse: {
			position: [0, 0],
			move: async (x: number, y: number) => {
				page.mouse.position = [x, y];
			},
			down: async () => {},
			up: async () => {
				await page.mouse.click(page.mouse.position[0], page.mouse.position[1]);
			},
			click: async (x: number, y: number) => {
				const col = x < 32 ? 0 : x < 182 ? 1 : x < 347 ? 2 : x < 387 ? 3 : 4;
				const row = Math.floor((y - 36) / 34);
				wizard.selected = [col, row];
				if (col === 3 && Math.abs(x - 367) <= 10) wizard.checked.add(row);
			},
			dblclick: async (x: number, y: number) => {
				await page.mouse.click(x, y);
				wizard.editing = true;
				wizard.buffer = wizard.grid[wizard.selected[1]]?.value ?? "";
			},
		},
		getByTestId: (testId: string) => {
			const row = Number(testId.split("-")[3]);
			return {
				waitFor: async () => {},
				focus: async () => {
					wizard.currentRow = row;
				},
				dispatchEvent: async () => {},
				textContent: async () => (wizard.checked.has(row) ? "true" : "false"),
			};
		},
		getByPlaceholder: () => ({
			fill: async () => {
				wizard.fills++;
			},
		}),
		getByRole: (role: string, roleOptions: any) => {
			if (role === "combobox") return { nth: () => ({ click: async () => {} }) };
			if (role === "option")
				return {
					click: async () => {
						wizard.fills++;
					},
				};
			const name = roleOptions?.name;
			// Pending / Assigned tabs on the ledger screen
			if (
				name instanceof RegExp
					? name.test("Pending")
					: name === "Pending"
			) {
				const tab = {
					isVisible: async () => true,
					click: async () => {},
				};
				return { first: () => tab, click: tab.click, isVisible: tab.isVisible };
			}
			const target = {
				isVisible: async () => true,
				innerText: async () => button().label,
				isEnabled: async () => button().enabled,
				click: () => click(name),
			};
			return { first: () => target, click: target.click };
		},
	};
	return { wizard, browserContext: { newPage: async () => page } };
};

const config = {
	deepecomUrl: "https://dev.deepecom.com",
	stepTimeoutMs: 5000,
	syncTimeoutMs: 5000,
	mappingMaxRows: 10,
	tallyConfig: {
		protocol: "http",
		address: "144.79.227.33",
		port: "9949",
		versionLabel: "Tally 6 Multiple GST E-Invoicing",
	},
};
const job = {
	_id: "1::UEX::2026-03",
	// token = base64 of routeType=tally&module=UEX&clientId=1&company=X&mode=Automated
	syncUrl:
		"https://dev.deepecom.com/accounting/tally?token=cm91dGVUeXBlPXRhbGx5Jm1vZHVsZT1VRVgmY2xpZW50SWQ9MSZjb21wYW55PVgmbW9kZT1BdXRvbWF0ZWQ=",
};

describe("JobMachine", () => {
	it("runs the wizard to the end", async () => {
		const { wizard, browserContext } = makeBrowserContext();
		const actor = createActor(JobMachine, {
			input: { browserContext, job, config },
		});
		actor.start();
		const output: any = await toPromise(actor);
		expect(output).toEqual({
		jobId: job._id,
		status: "done",
		error: "",
		reconciliation: null,
	});
		expect(wizard.stage).toBe("sync");
		expect([...wizard.checked].sort()).toEqual([0, 1]);
		expect(wizard.closed).toBe(true);
	}, 30000);

	it("runs a UST (settlements) job through the same wizard", async () => {
		const { wizard, browserContext } = makeBrowserContext();
		const ustJob = {
			_id: "1002::UST::2026-03",
			// token = base64 of the real UST token: module=UST&clientId=1002&mode=Manual (no sellerGSTNo)
			syncUrl:
				"https://dev.deepecom.com/accounting/tally?token=cm91dGVUeXBlPXRhbGx5Jm1vZHVsZT1VU1QmY2xpZW50SWQ9MTAwMiZjb21wYW55PVBVTVBNT00mc3RhcnREYXRlPTIwMjYtMDMtMDEmZW5kRGF0ZT0yMDI2LTAzLTMxJnBlcmlvZFJhbmdlPWZhbHNlJnN0YXR1cz1QRU5ESU5HJm1vZGU9TWFudWFsJm1hcmtldHBsYWNlPXVuZGVmaW5lZA==",
		};
		const actor = createActor(JobMachine, {
			input: { browserContext, job: ustJob, config },
		});
		actor.start();
		const output: any = await toPromise(actor);
		expect(output.status).toBe("done");
		expect(wizard.stage).toBe("sync");
		// client 1002 -> Amazon party ledger renamed, other rows untouched
		expect(wizard.grid.map((r) => r.value)).toEqual(["Samp002mh", "AMAZON IN TDS"]);
	}, 30000);

	it("names the Amazon party ledger by client id", async () => {
		const names: [number, string | null][] = [
			[998, null], // below 1000: default stays
			[1000, "Samp000mh"],
			[1001, "Samp001mh"],
			[1099, "Samp099mh"],
			[1100, "Samp1100mh"],
			[1140, "Samp1140mh"],
		];
		for (const [clientId, want] of names) {
			const { wizard, browserContext } = makeBrowserContext();
			const actor = createActor(JobMachine, {
				input: { browserContext, job: { ...job, clientId }, config },
			});
			actor.start();
			const output: any = await toPromise(actor);
			expect(output.status).toBe("done");
			expect(wizard.grid[0].value).toBe(want ?? "AMAZON IN");
			expect(wizard.grid[1].value).toBe("AMAZON IN TDS");
		}
	}, 60000);

	it("skips mapping when Pending is empty (everything Assigned)", async () => {
		const { wizard, browserContext } = makeBrowserContext();
		wizard.grid = [];
		// header only
		wizard.rowCount = 1;
		const actor = createActor(JobMachine, {
			input: { browserContext, job: { ...job, clientId: 1140 }, config },
		});
		actor.start();
		const output: any = await toPromise(actor);
		expect(output.status).toBe("done");
		// Never opened an editor / never toggled create boxes
		expect(wizard.checked.size).toBe(0);
		expect(wizard.editing).toBe(false);
		expect(wizard.stage).toBe("sync");
	}, 30000);

	it("leaves a non-Amazon party ledger alone", async () => {
		const { wizard, browserContext } = makeBrowserContext();
		wizard.grid[0].marketplace = "FLIPKART";
		wizard.grid[0].value = "FLIPKART";
		const actor = createActor(JobMachine, {
			input: { browserContext, job: { ...job, clientId: 1140 }, config },
		});
		actor.start();
		const output: any = await toPromise(actor);
		expect(output.status).toBe("done");
		expect(wizard.grid[0].value).toBe("FLIPKART");
	}, 30000);

	it("fills the Tally config form and clicks Retry", async () => {
		const { wizard, browserContext } = makeBrowserContext({ startAtForm: true });
		const actor = createActor(JobMachine, {
			input: { browserContext, job, config },
		});
		actor.start();
		const output: any = await toPromise(actor);
		expect(output.status).toBe("done");
		expect(wizard.fills).toBe(4);
		expect(wizard.stage).toBe("sync");
	}, 30000);

	it("fails when the wizard shows an error screen", async () => {
		const { browserContext } = makeBrowserContext({ breakAt: "fetch" });
		const actor = createActor(JobMachine, {
			input: { browserContext, job, config },
		});
		actor.start();
		const output: any = await toPromise(actor);
		expect(output.status).toBe("failed");
		expect(output.error).toContain("01_FetchData");
	}, 30000);

	it("refuses a syncUrl on another origin", async () => {
		const { browserContext } = makeBrowserContext();
		const actor = createActor(JobMachine, {
			input: {
				browserContext,
				job: { _id: "x", syncUrl: "https://evil.example.com/a" },
				config,
			},
		});
		actor.start();
		const output: any = await toPromise(actor);
		expect(output.status).toBe("failed");
		expect(output.error).toContain("syncUrl is not on");
	}, 30000);

	it("fails clearly for a module the agent does not support yet", async () => {
		const { browserContext } = makeBrowserContext();
		// token = base64 of routeType=tally&module=ZZZ
		const actor = createActor(JobMachine, {
			input: {
				browserContext,
				job: {
					_id: "x",
					syncUrl:
						"https://dev.deepecom.com/accounting/tally?token=cm91dGVUeXBlPXRhbGx5Jm1vZHVsZT1aWlo=",
				},
				config,
			},
		});
		actor.start();
		const output: any = await toPromise(actor);
		expect(output.status).toBe("failed");
		expect(output.error).toContain('Unsupported module "ZZZ"');
	}, 30000);
});
