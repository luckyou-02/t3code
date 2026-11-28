import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AuthFilesystemReadScope, type EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";

import { resolveAssetUrl } from "~/assets/assetUrls";
import { m } from "~/i18n/messages";
import { assetEnvironment } from "~/state/assets";
import { readPreparedConnection, useEnvironmentScope } from "~/state/session";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";

import { toastManager } from "../ui/toast";

const BROWSER_DOWNLOAD_FRAME_CLEANUP_MS = 60_000;
let nextDownloadFrameId = 0;

function triggerBrowserDownload(url: string, fileName: string) {
  const frameName = `t3-download-${++nextDownloadFrameId}`;
  const frame = document.createElement("iframe");
  frame.name = frameName;
  frame.setAttribute("sandbox", "allow-downloads");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.display = "none";
  document.body.append(frame);
  const timer = setTimeout(() => frame.remove(), BROWSER_DOWNLOAD_FRAME_CLEANUP_MS);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.target = frameName;
  anchor.style.display = "none";
  document.body.append(anchor);
  try {
    anchor.click();
  } catch (cause) {
    clearTimeout(timer);
    frame.remove();
    throw cause;
  } finally {
    anchor.remove();
  }
}

export async function downloadAssetUrl(
  url: string,
  fileName: string,
  unavailableMessage: string,
): Promise<void> {
  const desktopDownload =
    typeof window === "undefined" ? undefined : window.desktopBridge?.downloadUrl;
  if (desktopDownload) {
    const started = await desktopDownload(url);
    if (!started) throw new Error(unavailableMessage);
    return;
  }
  triggerBrowserDownload(url, fileName);
}

export function useFileDownload(environmentId: EnvironmentId | null) {
  const gt = useGT();
  const canReadFiles = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const createUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    reportFailure: false,
    refresh: true,
  });
  if (!canReadFiles || environmentId === null) return null;
  return (cwd: string, filePath: string | Promise<string>) =>
    void (async () => {
      const path = await filePath;
      const httpBaseUrl = readPreparedConnection(environmentId)?.httpBaseUrl;
      if (!httpBaseUrl) throw new Error(gt("Reconnect to the environment and try again."));
      const result = await createUrl({
        environmentId,
        input: { resource: { _tag: "draft-workspace-file", cwd, path, disposition: "attachment" } },
      });
      if (result._tag === "Failure") throw squashAtomCommandFailure(result);
      const url = resolveAssetUrl(httpBaseUrl, result.value.relativeUrl);
      if (!url) throw new Error(gt("The file could not be loaded. Try again."));
      await downloadAssetUrl(
        url,
        path.split(/[\\/]/).at(-1) || path,
        gt("The file could not be loaded. Try again."),
      );
    })().catch((cause: unknown) =>
      toastManager.add({
        type: "error",
        title: gt("Could not download file"),
        description: thrownErrorMessage(cause, m) ?? gt("Please try again."),
      }),
    );
}
