import { timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { config } from "./config";
import { USERS } from "./users";

// Same rule as the Tally web app (lib/accountsAdmin.ts).
export const isDeepEcomDomain = (email: string | undefined) => {
	const domain =
		String(email ?? "").trim().toLowerCase().split("@")[1] ?? "";
	return domain === "deepecom.com" || domain.endsWith(".deepecom.com");
};

export const isAdminRole = (role: unknown) =>
	String(role ?? "").trim().toLowerCase() === "deepecomadmin";

export const isAccountsAdmin = (email: string | undefined, role: unknown) =>
	isAdminRole(role) && isDeepEcomDomain(email);

const COOKIE = "sync_session";
const MAX_AGE_MS = 12 * 60 * 60 * 1000;

const safeEqual = (a: string, b: string) => {
	const x = Buffer.from(a);
	const y = Buffer.from(b);
	return x.length === y.length && timingSafeEqual(x, y);
};

export type SessionUser = { email: string; name: string; role: string };

export const login = (req: Request, res: Response) => {
	const email = String(req.body?.email ?? "").trim().toLowerCase();
	const password = String(req.body?.password ?? "");
	const user = USERS.find((u) => u.email.toLowerCase() === email);
	// Same message for unknown user and wrong password.
	if (!user || !safeEqual(user.password, password)) {
		res.status(401).json({ error: "Invalid email or password" });
		return;
	}
	if (!isAccountsAdmin(user.email, user.role)) {
		res.status(403).json({
			error: "Not authorized. A DeepEcomAdmin account is required.",
		});
		return;
	}
	const payload: SessionUser = {
		email: user.email,
		name: user.name,
		role: user.role,
	};
	const token = jwt.sign(payload, config.jwtSecret, { expiresIn: "12h" });
	res.cookie(COOKIE, token, {
		httpOnly: true,
		sameSite: "lax",
		maxAge: MAX_AGE_MS,
	});
	res.json(payload);
};

export const logout = (_req: Request, res: Response) => {
	res.clearCookie(COOKIE);
	res.json({ ok: true });
};

const readUser = (req: Request): SessionUser | null => {
	const token = req.cookies?.[COOKIE];
	if (!token) return null;
	try {
		const p = jwt.verify(token, config.jwtSecret) as SessionUser;
		// Re-check on every request so a changed role takes effect immediately.
		const known = USERS.find(
			(u) => u.email.toLowerCase() === String(p.email).toLowerCase()
		);
		if (!known || !isAccountsAdmin(known.email, known.role)) return null;
		return { email: known.email, name: known.name, role: known.role };
	} catch {
		return null;
	}
};

export const me = (req: Request, res: Response) => {
	const user = readUser(req);
	if (!user) {
		res.status(401).json({ error: "Not logged in" });
		return;
	}
	res.json(user);
};

export const requireAdmin = (
	req: Request,
	res: Response,
	next: NextFunction
) => {
	const user = readUser(req);
	if (!user) {
		res.status(401).json({ error: "Not logged in" });
		return;
	}
	(req as any).user = user;
	next();
};
