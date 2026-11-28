import { describe, expect, it } from "vite-plus/test";

import {
  formatDiagnosticsDuration,
  formatProcessName,
  formatShortProcessName,
} from "./DiagnosticsSettings.logic";

describe("formatDiagnosticsDuration", () => {
  it("prints durations that round up to a second in seconds", () => {
    expect([999.4, 999.6, 1_000].map(formatDiagnosticsDuration)).toEqual(["999 ms", "1 s", "1 s"]);
  });
});

describe("formatProcessName", () => {
  it("extracts the executable name from quoted and spaced Windows paths", () => {
    expect(formatProcessName('"C:\\Program Files\\nodejs\\node.exe" app.js')).toBe("node.exe");
    expect(formatProcessName("C:\\Program Files\\nodejs\\node.exe --version")).toBe("node.exe");
    expect(formatProcessName("'/Applications/My App/bin/tool' --flag")).toBe("tool");
    expect(formatProcessName("/usr/local/bin/node server.js")).toBe("node");
  });
});

describe("formatShortProcessName", () => {
  it("keeps a character whole when a long process name is cut", () => {
    const name = formatShortProcessName(`/tmp/${"n".repeat(38)}😀tail-of-a-long-name`);
    expect(name).toBe(`${"n".repeat(38)}...`);
  });
});
