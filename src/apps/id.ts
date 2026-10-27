/** A code app id is a tool key: lowercase, and distinct from a generated app's UUID. */
export const CODE_APP_ID = /^[a-z][a-z0-9_]{0,63}$/;

export function isCodeAppId(value: string): boolean {
  return CODE_APP_ID.test(value);
}
