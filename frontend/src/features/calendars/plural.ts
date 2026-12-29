/** The number with its word: "1 day", "3 days". */
export function plural(n: number, word: string): string {
  return `${n} ${n === 1 ? word : `${word}s`}`
}
