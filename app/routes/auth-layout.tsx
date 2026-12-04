import { Outlet } from "react-router";

export default function AuthLayout() {
  return (
    <>
      <header className="app-header">
        <span className="wordmark">Affiliate brief studio</span>
      </header>
      <main className="auth-page">
        <Outlet />
      </main>
    </>
  );
}
