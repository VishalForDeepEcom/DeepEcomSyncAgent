import cookieParser from "cookie-parser";
import express, {
	type NextFunction,
	type Request,
	type Response,
} from "express";
import {
	googleCallback,
	googleStart,
	logout,
	me,
	requireAdmin,
} from "./auth";
import { config } from "./config";
import { router as jobsRouter } from "./jobs";
import { router as resultsRouter } from "./results";

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "100kb" }));
app.use(cookieParser());

// The SPA is served from another origin in dev; Vite proxies /api, so this only
// matters when the SPA calls the API directly.
app.use((req, res, next) => {
	res.setHeader("Access-Control-Allow-Origin", config.corsOrigin);
	res.setHeader("Access-Control-Allow-Credentials", "true");
	res.setHeader("Access-Control-Allow-Headers", "Content-Type");
	res.setHeader("Access-Control-Allow-Methods", "GET,POST,DELETE,OPTIONS");
	if (req.method === "OPTIONS") return void res.sendStatus(204);
	next();
});

app.get("/api/auth/google", googleStart);
app.get("/api/auth/google/callback", (req, res, next) => {
	void googleCallback(req, res).catch(next);
});
app.post("/api/auth/logout", logout);
app.get("/api/auth/me", (req, res, next) => {
	void me(req, res).catch(next);
});
app.use("/api", requireAdmin, jobsRouter);
app.use("/api", requireAdmin, resultsRouter);

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
	console.error("[api]", err);
	res.status(500).json({ error: "Internal error" });
});

app.listen(config.port, () => {
	console.log(`[api] listening on http://localhost:${config.port}`);
});
