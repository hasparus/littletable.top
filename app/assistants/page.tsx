import { notFound, redirect } from "next/navigation";

import { ASSISTANTS_SIGN_IN } from "../../client/src/front-page";
import { pageBridge } from "../../next/bridge";
import { frontMetadata, FrontPage } from "../../next/front-page";

export const generateMetadata = () => frontMetadata("assistants");

export default async function Assistants() {
  const { assistants, signedIn } = pageBridge();
  if (!assistants) notFound();
  if (!(await signedIn())) redirect(ASSISTANTS_SIGN_IN);
  return <FrontPage view="assistants" />;
}
