import { Fragment, useEffect, useState } from "react";
import { api, type ResultDoc, type ResultFilters } from "../api";
import { monthLabel } from "../helpers";

const inr = (n: number | undefined) =>
	n === undefined ? "-" : `\u20B9${n.toLocaleString("en-IN")}`;

const when = (iso: string | undefined) =>
	iso ? new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "-";

const STATUS: Record<ResultDoc["status"], { label: string; cls: string }> = {
	DONE: { label: "Done", cls: "pill-done" },
	NEEDS_HELP: { label: "Needs help", cls: "pill-help" },
	FAILED: { label: "Failed", cls: "pill-failed" },
};

const Reconciliation = ({ r }: { r: ResultDoc }) => {
	if (!r.summary) return <span className="pill pill-pending">No data</span>;
	return r.summary.hasMismatch ? (
		<span className="pill pill-failed">{r.summary.mismatched} mismatch</span>
	) : (
		<span className="pill pill-done">Matched</span>
	);
};

const Detail = ({ id }: { id: string }) => {
	const [doc, setDoc] = useState<ResultDoc | null>(null);
	const [error, setError] = useState("");

	useEffect(() => {
		api.result(id).then(setDoc).catch((e) => setError(e.message));
	}, [id]);

	if (error) return <div className="error">{error}</div>;
	if (!doc) return <div className="empty">Loading...</div>;
	return (
		<div className="detail">
			<div className="note">
				{doc.message}
				{doc.error ? ` (${doc.error})` : ""} - run {doc.runCount} time{doc.runCount === 1 ? "" : "s"}, last at{" "}
				{when(doc.finishedAt)}
				{doc.reconciledAt ? `, reconciliation captured ${when(doc.reconciledAt)}` : ""}
			</div>
			{!doc.rows || doc.rows.length === 0 ? (
				<div className="empty">No reconciliation data for this job.</div>
			) : (
				<table className="table">
					<thead>
						<tr>
							<th>Marketplace</th>
							<th>{doc.module === "ST" ? "Settlement" : "Transaction type"}</th>
							{doc.module !== "ST" && <th className="num">Transactions</th>}
							<th className="num">Exported data</th>
							<th className="num">Tally amount</th>
							<th className="num">Difference</th>
							<th>Status</th>
						</tr>
					</thead>
					<tbody>
						{doc.rows.map((row) => (
							<tr key={row.key} className={row.ok ? "" : "bad"}>
								<td>{row.marketplace}</td>
								<td>{row.transactionId ?? row.transactionType}</td>
								{doc.module !== "ST" && <td className="num">{row.transactions}</td>}
								<td className="num">{inr(row.dataAmount)}</td>
								<td className="num">{inr(row.tallyAmount)}</td>
								<td className="num">{inr(row.difference)}</td>
								<td>
									<span className={`pill ${row.ok ? "pill-done" : "pill-failed"}`}>{row.status}</span>
								</td>
							</tr>
						))}
					</tbody>
				</table>
			)}
		</div>
	);
};

const MODULE_NAMES: Record<string, string> = { EX: "Expenses", ST: "Settlements" };

const EMPTY: ResultFilters = { q: "", period: "", status: "", module: "", mismatch: false, page: 1 };

