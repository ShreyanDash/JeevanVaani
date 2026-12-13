/** One sentence is one step. The closing line about the dispatcher stays with the step before it. */
export function steps(text: string): string[] {
  const all = (text.match(/[^.।]+[.।]*/g) || [text]).map((s) => s.trim()).filter(Boolean);
  const last = all.length > 1 ? all.pop() : undefined;
  if (last) all[all.length - 1] += ` ${last}`;
  return all;
}
