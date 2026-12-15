import { usersColl, type UserDoc } from "./db";

export type { UserDoc };

export const findUserByEmail = async (
	email: string
): Promise<UserDoc | null> => {
	const normalized = email.trim().toLowerCase();
	if (!normalized) return null;
	return usersColl().findOne({ _id: normalized });
};
