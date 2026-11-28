import { useAtomValue } from "@effect/atom-react";
import { type EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import { formatBytes } from "../../lib/formatBytes";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import { UsageRow, type UsageTone } from "./ThreadDetailsUsage";

const percent = (fraction: number) => Math.round(Math.max(0, Math.min(1, fraction)) * 100);

function resourceTone(fraction: number | null, warnAt: number, errorAt: number): UsageTone {
  if (fraction === null) return null;
  if (fraction >= errorAt) return "error";
  if (fraction >= warnAt) return "warning";
  return null;
}

/** CPU, memory and disk on the machine the thread runs on, using the details card's 2-line bars. */
export function ThreadDetailsMachineLoad({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const result = useAtomValue(serverEnvironment.liveHostResources({ environmentId, input: {} }));
  const connected = useAtomValue(
    environmentPresentations.presentationsAtom,
    (presentations) => presentations.get(environmentId)?.connection.phase === "connected",
  );
  // A reconnecting query keeps its last sample, also briefly after it reconnects. Live gauges
  // stay hidden until a sample newer than the one held when the connection dropped arrives.
  const sample = result._tag === "Success" ? result.value : null;
  const [staleSample, setStaleSample] = useState<typeof sample>(null);
  if (!connected && sample !== null && sample !== staleSample) setStaleSample(sample);
  if (!connected || sample === null || sample === staleSample) return null;
  const snapshot = sample;
  const usedMemory = Math.max(0, snapshot.totalMemoryBytes - snapshot.availableMemoryBytes);
  const memoryFraction =
    snapshot.totalMemoryBytes > 0 ? usedMemory / snapshot.totalMemoryBytes : null;
  const diskFree = snapshot.diskFreeBytes ?? null;
  const diskTotal = snapshot.diskTotalBytes ?? null;
  const diskFraction =
    diskFree !== null && diskTotal !== null && diskTotal > 0
      ? (diskTotal - diskFree) / diskTotal
      : null;
  const cpuTone = resourceTone(snapshot.cpuUtilization, 0.85, 0.95);
  const memoryTone = resourceTone(memoryFraction, 0.8, 0.92);
  const diskTone = resourceTone(diskFraction, 0.85, 0.95);

  return (
    <ThreadDetailsSection
      headingId="thread-details-machine-load-heading"
      title={gt("Machine load")}
      showHeading={false}
    >
      <div className="flex flex-col gap-0.5 text-xs">
        <UsageRow
          label={gt("CPU", { $context: "machine load row label" })}
          fill={snapshot.cpuUtilization === null ? null : percent(snapshot.cpuUtilization)}
          tone={cpuTone}
          muted
          value={
            snapshot.cpuUtilization === null
              ? gt("Unavailable")
              : `${percent(snapshot.cpuUtilization)}%`
          }
          tooltip={
            <span className="text-foreground">
              {cpuTone === null
                ? gt("{count, plural, one {{count} CPU} other {{count} CPUs}}", {
                    count: snapshot.cpuCount,
                  })
                : gt("Work waits for a free CPU or for the disk, so agents run slowly.")}
            </span>
          }
        />
        <UsageRow
          label={gt("Memory", { $context: "machine load row label" })}
          fill={memoryFraction === null ? null : percent(memoryFraction)}
          tone={memoryTone}
          muted
          value={`${formatBytes(usedMemory)} / ${formatBytes(snapshot.totalMemoryBytes)}`}
          tooltip={
            <span className="text-foreground">
              {memoryTone === null
                ? gt("{available} available", {
                    available: formatBytes(snapshot.availableMemoryBytes),
                  })
                : gt("Agents keep waiting while the system frees up memory.")}
            </span>
          }
        />
        {diskFree !== null && diskTotal !== null && diskTotal > 0 && diskFraction !== null ? (
          <UsageRow
            label={gt("Disk", { $context: "machine load row label" })}
            fill={percent(diskFraction)}
            tone={diskTone}
            muted
            value={gt("{free} free", { free: formatBytes(diskFree) })}
            tooltip={
              <span className="text-foreground">
                {gt("Where T3 Code keeps its data and worktrees")}
              </span>
            }
          />
        ) : null}
      </div>
    </ThreadDetailsSection>
  );
}
