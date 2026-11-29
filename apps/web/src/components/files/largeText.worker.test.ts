import { expect, it, vi } from "vite-plus/test";

import {
  PREVIEW_PAGE_ROWS,
  type TextPreviewRequest,
  type TextPreviewResult,
} from "./largeTextProtocol";

async function startWorker() {
  const worker = new EventTarget();
  const waiters: Array<{
    readonly matches: (result: TextPreviewResult) => boolean;
    readonly resolve: (result: TextPreviewResult) => void;
  }> = [];
  vi.stubGlobal(
    "self",
    Object.assign(worker, {
      postMessage: (result: TextPreviewResult) => {
        const index = waiters.findIndex((waiter) => waiter.matches(result));
        if (index >= 0) waiters.splice(index, 1)[0]!.resolve(result);
      },
    }),
  );
  vi.resetModules();
  await import("./largeText.worker");
  return {
    send: (input: TextPreviewRequest) =>
      worker.dispatchEvent(new MessageEvent("message", { data: input })),
    next: (matches: (result: TextPreviewResult) => boolean) =>
      new Promise<TextPreviewResult>((resolve) => waiters.push({ matches, resolve })),
  };
}

it("sends pages decoded as UTF-8 again once later bytes show the file is GB18030", async () => {
  // C2 A9 reads as "©" in UTF-8 and as "漏" in GB18030; C4 E3 ("你") is not UTF-8.
  const ambiguousLine = new Uint8Array([0xc2, 0xa9, 0x0a]);
  const ambiguous = new Uint8Array(ambiguousLine.length * PREVIEW_PAGE_ROWS * 4);
  for (let row = 0; row < PREVIEW_PAGE_ROWS * 4; row++) {
    ambiguous.set(ambiguousLine, row * ambiguousLine.length);
  }
  let push = (_chunk: Uint8Array | null) => {};
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      push = (chunk) => (chunk === null ? controller.close() : controller.enqueue(chunk));
    },
  });
  vi.stubGlobal("fetch", async () => new Response(body));
  const worker = await startWorker();
  const isPage = (index: number) => (result: TextPreviewResult) =>
    result.type === "page" && result.index === index;
  const cells = (result: TextPreviewResult) =>
    new Set(result.type === "page" ? result.rows.flat() : []);

  const firstPage = worker.next(isPage(0));
  worker.send({ type: "open", src: "file.txt", delimiter: null });
  push(ambiguous);
  await firstPage;
  const thirdPage = worker.next(isPage(2));
  worker.send({ type: "page", index: 2 });
  expect(cells(await thirdPage)).toEqual(new Set(["©"]));

  const resentThirdPage = worker.next(isPage(2));
  push(new Uint8Array([0xc4, 0xe3, 0x0a]));
  push(null);

  expect(cells(await resentThirdPage)).toEqual(new Set(["漏"]));
});
