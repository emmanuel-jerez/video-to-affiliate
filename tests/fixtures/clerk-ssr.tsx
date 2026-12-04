import { renderToString } from "react-dom/server";
import { createRoutesStub } from "react-router";
import Root from "../../app/root";
import SignInPage from "../../app/routes/sign-in";

export function renderSignIn() {
  const Routes = createRoutesStub([
    {
      id: "root",
      path: "/",
      Component: Root,
      children: [
        {
          id: "sign-in",
          path: "sign-in/*",
          Component: () => (
            <>
              <SignInPage />
              <p>Sign-in route rendered</p>
            </>
          ),
        },
      ],
    },
  ]);
  return renderToString(
    <Routes
      initialEntries={["/sign-in"]}
      hydrationData={{
        loaderData: {
          root: {
            clerkState: {
              __internal_clerk_state: {
                __publishableKey: `pk_test_${btoa("fake.clerk.accounts.dev$")}`,
                __clerk_ssr_state: { userId: null, sessionId: null, orgId: null },
                __telemetryDisabled: true,
              },
            },
          },
        },
      }}
    />,
  );
}
