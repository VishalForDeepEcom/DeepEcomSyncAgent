// Modules shown in the SPA. Only enabled ones can be used to create jobs.
// `syncModule` is the module code the DeepEcom sync wizard expects in the URL token
// (the Tally web app uses the "unified" code: EX -> UEX).
export type ModuleDef = {
	code: string;
	name: string;
	syncModule: string;
	enabled: boolean;
	/** Env var holding the transactions collection used for the pending count. */
	collEnv?: string;
};

export const MODULES: ModuleDef[] = [
	{ code: "SR", name: "Sales refunds", syncModule: "USR", enabled: false },
	{ code: "DSR", name: "Daily sales refunds", syncModule: "UDSR", enabled: false },
	{ code: "PR", name: "Purchases", syncModule: "PR", enabled: false },
	{ code: "EX", name: "Expenses", syncModule: "UEX", enabled: true, collEnv: "TRANS_COLL_EX" },
	{ code: "ST", name: "Settlements", syncModule: "UST", enabled: true, collEnv: "TRANS_COLL_ST" },
];

export const findModule = (code: unknown) =>
	MODULES.find((m) => m.code === code && m.enabled);
