import "dotenv/config";

const need = (key: string) => {
	const value = process.env[key]?.trim();
	if (!value) throw new Error(`${key} is not set (see .env.example)`);
	return value;
};

const defaultUri = process.env.MONGO_URI?.trim();
const uriFor = (key: string) => {
	const value = process.env[key]?.trim() || defaultUri;
	if (!value) throw new Error(`${key} (or MONGO_URI) is not set`);
	return value;
};

const appUrl = (
	process.env.APP_URL?.trim() ||
	process.env.CORS_ORIGIN?.trim() ||
	"http://localhost:5173"
).replace(/\/+$/, "");

export const config = {
	port: Number(process.env.PORT || 4000),
	// Browser-facing origin of the SPA (Vite in dev / SWA in prod). OAuth
	// callback must land here so the session cookie is same-origin.
	appUrl,
	corsOrigin: process.env.CORS_ORIGIN?.trim() || appUrl,
	// HTTPS SWA URLs get Secure cookies; localhost stays non-secure for Vite.
	cookieSecure: appUrl.startsWith("https://"),
	jwtSecret: need("JWT_SECRET"),
	deepecomUrl: need("DEEPECOM_URL").replace(/\/+$/, ""),
	google: {
		clientId: need("GOOGLE_CLIENT_ID"),
		clientSecret: need("GOOGLE_CLIENT_SECRET"),
		redirectUri:
			process.env.GOOGLE_REDIRECT_URI?.trim() ||
			`${appUrl}/api/auth/google/callback`,
	},
	jobs: {
		uri: uriFor("JOBS_MONGO_URI"),
		db: need("JOBS_DB"),
		coll: need("JOBS_COLL"),
		// Holds the one document describing the current session.
		sessionColl: process.env.SESSION_COLL?.trim() || "session",
		// Persistent results written by the agent (same DB as the queue).
		resultsColl: process.env.RESULTS_COLL?.trim() || "syncResults",
	},
	users: {
		uri: uriFor("USERS_MONGO_URI"),
		db: need("USERS_DB"),
		coll: need("USERS_COLL"),
	},
	trans: {
		uri: uriFor("TRANS_MONGO_URI"),
		db: need("TRANS_DB"),
	},
	aws: {
		region: process.env.AWS_REGION?.trim() || "ap-southeast-2",
		accessKeyId: process.env.AWS_ACCESS_KEY_ID?.trim() || "",
		secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY?.trim() || "",
		instanceId: process.env.EC2_INSTANCE_ID?.trim() || "",
		// Agent heartbeat older than this is treated as dead.
		agentStaleMs: Number(process.env.AGENT_STALE_MS ?? 60_000),
		agentStatusColl:
			process.env.AGENT_STATUS_COLL?.trim() || "agentStatus",
	},
};
