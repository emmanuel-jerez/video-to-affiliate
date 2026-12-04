import { UserButton } from "@clerk/react-router";
import { isRouteErrorResponse, Link, NavLink, Outlet, useLocation } from "react-router";
import type { Route } from "./+types/app-layout";

function Navigation() {
  return (
    <header className="app-header">
      <Link className="wordmark" to="/">
        Affiliate brief studio
      </Link>
      <nav aria-label="Main navigation">
        <NavLink to="/" end>
          Home
        </NavLink>
        <NavLink to="/references">References</NavLink>
        <NavLink to="/products">Products</NavLink>
        <NavLink to="/briefs">Briefs</NavLink>
      </nav>
      <UserButton />
    </header>
  );
}

export default function AppLayout() {
  return (
    <>
      <Navigation />
      <Outlet />
    </>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  const location = useLocation();
  const response = isRouteErrorResponse(error);
  return (
    <>
      <Navigation />
      <main role="alert">
        <h1>{response && error.status === 404 ? "Record not found" : "Unable to complete request"}</h1>
        <p>{response && typeof error.data === "string" ? error.data : "Please try again."}</p>
        <Link to={`${location.pathname}${location.search}`}>Reload</Link> · <Link to="/">Return home</Link>
      </main>
    </>
  );
}
