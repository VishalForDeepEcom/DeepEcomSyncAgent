// Static users for now (no user database yet). Only DeepEcomAdmin users on a
// deepecom.com email can use the app, same rule as the Tally web app.
// TODO: move to the users collection / Azure AD B2C. Do not ship real passwords in code.
export type StaticUser = {
	email: string;
	password: string;
	role: string;
	name: string;
};

export const USERS: StaticUser[] = [
	{
		email: "admin@deepecom.com",
		password: "change-me",
		role: "DeepEcomAdmin",
		name: "Admin",
	},
	{
		// Exists to show the "not authorized" path.
		email: "viewer@deepecom.com",
		password: "change-me",
		role: "User",
		name: "Viewer",
	},
];
