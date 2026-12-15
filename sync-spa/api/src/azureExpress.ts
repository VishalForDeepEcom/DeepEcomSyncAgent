import { Readable, Writable } from "node:stream";
import type {
	Cookie,
	HttpRequest,
	HttpResponseInit,
} from "@azure/functions";
import type { Express } from "express";

type HeaderMap = Record<string, string | string[] | undefined>;

const headerObject = (request: HttpRequest): HeaderMap => {
	const out: HeaderMap = {};
	for (const [key, value] of request.headers) {
		const existing = out[key];
		if (existing === undefined) out[key] = value;
		else if (Array.isArray(existing)) existing.push(value);
		else out[key] = [existing, value];
	}
	return out;
};

/** Parse a single Set-Cookie header into Azure Functions Cookie shape. */
const parseSetCookie = (raw: string): Cookie => {
	const parts = raw.split(";").map((p) => p.trim());
	const [nameValue, ...attrs] = parts;
	const eq = nameValue.indexOf("=");
	const name = eq === -1 ? nameValue : nameValue.slice(0, eq);
	const value = eq === -1 ? "" : nameValue.slice(eq + 1);
	const cookie: Cookie = { name, value };

	for (const attr of attrs) {
		const [k, v] = attr.split("=").map((s) => s.trim());
		const key = k.toLowerCase();
		if (key === "httponly") cookie.httpOnly = true;
		else if (key === "secure") cookie.secure = true;
		else if (key === "path" && v) cookie.path = v;
		else if (key === "domain" && v) cookie.domain = v;
		else if (key === "max-age" && v) cookie.maxAge = Number(v);
		else if (key === "samesite" && v) {
			const s = v.toLowerCase();
			if (s === "lax") cookie.sameSite = "Lax";
			else if (s === "strict") cookie.sameSite = "Strict";
			else if (s === "none") cookie.sameSite = "None";
		} else if (key === "expires" && v) {
			cookie.expires = new Date(v);
		}
	}
	return cookie;
};

/**
 * Run the Express app against an Azure Functions HTTP request and capture the
 * response (status, headers, cookies, body). Used by the SWA managed Function.
 */
export const handleWithExpress = async (
	expressApp: Express,
	request: HttpRequest
): Promise<HttpResponseInit> => {
	const url = new URL(request.url);
	// SWA serves Functions under /api; some hosts pass the path without that
	// prefix. Express routes are all /api/..., so normalize.
	let pathname = url.pathname;
	if (!pathname.startsWith("/api/") && pathname !== "/api") {
		pathname = `/api${pathname.startsWith("/") ? pathname : `/${pathname}`}`;
	}
	const bodyBuf = Buffer.from(await request.arrayBuffer());
	const headers = headerObject(request);

	return new Promise((resolve, reject) => {
		const req = Object.assign(
			Readable.from(bodyBuf.length ? [bodyBuf] : []),
			{
				method: request.method,
				url: `${pathname}${url.search}`,
				headers,
				connection: { encrypted: url.protocol === "https:" },
			}
		) as any;

		const chunks: Buffer[] = [];
		const resHeaders: HeaderMap = {};

		const res = new Writable({
			write(chunk, _enc, cb) {
				chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
				cb();
			},
		}) as any;

		res.statusCode = 200;
		res.headersSent = false;
		res.setHeader = (name: string, value: string | string[]) => {
			resHeaders[name.toLowerCase()] = value;
			return res;
		};
		res.getHeader = (name: string) => resHeaders[name.toLowerCase()];
		res.getHeaders = () => resHeaders;
		res.removeHeader = (name: string) => {
			delete resHeaders[name.toLowerCase()];
		};
		res.writeHead = (
			code: number,
			reasonOrHeaders?: string | HeaderMap,
			maybeHeaders?: HeaderMap
		) => {
			res.statusCode = code;
			const h =
				typeof reasonOrHeaders === "object"
					? reasonOrHeaders
					: maybeHeaders;
			if (h) {
				for (const [k, v] of Object.entries(h)) {
					resHeaders[k.toLowerCase()] = v as string | string[];
				}
			}
			res.headersSent = true;
			return res;
		};
		res.end = (chunk?: unknown, encodingOrCb?: unknown, maybeCb?: unknown) => {
			if (chunk !== undefined && chunk !== null && typeof chunk !== "function") {
				const enc =
					typeof encodingOrCb === "string" ? encodingOrCb : undefined;
				chunks.push(
					Buffer.isBuffer(chunk)
						? chunk
						: Buffer.from(String(chunk), enc as BufferEncoding | undefined)
				);
			}
			const cb =
				typeof encodingOrCb === "function"
					? encodingOrCb
					: typeof maybeCb === "function"
						? maybeCb
						: undefined;

			const body = Buffer.concat(chunks);
			const cookies: Cookie[] = [];
			const headersOut: Record<string, string> = {};

			for (const [k, v] of Object.entries(resHeaders)) {
				if (v === undefined) continue;
				if (k === "set-cookie") {
					const list = Array.isArray(v) ? v : [String(v)];
					for (const item of list) cookies.push(parseSetCookie(String(item)));
					continue;
				}
				headersOut[k] = Array.isArray(v) ? v.join(", ") : String(v);
			}

			// Drop content-length; Azure recalculates from the body we send.
			delete headersOut["content-length"];

			const contentType = headersOut["content-type"] ?? "";
			const isText =
				!body.length ||
				/json|text|xml|javascript|svg/i.test(contentType);

			resolve({
				status: res.statusCode || 200,
				headers: headersOut,
				cookies: cookies.length ? cookies : undefined,
				body: !body.length
					? undefined
					: isText
						? body.toString("utf8")
						: body,
			});
			if (cb) cb();
		};

		try {
			expressApp(req, res);
		} catch (err) {
			reject(err);
		}
	});
};
