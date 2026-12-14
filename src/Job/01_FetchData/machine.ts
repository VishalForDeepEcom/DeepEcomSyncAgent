import { createMachine } from "xstate";
import { WaitForScreenMachine } from "../../actors/WaitForScreen/machine";

// Step 1: the wizard loads the data from MongoDB by itself.
// Done when the wizard has moved past "Fetching Data from Deep Server".
// input: { page, config }
export const FetchDataMachine = createMachine({
	context: ({ input }: { input: any }) => ({ input }),
	initial: "waitFetch",
	states: {
		waitFetch: {
			invoke: {
				src: WaitForScreenMachine,
				input: ({ context }: any) => ({
					page: context.input.page,
					name: "01_FetchData",
					timeout: context.input.config.stepTimeoutMs,
					success: [
						'text="Tally Configuration"',
						'text="Wrong Company Selected"',
						'text="Checking Your Tally"',
						'text="Make sure that correct company is opned"',
						'text="Verifying company for automated sync"',
						'text="Fetching your Existing Ledgers"',
						'text="Transforming Your Data"',
						'canvas[data-testid="data-grid-canvas"]',
					],
					failure: [
						'text="Technical issue faced."',
						'text="No Data Available"',
					],
				}),
				onDone: "done",
			},
		},
		done: { type: "final" },
	},
});
