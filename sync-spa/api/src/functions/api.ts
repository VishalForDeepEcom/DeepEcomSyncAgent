import {
	app,
	type HttpRequest,
	type HttpResponseInit,
	type InvocationContext,
} from "@azure/functions";
import { createApp } from "../app";
import { handleWithExpress } from "../azureExpress";

// One Express instance per cold start (same pattern as a normal Node server).
const expressApp = createApp();

export async function api(
	request: HttpRequest,
	context: InvocationContext
): Promise<HttpResponseInit> {
	try {
		return await handleWithExpress(expressApp, request);
	} catch (err) {
		context.error("api handler failed", err);
		return { status: 500, jsonBody: { error: "Internal error" } };
	}
}

// SWA exposes this at /api/* — catch-all so Express keeps its /api/... routes.
app.http("api", {
	methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"],
	authLevel: "anonymous",
	route: "{*segments}",
	handler: api,
});
