import { BoardPage } from "../../../next/board-page";
import { openGraph } from "../../../next/open-graph";

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return openGraph(code);
}

export default function Board() {
  return <BoardPage isPublic={false} />;
}
