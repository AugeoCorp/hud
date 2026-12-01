export const port = 4837;

export const toOperatorPath = "/to-operator";
export const fromOperatorPath = "/from-operator";

// A web page can't set a custom header on a request to another origin without
// the server opting in, and `hud serve` never does. Requiring this one keeps
// pages open in a browser on this machine from speaking as The Operator.
export const clientHeader = "x-hud-client";
