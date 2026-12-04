import { BoardPage } from "../next/board-page";
import { openGraph } from "../next/open-graph";

export const generateMetadata = () => openGraph();

export default function Landing() {
  return <BoardPage isPublic />;
}
