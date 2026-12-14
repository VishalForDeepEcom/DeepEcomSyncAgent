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
	};
	const button = () => {
		if (wizard.stage === "form")
			return { label: "Retry", enabled: wizard.fills >= 4 };
		if (wizard.stage === "table")
			return { label: "Next", enabled: wizard.checked.size >= 2 };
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
			press: async (key: string) => {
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
		locator: (selector: string) => ({
			first: () => ({
				isVisible: async () => visible(selector),
				boundingBox: async () => ({ x: 0, y: 0, width: 800, height: 400 }),
				evaluate: async () => 0, // scrollTop
				getAttribute: async () =>
					selector.includes("aria-selected")
						? `glide-cell-${wizard.selected[0]}-${wizard.selected[1]}`
						: "3", // aria-rowcount: header + 2 rows
			}),
			evaluateAll: async (fn: any) =>
				fn([{ id: `glide-cell-${wizard.selected[0]}-${wizard.selected[1]}` }]),
		}),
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
			const target = {
				isVisible: async () => true,
				innerText: async () => button().label,
				isEnabled: async () => button().enabled,
				click: () => click(roleOptions.name),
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
	syncUrl: "https://dev.deepecom.com/accounting/tally?token=abc",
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
});
