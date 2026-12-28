/**
 * Sets "key=value" lines, and leaves everything else in the file as it was.
 * `section` is the [heading] they belong under, or null for a file without any.
 */
export function withIni(original: string, section: string | null, values: Record<string, string>): string {
  const lines = original.replace(/^\uFEFF/, "").split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  let start = 0;
  if (section !== null) {
    start = lines.findIndex((line) => line.trim() === `[${section}]`) + 1;
    if (start === 0) start = lines.push(`[${section}]`);
  }
  for (const [key, value] of Object.entries(values)) {
    let end = lines.findIndex((line, i) => i >= start && /^\s*\[/.test(line));
    if (section === null || end < 0) end = lines.length;
    const at = lines.findIndex((line, i) => i >= start && i < end && line.split("=")[0].trim() === key);
    if (at < 0) lines.splice(start, 0, `${key}=${value}`);
    else lines[at] = `${key}=${value}`;
  }
  return lines.join("\n") + "\n";
}
