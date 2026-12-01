/** A token in the shape `hud serve` makes, for tests that need one. */
export const testToken = "test-token-0123456789-0123456789-0123456789-ab";

/** The `Authorization` header value that presents `token`. */
export function bearer(token = testToken) {
	return `Bearer ${token}`;
}
