/** Sign-in is offered only when the Worker var ALLOW_SIGNUP is the string "true". */
export function signupAllowed(value: string | undefined): boolean {
  return value === "true";
}
