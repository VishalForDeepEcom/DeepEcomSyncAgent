import { useCallback, useEffect, useState } from "react";
import { NavLink, Outlet, useOutletContext } from "react-router-dom";
import { api, type ModuleInfo, type VmStatus } from "../api";
import { useAuth } from "../auth";
import VmPanel, { isAgentReady } from "./VmPanel";

export type LayoutContext = {
	module: ModuleInfo | undefined;
	agentReady: boolean;
};

export const useLayout = () => useOutletContext<LayoutContext>();

export default function Layout() {
	const { user, signOut } = useAuth();
	const [modules, setModules] = useState<ModuleInfo[]>([]);
	const [selected, setSelected] = useState<string>("");
	const [vm, setVm] = useState<VmStatus | null>(null);
	const onStatus = useCallback((next: VmStatus | null) => setVm(next), []);
	const agentReady = isAgentReady(vm);

	useEffect(() => {
		api.modules().then((list) => {
			setModules(list);
			setSelected((cur) => cur || list.find((m) => m.enabled)?.code || "");
		});
	}, []);

	return (
		<div className="app">
			<div className="rail">
				<div className="avatar">DE</div>
				<div className="spacer" />
				<button className="btn" style={{ padding: "0 8px", height: 32 }} onClick={signOut}>
					Out
				</button>
			</div>
			<aside className="sidebar">
				<div className="brand">Tally sync automation</div>
				<nav className="nav">
					<NavLink to="/new">New run</NavLink>
					<NavLink to="/jobs">Jobs</NavLink>
					<NavLink to="/results">Results</NavLink>
				</nav>
				<div className="label">Agent VM</div>
				<VmPanel onStatus={onStatus} />
				<div className="label">Module</div>
				{modules.map((m) => (
					<button
						key={m.code}
						className={`tile${selected === m.code ? " active" : ""}`}
						aria-pressed={selected === m.code}
						disabled={!m.enabled}
						title={m.enabled ? undefined : "Not available yet"}
						onClick={() => setSelected(m.code)}
					>
						<div className="code">{m.code}</div>
						<div className="name">{m.name}</div>
					</button>
				))}
				<div className="user">
					{user?.email}
					<div>
						<a href="#" onClick={(e) => { e.preventDefault(); signOut(); }}>
							Log out
						</a>
					</div>
				</div>
			</aside>
			<main>
				<Outlet
					context={
						{
							module: modules.find((m) => m.code === selected),
							agentReady,
						} satisfies LayoutContext
					}
				/>
			</main>
		</div>
	);
}
