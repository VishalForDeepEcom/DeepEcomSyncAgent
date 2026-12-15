import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, type Job, type Session } from "../api";
import { useLayout } from "../components/Layout";
import { monthLabel, STATUS_PILL } from "../helpers";

const POLL_MS = 2000;

export default function JobList() {
	const navigate = useNavigate();
	const { agentReady } = useLayout();
	const [session, setSession] = useState<Session>(null);
	const [jobs, setJobs] = useState<Job[]>([]);
	const [loaded, setLoaded] = useState(false);
	const [error, setError] = useState("");

	const refresh = useCallback(async () => {
		try {
			const data = await api.jobs();
			setSession(data.session);
			setJobs(data.jobs);
			setError("");
		} catch (e) {
			setError((e as Error).message);
		} finally {
			setLoaded(true);
		}
	}, []);

	useEffect(() => {
		refresh();
		const timer = setInterval(refresh, POLL_MS);
		return () => clearInterval(timer);
	}, [refresh]);

	const act = (fn: () => Promise<unknown>) => async () => {
		try {
			await fn();
			await refresh();
		} catch (e) {
			setError((e as Error).message);
		}
	};

	const count = (...s: Job["status"][]) => jobs.filter((j) => s.includes(j.status)).length;
	const drafts = count("DRAFT");
	const summary = [
		`${count("DONE")} done`,
		count("RUNNING") > 0 && `${count("RUNNING")} running`,
		count("NEEDS_HELP") > 0 && `${count("NEEDS_HELP")} needs help`,
		count("FAILED") > 0 && `${count("FAILED")} failed`,
		`${count("DRAFT", "QUEUED")} pending`,
	]
		.filter(Boolean)
		.join(", ");

	const title = session ? `${({ EX: "Expenses", ST: "Settlements" } as Record<string, string>)[session.module] ?? session.module}, ${monthLabel(session.period)}` : "Jobs";

	return (
		<>
			<div className="card hero">
				<div>
					<h1>{title}</h1>
					<div className="sub">
						{jobs.length} job{jobs.length === 1 ? "" : "s"}, run one at a time. {summary}.
					</div>
				</div>
				<div className="actions">
					{drafts > 0 && (
						<button
							className="btn primary"
							disabled={!agentReady}
							title={
								agentReady
									? undefined
									: "Start the agent VM and wait until the agent is ready"
							}
							onClick={act(api.startRun)}
						>
							Start run
						</button>
					)}
					<button className="btn" onClick={() => navigate("/new")}>
						New run
					</button>
				</div>
			</div>

			{drafts > 0 && !agentReady && (
				<div className="note">
					Agent is not ready. Use <strong>Start VM</strong> in the sidebar, then wait
					until it shows Agent ready before starting the run.
				</div>
			)}
			{error && <div className="error">{error}</div>}

			<div className="card jobs" style={{ overflow: "hidden" }}>
				<div className="title">Jobs</div>
				{loaded && jobs.length === 0 && (
					<div className="empty">
						No jobs yet. <Link to="/new">Start a new run</Link>.
					</div>
				)}
				{jobs.map((job, i) => {
					const pill = STATUS_PILL[job.status];
					return (
						<div className="job" key={job._id}>
							<span className="n">{i + 1}</span>
							<div className="body">
								<div className="who">
									{job.clientName} <span>{job.clientId}</span>
								</div>
								<div className="msg">{job.error || job.message}</div>
							</div>
							{job.status === "NEEDS_HELP" && (
								<button className="btn primary" onClick={act(() => api.resumeJob(job._id))}>
									Resume
								</button>
							)}
							{job.status === "FAILED" && (
								<button className="btn" onClick={act(() => api.resumeJob(job._id))}>
									Retry
								</button>
							)}
							{(job.status === "DRAFT" || job.status === "QUEUED") && (
								<button className="btn" onClick={act(() => api.removeJob(job._id))}>
									Remove
								</button>
							)}
							<span className={`pill ${pill.cls}`}>{pill.label}</span>
						</div>
					);
				})}
			</div>

			{drafts > 0 && (
				<div className="note">Jobs are Pending until you press Start run. The agent ignores them until then.</div>
			)}
		</>
	);
}
