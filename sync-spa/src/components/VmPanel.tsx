import { useCallback, useEffect, useState } from "react";
import { api, type VmStatus } from "../api";

export const isAgentReady = (vm: VmStatus | null | undefined) =>
	!!vm && vm.powerState === "running" && vm.agent.alive;

const labelFor = (vm: VmStatus | null, loading: boolean) => {
	if (loading && !vm) return "Checking VM…";
	if (!vm) return "VM status unknown";
	const power = vm.powerState;
	if (power === "pending") return "Starting VM…";
	if (power === "stopping") return "Stopping VM…";
	if (power === "stopped") return "VM stopped";
	if (power === "running") {
		if (vm.agent.alive) {
			const phase = vm.agent.status === "running" ? "busy" : "idle";
			const who = vm.agent.agentId ? ` · ${vm.agent.agentId}` : "";
			return `Agent ready (${phase})${who}`;
		}
		return "VM running, waiting for agent…";
	}
	return `VM: ${power}`;
};

const waitingHint =
	"Agent process is down. It should restart itself in ~15s if the boot task is installed; otherwise Stop VM → Start VM, or on the VM run Start-ScheduledTask DeepEcomSyncAgent.";

const transitioning = (vm: VmStatus | null) =>
	!!vm &&
	(vm.powerState === "pending" ||
		vm.powerState === "stopping" ||
		(vm.powerState === "running" && !vm.agent.alive));

type Props = {
	onStatus?: (vm: VmStatus | null) => void;
};

export default function VmPanel({ onStatus }: Props) {
	const [vm, setVm] = useState<VmStatus | null>(null);
	const [error, setError] = useState("");
	const [loading, setLoading] = useState(true);
	const [busy, setBusy] = useState(false);

	const apply = useCallback(
		(next: VmStatus | null) => {
			setVm(next);
			onStatus?.(next);
		},
		[onStatus]
	);

	const refresh = useCallback(async () => {
		try {
			const next = await api.vm();
			apply(next);
			setError("");
		} catch (e) {
			apply(null);
			setError((e as Error).message);
		} finally {
			setLoading(false);
		}
	}, [apply]);

	useEffect(() => {
		void refresh();
	}, [refresh]);

	// Always poll — keeps chip and Start run in sync; picks up agent death quickly.
	useEffect(() => {
		const ms = transitioning(vm) ? 4000 : 8000;
		const id = setInterval(() => void refresh(), ms);
		return () => clearInterval(id);
	}, [vm, refresh]);

	const start = async () => {
		setBusy(true);
		setError("");
		try {
			apply(await api.vmStart());
		} catch (e) {
			setError((e as Error).message);
		} finally {
			setBusy(false);
		}
	};

	const stop = async (force = false) => {
		setBusy(true);
		setError("");
		try {
			apply(await api.vmStop(force));
		} catch (e) {
			const msg = (e as Error).message;
			if (!force && /RUNNING/i.test(msg)) {
				if (window.confirm(`${msg}\n\nForce stop anyway?`)) {
					setBusy(false);
					await stop(true);
					return;
				}
			}
			setError(msg);
		} finally {
			setBusy(false);
		}
	};

	const power = vm?.powerState;
	const canStart =
		!busy && (power === "stopped" || power === "stopping" || !vm);
	const canStop = !busy && (power === "running" || power === "pending");
	const rdpHost = vm?.publicIp || vm?.publicDns || "";

	const copyRdp = async () => {
		if (!rdpHost) return;
		try {
			await navigator.clipboard.writeText(rdpHost);
		} catch {
			window.prompt("RDP address (copy):", rdpHost);
		}
	};

	return (
		<div className="vm-panel">
			<div className={`vm-chip${isAgentReady(vm) ? " on" : ""}`}>
				{labelFor(vm, loading)}
			</div>
			{rdpHost && power === "running" && (
				<button
					type="button"
					className="vm-rdp"
					title="Copy for Remote Desktop (mstsc). Password stays the same after Stop/Start."
					onClick={copyRdp}
				>
					RDP: {rdpHost}
				</button>
			)}
			{power === "running" && vm && !vm.agent.alive && (
				<div className="vm-hint">{waitingHint}</div>
			)}
			<div className="vm-actions">
				<button className="btn" disabled={!canStart} onClick={start}>
					Start VM
				</button>
				<button className="btn" disabled={!canStop} onClick={() => stop(false)}>
					Stop VM
				</button>
			</div>
			{error && <div className="vm-error">{error}</div>}
		</div>
	);
}
