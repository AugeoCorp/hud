/** A token in the shape `hud serve` makes (43 characters), for tests. */
export const testToken = "test-token-0123456789-0123456789-0123456789";

/** The `Authorization` header value that presents `token`. */
export function bearer(token = testToken) {
	return `Bearer ${token}`;
}
