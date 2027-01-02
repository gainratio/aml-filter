/** @deprecated Bundle storage failures now cross the Worker boundary as
 * `EngineOperationError` with `code === "storage"`. Retained for source
 * compatibility with callers constructing this legacy AML error directly. */
export class QuotaError extends Error {
	public constructor(message: string, options?: ErrorOptions) {
		super(message, options);
		this.name = "QuotaError";
	}
}

/** The website with the lists did not answer, so "is there a newer list?" has no
 * answer either. The copy saved on this device still works for searching. */
export class ListsUnreachableError extends Error {
	readonly code = "lists.unreachable" as const;

	public constructor() {
		super("The website with the sanctions lists could not be reached.");
		this.name = "ListsUnreachableError";
	}
}
