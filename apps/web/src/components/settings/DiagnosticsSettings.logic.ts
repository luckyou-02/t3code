import { splitsSurrogatePair } from "@t3tools/shared/assistantCitations";

export function formatDiagnosticsDuration(value: number): string {
  const milliseconds = Math.round(value);
  if (milliseconds < 1_000) return `${milliseconds} ms`;
  return `${(value / 1_000).toFixed(value >= 10_000 ? 1 : 2).replace(/\.0+$/, "")} s`;
}

const UNQUOTED_WINDOWS_EXECUTABLE_PATTERN =
  /^(?:[A-Za-z]:[\\/]|\\\\)[^\r\n]*?\.(?:exe|cmd|bat|com)(?=\s|$)/i;

export function formatProcessName(command: string): string {
  const trimmed = command.trim();
  if (!trimmed) return command;
  let executable = "";
  const quote = trimmed[0];
  if (quote === '"' || quote === "'") {
    const closeIndex = trimmed.indexOf(quote, 1);
    executable = closeIndex > 0 ? trimmed.slice(1, closeIndex) : trimmed.slice(1);
  } else {
    executable =
      UNQUOTED_WINDOWS_EXECUTABLE_PATTERN.exec(trimmed)?.[0] ?? trimmed.split(/\s+/)[0] ?? "";
  }
  if (!executable) return command;
  const segments = executable.split(/[\\/]/).filter(Boolean);
  return segments.at(-1) ?? executable;
}

export function formatShortProcessName(command: string): string {
  const name = formatProcessName(command);
  if (name.length <= 42) return name;
  // Never end on the first half of an emoji.
  return `${name.slice(0, splitsSurrogatePair(name, 39) ? 38 : 39)}...`;
}
