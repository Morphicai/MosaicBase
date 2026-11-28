export type ContentErrorCode =
  | "CONTENT_MODEL_CONFLICT"
  | "CONTENT_MODEL_VERSION_CONFLICT"
  | "CONTENT_ENTRY_NOT_FOUND"
  | "CONTENT_REVISION_CONFLICT"
  | "CONTENT_COMMAND_REPLAY_MISMATCH"
  | "CONTENT_VALIDATION_FAILED"
  | "CONTENT_PERMISSION_DENIED"
  | "CONTENT_PREVIEW_GONE"
  | "CONTENT_QUERY_NOT_ALLOWED"
  | "CONTENT_ADAPTER_UNSUPPORTED";

export class ContentContractError extends Error {
  readonly code: ContentErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(code: ContentErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "ContentContractError";
    this.code = code;
    this.details = details;
  }
}
