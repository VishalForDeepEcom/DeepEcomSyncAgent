import { randomBytes } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { config } from "./config";
import { findUserByEmail } from "./users";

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
const STATE_COOKIE = "oauth_state";
const MAX_AGE_MS = 12 * 60 * 60 * 1000;

export type SessionUser = { email: string; name: string; role: string };

const cookieBase = () =>
	({
		httpOnly: true,
		sameSite: "lax" as const,
		secure: config.cookieSecure,
		path: "/",
	});

const spaRedirect = (path: string) => {
	const base = config.appUrl.replace(/\/+$/, "");
	return `${base}${path.startsWith("/") ? path : `/${path}`}`;
};

const setSessionCookie = (res: Response, user: SessionUser) => {
	const token = jwt.sign(user, config.jwtSecret, { expiresIn: "12h" });
	res.cookie(COOKIE, token, {
		...cookieBase(),
		maxAge: MAX_AGE_MS,
	});
};

/** Start Google OAuth — browser hits this via the SPA origin (/api proxy). */
export const googleStart = (_req: Request, res: Response) => {
	const state = randomBytes(24).toString("hex");
	res.cookie(STATE_COOKIE, state, {
		...cookieBase(),
		maxAge: 10 * 60 * 1000,
	});
	const params = new URLSearchParams({
		client_id: config.google.clientId,
		redirect_uri: config.google.redirectUri,
		response_type: "code",
		scope: "openid email profile",
		state,
		access_type: "online",
		prompt: "select_account",
		// Hint Workspace domain; still enforced server-side after callback.
		hd: "deepecom.com",
	});
	res.redirect(
		`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`
	);
};

type GoogleTokenResponse = {
	access_token?: string;
	error?: string;
	error_description?: string;
};

type GoogleUserInfo = {
	email?: string;
	email_verified?: boolean | string;
	name?: string;
};

const failLogin = (res: Response, message: string) => {
	res.clearCookie(STATE_COOKIE, cookieBase());
	const q = new URLSearchParams({ error: message });
	res.redirect(spaRedirect(`/login?${q.toString()}`));
};

/** Google redirects here (through SPA origin so the session cookie is same-site). */
export const googleCallback = async (req: Request, res: Response) => {
	const code = String(req.query.code ?? "");
	const state = String(req.query.state ?? "");
	const expected = String(req.cookies?.[STATE_COOKIE] ?? "");
	res.clearCookie(STATE_COOKIE, cookieBase());

	if (req.query.error) {
		failLogin(res, "Google sign-in was cancelled.");
		return;
	}
	if (!code || !state || !expected || state !== expected) {
		failLogin(res, "Invalid Google sign-in state. Try again.");
		return;
	}

	let accessToken = "";
	try {
		const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({
				code,
				client_id: config.google.clientId,
				client_secret: config.google.clientSecret,
				redirect_uri: config.google.redirectUri,
				grant_type: "authorization_code",
			}),
		});
		const tokenJson = (await tokenRes.json()) as GoogleTokenResponse;
		if (!tokenRes.ok || !tokenJson.access_token) {
			failLogin(
				res,
				tokenJson.error_description ||
					tokenJson.error ||
					"Google token exchange failed."
			);
			return;
		}
		accessToken = tokenJson.access_token;
	} catch {
		failLogin(res, "Could not reach Google. Try again.");
		return;
	}

	let googleEmail = "";
	let googleName = "";
	try {
		const infoRes = await fetch(
			"https://www.googleapis.com/oauth2/v3/userinfo",
			{ headers: { Authorization: `Bearer ${accessToken}` } }
		);
		const info = (await infoRes.json()) as GoogleUserInfo;
		if (!infoRes.ok || !info.email) {
			failLogin(res, "Google did not return an email.");
			return;
		}
		const verified =
			info.email_verified === true || info.email_verified === "true";
		if (!verified) {
			failLogin(res, "Google email is not verified.");
			return;
		}
		googleEmail = info.email.trim().toLowerCase();
		googleName = String(info.name ?? "").trim();
	} catch {
		failLogin(res, "Could not load Google profile.");
		return;
	}

	const known = await findUserByEmail(googleEmail);
	if (!known) {
		failLogin(res, "No DeepEcom account found for this Google email.");
		return;
	}
	if (!isAccountsAdmin(known._id, known.role)) {
		failLogin(
			res,
			"Not authorized. A DeepEcomAdmin account is required."
		);
		return;
	}

	const payload: SessionUser = {
		email: known._id,
		name: known.userDisplayName?.trim() || googleName || known._id,
		role: String(known.role),
	};
	setSessionCookie(res, payload);
	res.redirect(spaRedirect("/new"));
};

export const logout = (_req: Request, res: Response) => {
	res.clearCookie(COOKIE, cookieBase());
	res.json({ ok: true });
};

const readUser = async (req: Request): Promise<SessionUser | null> => {
	const token = req.cookies?.[COOKIE];
	if (!token) return null;
	try {
		const p = jwt.verify(token, config.jwtSecret) as SessionUser;
		const known = await findUserByEmail(String(p.email));
		if (!known || !isAccountsAdmin(known._id, known.role)) return null;
		return {
			email: known._id,
			name: known.userDisplayName?.trim() || p.name || known._id,
			role: String(known.role),
		};
	} catch {
		return null;
	}
};

export const me = async (req: Request, res: Response) => {
	const user = await readUser(req);
	if (!user) {
		res.status(401).json({ error: "Not logged in" });
		return;
	}
	res.json(user);
};

export const requireAdmin = async (
	req: Request,
	res: Response,
	next: NextFunction
) => {
	try {
		const user = await readUser(req);
		if (!user) {
			res.status(401).json({ error: "Not logged in" });
			return;
		}
		(req as any).user = user;
		next();
	} catch (err) {
		next(err);
	}
};
