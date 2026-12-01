export const port = 4837;

export const toOperatorPath = "/to-operator";
export const fromOperatorPath = "/from-operator";

// A web page can't set a custom header on a request to another origin without
// the server opting in, and `hud serve` never does. Requiring this one keeps
// pages open in a browser on this machine from speaking as The Operator.
export const clientHeader = "x-hud-client";

export const serverParameter = "server";
export const afterParameter = "after";
export const idParameter = "id";

export type NumberedMessage = { number: number; text: string };

/** The JSON body of a 200 from `GET /to-operator`. */
export type SpokenMessage = NumberedMessage & { server: string };