export default function Results() {
	const [filters, setFilters] = useState<ResultFilters>(EMPTY);
	// Typing in the search box should not fire a request per key.
	const [search, setSearch] = useState("");
	const [items, setItems] = useState<ResultDoc[]>([]);
	const [total, setTotal] = useState(0);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");
	const [open, setOpen] = useState<string | null>(null);

	useEffect(() => {
		const t = setTimeout(() => setFilters((f) => (f.q === search ? f : { ...f, q: search, page: 1 })), 350);
		return () => clearTimeout(t);
	}, [search]);

	useEffect(() => {
		let cancelled = false;
		setLoading(true);
		api
			.results(filters)
			.then((d) => {
				if (cancelled) return;
				setItems(d.items);
				setTotal(d.total);
				setError("");
			})
			.catch((e) => !cancelled && setError(e.message))
			.finally(() => !cancelled && setLoading(false));
		return () => {
			cancelled = true;
		};
	}, [filters]);

	const set = (patch: Partial<ResultFilters>) => setFilters((f) => ({ ...f, ...patch, page: 1 }));
	const pages = Math.max(1, Math.ceil(total / 25));

	return (
		<>
			<div className="card hero">
				<div>
					<h1>Results</h1>
					<div className="sub">
						Latest result for every client and month the agent has run. {total} result{total === 1 ? "" : "s"}.
					</div>
				</div>
			</div>

			<div className="card paste">
				<div className="line" style={{ flexWrap: "wrap", alignItems: "center" }}>
					<input
						className="input"
						style={{ minWidth: 220 }}
						placeholder="Search client ID or name"
						value={search}
						onChange={(e) => setSearch(e.target.value)}
					/>
					<input
						className="input"
						style={{ flex: "none", width: 170 }}
						type="month"
						aria-label="Month"
						value={filters.period}
						onChange={(e) => set({ period: e.target.value })}
					/>
					<select className="select" value={filters.module} onChange={(e) => set({ module: e.target.value })}>
						<option value="">All modules</option>
						<option value="EX">Expenses</option>
						<option value="ST">Settlements</option>
					</select>
					<select className="select" value={filters.status} onChange={(e) => set({ status: e.target.value })}>
						<option value="">All statuses</option>
						<option value="DONE">Done</option>
						<option value="NEEDS_HELP">Needs help</option>
						<option value="FAILED">Failed</option>
					</select>
					<label className="check">
						<input
							type="checkbox"
							checked={filters.mismatch}
							onChange={(e) => set({ mismatch: e.target.checked })}
						/>
						Mismatches only
					</label>
					<button className="btn" onClick={() => { setSearch(""); setFilters(EMPTY); }}>
						Clear
					</button>
				</div>
			</div>

			{error && <div className="error">{error}</div>}

			<div className="card list" style={{ overflowX: "auto" }}>
				<table className="table">
					<thead>
						<tr>
							<th>Client</th>
							<th>Module</th>
							<th>Month</th>
							<th>Status</th>
							<th>Reconciliation</th>
							<th className="num">Match rate</th>
							<th className="num">Exported</th>
							<th className="num">Difference</th>
							<th>Updated</th>
						</tr>
					</thead>
					<tbody>
						{items.map((r) => (
							<Fragment key={r._id}>
								<tr className="click" onClick={() => setOpen(open === r._id ? null : r._id)}>
									<td>
										<strong>{r.clientName}</strong> <span className="muted">{r.clientId}</span>
									</td>
									<td>{MODULE_NAMES[r.module] ?? r.module}</td>
									<td>{monthLabel(r.period)}</td>
									<td>
										<span className={`pill ${STATUS[r.status].cls}`}>{STATUS[r.status].label}</span>
									</td>
									<td>
										<Reconciliation r={r} />
									</td>
									<td className="num">{r.summary ? `${r.summary.matchRate}%` : "-"}</td>
									<td className="num">{inr(r.summary?.totalDataAmount)}</td>
									<td className="num">{inr(r.summary?.totalDifference)}</td>
									<td>{when(r.updatedAt)}</td>
								</tr>
								{open === r._id && (
									<tr>
										<td colSpan={9} className="detailcell">
											<Detail id={r._id} />
										</td>
									</tr>
								)}
							</Fragment>
						))}
					</tbody>
				</table>
				{loading && <div className="empty">Loading...</div>}
				{!loading && items.length === 0 && <div className="empty">No results match.</div>}
			</div>

			<div className="row" style={{ justifyContent: "flex-end" }}>
				<span className="note">
					Page {filters.page} of {pages}
				</span>
				<button className="btn" disabled={filters.page <= 1} onClick={() => setFilters((f) => ({ ...f, page: f.page - 1 }))}>
					Previous
				</button>
				<button className="btn" disabled={filters.page >= pages} onClick={() => setFilters((f) => ({ ...f, page: f.page + 1 }))}>
					Next
				</button>
			</div>
		</>
	);
}
