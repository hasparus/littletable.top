import { frontMetadata, FrontPage } from "../../next/front-page";

export const generateMetadata = () => frontMetadata("boards");

export default function Boards() {
  return <FrontPage view="boards" />;
}
