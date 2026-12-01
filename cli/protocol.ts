export const port = 4837;

export const toOperatorPath = "/to-operator";
export const fromOperatorPath = "/from-operator";

// A web page can't set a custom header on a request to another origin without
// the server opting in, and `hud serve` never does. Requiring this one keeps
// pages open in a browser on this machine from speaking as The Operator.
export const clientHeader = "x-hud-client";

// Query parameters. The phone asks `GET /to-operator?server=…&after=…` and
// reports `POST /from-operator?id=…`.
export const serverParameter = "server";
export const afterParameter = "after";
export const idParameter = "id";

/** The JSON body of a 200 from `GET /to-operator`. */
export type SpokenMessage = {
	server: string;
	number: number;
	text: string;
};
