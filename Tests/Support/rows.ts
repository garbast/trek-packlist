/** Same rule as the TREK host: a statement returns rows if it reads or has a RETURNING clause. */
export function returnsRows(text: string): boolean {
  return /^\s*(SELECT|WITH|VALUES)\b/i.test(text) || /\bRETURNING\b/i.test(text);
}
