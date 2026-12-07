/** Rust の RE_LOG_HEADER と同じ先頭形式を分離し、元の空白を保持する。 */
export function splitLogLine(line: string) {
  const match = /^(\d{4}\.\d{2}\.\d{2} \d{2}:\d{2}:\d{2}[ \t]+)(Debug|Warning|Error|Info|Log)([ \t]+-[ \t]*)(.*)$/s.exec(line);
  if (!match) return null;
  return { prefix: match[1], level: match[2], separator: match[3], body: match[4] };
}
