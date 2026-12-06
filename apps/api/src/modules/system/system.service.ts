/** Returns the validated input unchanged (proves validation and the response format). */
export function echo<T>(input: T): T {
  return input;
}
