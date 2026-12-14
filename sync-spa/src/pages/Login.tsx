import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../auth";

export default function Login() {
	const { signIn } = useAuth();
	const navigate = useNavigate();
	const [email, setEmail] = useState("");
	const [password, setPassword] = useState("");
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);

	const submit = async (e: FormEvent) => {
		e.preventDefault();
		setBusy(true);
		setError("");
		try {
			await signIn(email, password);
			navigate("/new", { replace: true });
		} catch (err) {
			setError((err as Error).message);
		} finally {
			setBusy(false);
		}
	};

	return (
		<div className="login">
			<form className="card" onSubmit={submit}>
				<h1>Tally sync automation</h1>
				<div className="note">Sign in with your DeepEcom admin account.</div>
				{error && <div className="error">{error}</div>}
				<input
					className="input"
					type="email"
					placeholder="Email"
					autoComplete="username"
					value={email}
					onChange={(e) => setEmail(e.target.value)}
					required
				/>
				<input
					className="input"
					type="password"
					placeholder="Password"
					autoComplete="current-password"
					value={password}
					onChange={(e) => setPassword(e.target.value)}
					required
				/>
				<button className="btn primary" disabled={busy}>
					{busy ? "Signing in..." : "Sign in"}
				</button>
			</form>
		</div>
	);
}
