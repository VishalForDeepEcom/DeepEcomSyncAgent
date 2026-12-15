import { useMemo } from "react";
import { useSearchParams } from "react-router-dom";

export default function Login() {
	const [params] = useSearchParams();
	const error = useMemo(() => {
		const raw = params.get("error");
		return raw ? raw.trim() : "";
	}, [params]);

	return (
		<div className="login">
			<div className="card login-card">
				<h1>Tally sync automation</h1>
				<div className="note">
					Sign in with your DeepEcom Google account. Only DeepEcomAdmin
					users can continue.
				</div>
				{error && <div className="error">{error}</div>}
				<a className="btn primary google-btn" href="/api/auth/google">
					Continue with Google
				</a>
			</div>
		</div>
	);
}
