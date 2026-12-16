import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, type ClientRow, type Counts } from "../api";
import { useLayout } from "../components/Layout";
import { monthLabel, recentPeriods } from "../helpers";

const MONTH_NAMES = [
	"January", "February", "March", "April", "May", "June",
	"July", "August", "September", "October", "November", "December",
];
// Any month from 2020 up to the end of next year.
const thisYear = new Date().getFullYear();
const YEARS = Array.from({ length: thisYear + 1 - 2020 + 1 }, (_, i) => 2020 + i);

// Starts on last month, the usual one to sync.
const defaultPeriod = recentPeriods(1)[0];

export default function NewRun() {
	const { module } = useLayout();
	const navigate = useNavigate();
	const [period, setPeriod] = useState(defaultPeriod);
	const [clients, setClients] = useState<ClientRow[]>([]);
	const [loading, setLoading] = useState(false);
	const [counts, setCounts] = useState<Counts | null>(null);
	const [countsLoading, setCountsLoading] = useState(false);
	const [countsError, setCountsError] = useState("");
	const [retry, setRetry] = useState(0);
	const [selected, setSelected] = useState<Set<number>>(new Set());
	const [search, setSearch] = useState("");
	const [paste, setPaste] = useState("");
	const [pasteResult, setPasteResult] = useState<{ matched: number; missing: string[] } | null>(null);
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);

	// The client list is cheap and loads once.
	useEffect(() => {
		setLoading(true);
		api
			.clients()
			.then(setClients)
			.catch((e) => setError(e.message))
			.finally(() => setLoading(false));
	}, []);

	// Pending counts scan the transactions collection, so they load on their own
	// and never block the list. A failure only means counts are unknown.
	useEffect(() => {
		if (!module) return;
		let cancelled = false;
		setCounts(null);
		setCountsError("");
		setCountsLoading(true);
		setSelected(new Set());
		api
			.counts(module.code, period)
			.then((c) => !cancelled && setCounts(c))
			.catch((e) => !cancelled && setCountsError(e.message))
			.finally(() => !cancelled && setCountsLoading(false));
		return () => {
			cancelled = true;
		};
	}, [module?.code, period, retry]);

	const visible = useMemo(() => {
		const q = search.trim().toLowerCase();
		return clients.filter(
			(c) => !q || String(c.clientId).includes(q) || c.clientName.toLowerCase().includes(q)
		);
	}, [clients, search]);

	// Unknown counts (still loading, or failed) must not block selecting a client.
	const pendingOf = (c: ClientRow) => counts?.[c.clientId]?.pending;
	const selectable = (c: ClientRow) => counts === null || (pendingOf(c) ?? 0) > 0;

	const toggle = (id: number) =>
		setSelected((cur) => {
			const next = new Set(cur);
			next.has(id) ? next.delete(id) : next.add(id);
			return next;
		});

	const selectAll = () => {
		const ids = visible.filter(selectable).map((c) => c.clientId);
		const all = ids.length > 0 && ids.every((id) => selected.has(id));
		setSelected((cur) => {
			const next = new Set(cur);
			ids.forEach((id) => (all ? next.delete(id) : next.add(id)));
			return next;
		});
	};

	const applyPaste = () => {
		const tokens = paste.split(",").map((t) => t.trim()).filter(Boolean);
		const ids = new Set<number>();
		const missing: string[] = [];
		for (const t of tokens) {
			const lower = t.toLowerCase();
			const hit = clients.find(
				(c) => String(c.clientId) === t || c.clientName.toLowerCase() === lower
			);
			if (hit && selectable(hit)) ids.add(hit.clientId);
			else missing.push(hit ? `${t} (no pending records)` : t);
		}
		setSelected(ids);
		setPasteResult({ matched: ids.size, missing });
	};

	const copyIds = () => navigator.clipboard?.writeText([...selected].join(", "));

	const create = async () => {
		if (!module) return;
		setBusy(true);
		setError("");
		try {
			const current = await api.jobs();
			if (
				current.jobs.length > 0 &&
				!window.confirm("Starting a new run clears the current job list. Continue?")
			) {
				return;
			}
			await api.createSession(module.code, period, clients.filter((c) => selected.has(c.clientId)).map((c) => c.clientId));
			navigate("/jobs");
		} catch (e) {
			setError((e as Error).message);
		} finally {
			setBusy(false);
		}
	};

	const count = selected.size;

	return (
		<div className="page">
			<div className="card hero">
				<div>
					<h1>{module?.name ?? "New run"}</h1>
					<div className="sub">Pick a month, then the clients to sync.</div>
				</div>
				<div className="actions">
					<button className="btn" onClick={() => navigate("/jobs")}>
						View jobs
					</button>
				</div>
			</div>

			<div className="row">
				<strong>Period</strong>
				<select
					className="select"
					aria-label="Month"
					value={Number(period.slice(5))}
					onChange={(e) => setPeriod(`${period.slice(0, 4)}-${String(e.target.value).padStart(2, "0")}`)}
				>
					{MONTH_NAMES.map((name, i) => (
						<option key={name} value={i + 1}>
							{name}
						</option>
					))}
				</select>
				<select
					className="select"
					aria-label="Year"
					value={Number(period.slice(0, 4))}
					onChange={(e) => setPeriod(`${e.target.value}-${period.slice(5)}`)}
				>
					{YEARS.map((y) => (
						<option key={y} value={y}>
							{y}
						</option>
					))}
				</select>
			</div>

			<div className="card paste">
				<label htmlFor="ids">Paste clients</label>
				<div className="line">
					<input
						id="ids"
						className="input"
						placeholder="Client IDs or names, separated by commas"
						value={paste}
						onChange={(e) => setPaste(e.target.value)}
					/>
					<button className="btn" onClick={applyPaste} disabled={!paste.trim()}>
						Select these
					</button>
					<button className="btn" onClick={copyIds} disabled={count === 0}>
						Copy selected IDs
					</button>
				</div>
				{pasteResult && (
					<div className="hint">
						{pasteResult.matched} matched.{" "}
						{pasteResult.missing.length > 0 && (
							<span className="bad">Not selected: {pasteResult.missing.join(", ")}</span>
						)}
					</div>
				)}
			</div>

			{error && <div className="error">{error}</div>}
			{countsError && (
				<div className="error">
					Could not load pending counts ({countsError}). You can still select clients.{" "}
					<a href="#" onClick={(e) => { e.preventDefault(); setRetry((n) => n + 1); }}>
						Retry
					</a>
				</div>
			)}

			<div className="card list">
				<div className="head">
					<strong>Clients</strong>
					<input
						className="input round"
						aria-label="Search clients"
						placeholder="Search ID or name"
						value={search}
						onChange={(e) => setSearch(e.target.value)}
					/>
					<button className="btn" onClick={selectAll}>
						Select all
					</button>
				</div>
				<div className="list-body">
					{loading && <div className="empty">Loading clients...</div>}
					{!loading && visible.length === 0 && (
						<div className="empty">No clients found.</div>
					)}
					{!loading &&
						visible.map((c) => (
							<label
								key={c.clientId}
								className={`client${selectable(c) ? "" : " off"}`}
							>
								<input
									type="checkbox"
									checked={selected.has(c.clientId)}
									disabled={!selectable(c)}
									onChange={() => toggle(c.clientId)}
								/>
								<span className="id">{c.clientId}</span>
								<span className="name">{c.clientName}</span>
								<span className="count">
									{counts
										? `${pendingOf(c) ?? 0} pending`
										: countsLoading
											? "counting..."
											: "n/a"}
								</span>
							</label>
						))}
				</div>
			</div>

			<div className="card bar">
				<div>
					<strong>
						{count} client{count === 1 ? "" : "s"} selected
					</strong>
					<div className="sub">
						{module?.name}, {monthLabel(period)}
					</div>
				</div>
				<button className="btn primary" disabled={count === 0 || busy || !module} onClick={create}>
					Create {count} job{count === 1 ? "" : "s"}
				</button>
			</div>
		</div>
	);
}
