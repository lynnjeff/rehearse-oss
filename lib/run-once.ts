/**
 * A save that must only run once per screen (a second tap on End while the first save is still
 * going would post the same session twice). Returns true the first time, false after that.
 */
export function claimOnce(flag: { current: boolean }): boolean {
  if (flag.current) return false;
  flag.current = true;
  return true;
}
