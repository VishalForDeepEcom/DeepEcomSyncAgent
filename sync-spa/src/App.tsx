import { Navigate, Route, Routes } from "react-router-dom";
import { useAuth } from "./auth";
import Layout from "./components/Layout";
import JobList from "./pages/JobList";
import Login from "./pages/Login";
import NewRun from "./pages/NewRun";
import Results from "./pages/Results";

export default function App() {
	const { user, loading } = useAuth();
	if (loading) return null;
	if (!user) {
		return (
			<Routes>
				<Route path="/login" element={<Login />} />
				<Route path="*" element={<Navigate to="/login" replace />} />
			</Routes>
		);
	}
	return (
		<Routes>
			<Route element={<Layout />}>
				<Route path="/new" element={<NewRun />} />
				<Route path="/jobs" element={<JobList />} />
				<Route path="/results" element={<Results />} />
				<Route path="*" element={<Navigate to="/new" replace />} />
			</Route>
		</Routes>
	);
}
