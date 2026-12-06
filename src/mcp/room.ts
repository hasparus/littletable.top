import type { CommentActor, CommentRequest, CommentResponse } from "../comment-store";
import type { BoardGrant, BoardUserState, RoomDocumentCalls } from "../room-contract";
import type { ImagePlacement, ImagePlacementResult } from "../room-image";

export type RoomMcpCalls = RoomDocumentCalls & {
  boardComments(
    grant: BoardGrant,
    actor: CommentActor,
    request: CommentRequest,
  ): Promise<"read-only" | "revoked" | CommentResponse>;
  readBoardUsers(grant: BoardGrant): Promise<"revoked" | BoardUserState[]>;
  placeAssistantImage(
    grant: BoardGrant,
    account: string,
    body: ArrayBuffer,
    placement: ImagePlacement,
  ): Promise<"read-only" | "revoked" | ImagePlacementResult>;
};
