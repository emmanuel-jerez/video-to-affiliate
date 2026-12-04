import { SignIn } from "@clerk/react-router";
import { useSearchParams } from "react-router";
import { safeReturnPath } from "../auth/policy";

export default function SignInPage() {
  const [search] = useSearchParams();
  const returnPath = safeReturnPath(search.get("redirect_url"));
  return <SignIn routing="path" path="/sign-in" forceRedirectUrl={returnPath} signUpForceRedirectUrl={returnPath} />;
}
