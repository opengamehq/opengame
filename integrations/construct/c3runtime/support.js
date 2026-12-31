// This guard covers duplicate instances of this addon. The bridge has no public
// owner query: a different adapter must not install its own handler alongside us.
export const owners = new WeakMap();

export function jsonObject(text) {
  const value = JSON.parse(text);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid_request");
  return value;
}

export function localFailure(error) {
  const known = ["unavailable", "disposed", "busy"];
  // Do not send arbitrary browser exception text into event sheets.
  return { ok: false, error: known.includes(error?.message) ? error.message : "invalid_request" };
}
