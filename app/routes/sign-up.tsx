import { SignUp } from "@clerk/react-router";
import { useSearchParams } from "react-router";
import { safeReturnPath } from "../auth/policy";

export default function SignUpPage() {
  const [search] = useSearchParams();
  const returnPath = safeReturnPath(search.get("redirect_url"));
  return <SignUp routing="path" path="/sign-up" forceRedirectUrl={returnPath} signInForceRedirectUrl={returnPath} />;
}
