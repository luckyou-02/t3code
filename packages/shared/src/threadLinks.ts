import { EnvironmentId, ThreadId, type ScopedThreadRef } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export const DEFAULT_HOSTED_APP_URL = "https://app.t3.codes";

export const THREAD_LINK_PROTOCOL = "t3-thread";
const V1_PREFIX = `${THREAD_LINK_PROTOCOL}://v1/`;
const V2_PREFIX = `${THREAD_LINK_PROTOCOL}://v2/`;
const HOSTED_PREFIX = `${DEFAULT_HOSTED_APP_URL}/threads/`;
const HOSTED_SEGMENT = "[A-Za-z0-9_%-]+";
const HOSTED_LINK = `${HOSTED_PREFIX.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}${HOSTED_SEGMENT}/${HOSTED_SEGMENT}`;
const THREAD_HREF = String.raw`t3-thread:\/\/v[12]\/`;
// Unescaped brackets end a label, so consecutive unclosed brackets cannot restart a long scan.
const LABEL = String.raw`(?:\\[^\n]|[^\\[\]\n])*`;
// A code span may wrap lines but ends where its paragraph does: a blank line, heading, list item, or fence.
const SPAN_LINE_BREAK = String.raw`\n(?![ \t>]*(?:\r?$|#{1,6}(?:[ \t]|\r?$)|(?:[-*+]|\d{1,9}[.)])[ \t]|\`{3,}[^\`\r\n]*\r?$|~{3,}))`;
// Earlier alternatives claim text so later ones cannot match inside it: an escaped character opens
// nothing, code is literal, and a link to anywhere else keeps a thread URL in its label or href.
const THREAD_LINK_OUTSIDE_CODE = new RegExp(
  [
    String.raw`\\[!-/:-@[-\`{-~]`,
    String.raw`(?<span>(?<!\`)(?<spanTicks>\`+)(?!\`)(?:[^\n]|${SPAN_LINE_BREAK})*?(?<!\`)\k<spanTicks>(?!\`))`,
    // A labeled link's destination may be angle-bracketed, as CommonMark allows: [label](<href>).
    String.raw`\[(?<label>${LABEL})\]\((?:<(?<angleHref>${THREAD_HREF}[^\s<>]+|${HOSTED_LINK})>|(?<href>${THREAD_HREF}[^\s>)]+|${HOSTED_LINK}))\)`,
    String.raw`\[${LABEL}\]\((?:<[^<>\n]*>|[^\s()]*(?:\([^\s()]*\)[^\s()]*)*)(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'))?\)`,
    String.raw`<(?<autolink>${THREAD_HREF}[^\s<>]+|${HOSTED_LINK})>`,
    // After a URL character the hosted link is part of a longer URL, such as a redirect target.
    String.raw`(?<![A-Za-z0-9%/?#=&@+-])(?<bare>${HOSTED_LINK})(?![\w%/?#-])`,
  ].join("|"),
  "gm",
);

type ContainerLevel =
  | { readonly kind: "quote" }
  | { readonly kind: "list"; readonly minIndent: number };

interface OpenFenceState {
  readonly char: "`" | "~";
  readonly length: number;
  readonly containerDepth: number;
}

function measureLeadingSpaces(
  line: string,
  index: number,
  col: number,
  pendingSpaces: number,
): { readonly spaces: number; readonly probe: number } {
  let spaces = pendingSpaces;
  let probe = index;
  while (probe < line.length && (line[probe] === " " || line[probe] === "\t")) {
    spaces += line[probe] === "\t" ? 4 - ((col + spaces) % 4) : 1;
    probe += 1;
  }
  return { spaces, probe };
}

function parseLineContainers(
  line: string,
  activeStack: ReadonlyArray<ContainerLevel>,
): {
  readonly matched: number;
  readonly opened: ReadonlyArray<ContainerLevel>;
  readonly hasNewListMarker: boolean;
  readonly isBlank: boolean;
  readonly trailingIndent: number;
  readonly content: string;
} {
  let index = 0;
  let col = 0;
  let pendingSpaces = 0;
  let matched = 0;
  let isBlank = false;
  const opened: Array<ContainerLevel> = [];
  let hasNewListMarker = false;

  while (matched < activeStack.length) {
    const { spaces, probe } = measureLeadingSpaces(line, index, col, pendingSpaces);
    if (probe === line.length) {
      isBlank = true;
      break;
    }
    const level = activeStack[matched]!;
    if (level.kind === "quote") {
      if (spaces <= 3 && line[probe] === ">") {
        index = probe + 1;
        const quoteCol = col + spaces + 1;
        if (line[index] === " ") {
          index += 1;
          pendingSpaces = 0;
        } else if (line[index] === "\t") {
          pendingSpaces = 4 - (quoteCol % 4) - 1;
          index += 1;
        } else {
          pendingSpaces = 0;
        }
        col = 0;
        matched += 1;
        continue;
      }
      break;
    }
    if (spaces < level.minIndent) break;
    let remaining = level.minIndent;
    if (pendingSpaces > 0) {
      const take = Math.min(pendingSpaces, remaining);
      pendingSpaces -= take;
      remaining -= take;
      col += take;
    }
    while (remaining > 0) {
      const step = line[index] === "\t" ? 4 - (col % 4) : 1;
      index += 1;
      if (step > remaining) {
        pendingSpaces += step - remaining;
        col += remaining;
        remaining = 0;
      } else {
        col += step;
        remaining -= step;
      }
    }
    matched += 1;
  }

  while (!isBlank) {
    const { spaces, probe } = measureLeadingSpaces(line, index, col, pendingSpaces);
    if (probe === line.length) {
      isBlank = opened.length === 0;
      break;
    }
    if (spaces > 3) break;
    if (line[probe] === ">") {
      index = probe + 1;
      const quoteCol = col + spaces + 1;
      if (line[index] === " ") {
        index += 1;
        pendingSpaces = 0;
      } else if (line[index] === "\t") {
        pendingSpaces = 4 - (quoteCol % 4) - 1;
        index += 1;
      } else {
        pendingSpaces = 0;
      }
      col = 0;
      opened.push({ kind: "quote" });
      continue;
    }
    const marker = /^(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/.exec(line.slice(probe));
    if (marker !== null) {
      col += spaces;
      index = probe;
      pendingSpaces = 0;
      const markerToken = marker[0];
      const markerLen =
        markerToken.endsWith(" ") || markerToken.endsWith("\t")
          ? markerToken.length - 1
          : markerToken.length;
      index += markerLen;
      const markerEndCol = col + markerLen;
      let postSpaces = 0;
      let afterSpaceProbe = index;
      while (
        afterSpaceProbe < line.length &&
        (line[afterSpaceProbe] === " " || line[afterSpaceProbe] === "\t")
      ) {
        postSpaces += line[afterSpaceProbe] === "\t" ? 4 - ((markerEndCol + postSpaces) % 4) : 1;
        afterSpaceProbe += 1;
      }
      let contentCol: number;
      if (afterSpaceProbe === line.length || postSpaces >= 5) {
        contentCol = markerEndCol + 1;
        if (line[index] === " ") {
          index += 1;
          pendingSpaces = 0;
        } else if (line[index] === "\t") {
          pendingSpaces = 4 - (markerEndCol % 4) - 1;
          index += 1;
        } else {
          pendingSpaces = 0;
        }
      } else {
        contentCol = markerEndCol + Math.max(1, postSpaces);
        index = afterSpaceProbe;
        pendingSpaces = 0;
      }
      opened.push({ kind: "list", minIndent: contentCol - col });
      col = contentCol;
      hasNewListMarker = true;
      continue;
    }
    break;
  }

  const { spaces: trailingIndent, probe: contentStart } = measureLeadingSpaces(
    line,
    index,
    col,
    pendingSpaces,
  );
  return {
    matched,
    opened,
    hasNewListMarker,
    isBlank,
    trailingIndent,
    content: line.slice(contentStart),
  };
}

function splitMarkdownFences(
  markdown: string,
): ReadonlyArray<{ readonly text: string; readonly fenced: boolean }> {
  const segments: Array<{ readonly text: string; readonly fenced: boolean }> = [];
  let segmentStart = 0;
  let openFence: OpenFenceState | null = null;
  let containerStack: Array<ContainerLevel> = [];
  let offset = 0;

  while (offset <= markdown.length) {
    const newlineIndex = markdown.indexOf("\n", offset);
    const lineEnd = newlineIndex === -1 ? markdown.length : newlineIndex + 1;
    const rawLine = markdown.slice(offset, newlineIndex === -1 ? markdown.length : newlineIndex);
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    // Markdown parsers drop a leading byte order mark, so a fence can open right after one.
    const parsed = parseLineContainers(
      offset === 0 && line.startsWith("\uFEFF") ? line.slice(1) : line,
      containerStack,
    );

    if (openFence !== null) {
      const exitsContainer = parsed.isBlank
        ? containerStack
            .slice(parsed.matched, openFence.containerDepth)
            .some((level) => level.kind === "quote")
        : parsed.matched < openFence.containerDepth;
      if (exitsContainer) {
        if (offset > segmentStart) {
          segments.push({ text: markdown.slice(segmentStart, offset), fenced: true });
          segmentStart = offset;
        }
        openFence = null;
      } else {
        const closer = new RegExp(`^${openFence.char}{${openFence.length},}[ \\t]*$`);
        if (
          !parsed.isBlank &&
          !parsed.hasNewListMarker &&
          parsed.opened.length === 0 &&
          parsed.trailingIndent <= 3 &&
          closer.test(parsed.content)
        ) {
          segments.push({ text: markdown.slice(segmentStart, lineEnd), fenced: true });
          segmentStart = lineEnd;
          openFence = null;
          containerStack = containerStack.slice(0, parsed.matched);
          if (newlineIndex === -1) break;
          offset = lineEnd;
          continue;
        }
      }
    }

    if (openFence === null) {
      if (parsed.isBlank) {
        const firstUnmatchedQuote = containerStack.findIndex(
          (level, i) => i >= parsed.matched && level.kind === "quote",
        );
        if (firstUnmatchedQuote !== -1) {
          containerStack = containerStack.slice(0, firstUnmatchedQuote);
        }
      } else {
        containerStack = [...containerStack.slice(0, parsed.matched), ...parsed.opened];
      }

      if (!parsed.isBlank && parsed.trailingIndent <= 3) {
        const opener = /^(`{3,}|~{3,})(.*)$/.exec(parsed.content);
        if (opener !== null) {
          const marker = opener[1]!;
          const char = marker[0] as "`" | "~";
          const info = opener[2]!;
          if (char === "~" || !info.includes("`")) {
            if (offset > segmentStart) {
              segments.push({ text: markdown.slice(segmentStart, offset), fenced: false });
              segmentStart = offset;
            }
            openFence = {
              char,
              length: marker.length,
              containerDepth: containerStack.length,
            };
          }
        }
      }
    }

    if (newlineIndex === -1) break;
    offset = lineEnd;
  }

  if (segmentStart < markdown.length) {
    segments.push({ text: markdown.slice(segmentStart), fenced: openFence !== null });
  }
  return segments;
}

const decodeThreadId = Schema.decodeUnknownOption(ThreadId);
const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);

/** A v1 link names no environment; the message's own, or a unique match, stands in. */
export interface ThreadLink {
  readonly environmentId: EnvironmentId | null;
  readonly threadId: ThreadId;
}

// Escapes even URL-safe punctuation, so a sentence's closing period never reads as part of an id.
const hostedSegment = (id: string) =>
  encodeURIComponent(id).replace(
    /[.!~*'()]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );

/** Opens the thread from anywhere: the hosted app offers the desktop app, the mobile app, or itself. */
export function hostedThreadLink(ref: ScopedThreadRef, origin = DEFAULT_HOSTED_APP_URL): string {
  const path = `/threads/${hostedSegment(ref.environmentId)}/${hostedSegment(ref.threadId)}`;
  return new URL(path, origin).toString();
}

const HOSTED_PATH = new RegExp(`^(${HOSTED_SEGMENT})/(${HOSTED_SEGMENT})$`);

function parseHostedThreadLink(href: string): ThreadLink | null {
  const match = HOSTED_PATH.exec(href.slice(HOSTED_PREFIX.length));
  if (!match) return null;
  try {
    const environmentId = Option.getOrNull(decodeEnvironmentId(decodeURIComponent(match[1]!)));
    const threadId = Option.getOrNull(decodeThreadId(decodeURIComponent(match[2]!)));
    return environmentId === null || threadId === null ? null : { environmentId, threadId };
  } catch {
    return null;
  }
}

/**
 * The ids as written. Thread ids can hold percent escapes of their own, so they are not decoded,
 * except in a hosted link, which escapes them itself.
 */
export function parseThreadLinkHref(href: string): ThreadLink | null {
  if (href.startsWith(HOSTED_PREFIX)) return parseHostedThreadLink(href);
  if (href.startsWith(V1_PREFIX)) {
    const threadId = Option.getOrNull(decodeThreadId(href.slice(V1_PREFIX.length)));
    return threadId === null ? null : { environmentId: null, threadId };
  }
  if (!href.startsWith(V2_PREFIX)) return null;
  const path = href.slice(V2_PREFIX.length);
  const slash = path.indexOf("/");
  if (slash < 0) return null;
  const environmentId = Option.getOrNull(decodeEnvironmentId(path.slice(0, slash)));
  const threadId = Option.getOrNull(decodeThreadId(path.slice(slash + 1)));
  return environmentId === null || threadId === null ? null : { environmentId, threadId };
}

function percentDecodedThreadLinkId(threadId: ThreadId): ThreadId | null {
  try {
    const decoded = decodeURIComponent(threadId);
    return decoded === threadId ? null : Option.getOrNull(decodeThreadId(decoded));
  } catch {
    return null;
  }
}

/** The threads a link can name, in its own environment or else the message's: as written, then decoded. */
export function threadLinkCandidates(
  link: ThreadLink,
  messageEnvironmentId: EnvironmentId,
): ReadonlyArray<ScopedThreadRef> {
  const environmentId = link.environmentId ?? messageEnvironmentId;
  const decodedId = percentDecodedThreadLinkId(link.threadId);
  const written = { environmentId, threadId: link.threadId };
  return decodedId === null ? [written] : [written, { environmentId, threadId: decodedId }];
}

/** A v1 link its message's environment lacks opens a unique match elsewhere; a v2 link never does. */
export function guessThreadLinkRef(
  link: ThreadLink,
  refs: ReadonlyArray<ScopedThreadRef>,
): ScopedThreadRef | null {
  if (link.environmentId !== null) return null;
  const decodedId = percentDecodedThreadLinkId(link.threadId);
  for (const threadId of decodedId === null ? [link.threadId] : [link.threadId, decodedId]) {
    let match: ScopedThreadRef | null = null;
    for (const ref of refs) {
      if (ref.threadId !== threadId) continue;
      if (match !== null) return null;
      match = ref;
    }
    if (match !== null) return match;
  }
  return null;
}

function threadLinkHref(link: ThreadLink): string {
  return link.environmentId === null
    ? `${V1_PREFIX}${link.threadId}`
    : `${V2_PREFIX}${link.environmentId}/${link.threadId}`;
}

const linkLabel = (label: string | undefined) =>
  label
    ?.replace(/[[\]\\\r\n]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Without a label, an autolink: clients show the thread's current title. */
export function formatThreadLink(ref: ThreadLink, label?: string): string {
  const cleaned = linkLabel(label);
  const href = threadLinkHref(ref);
  const destination = /[()]/.test(href) ? `<${href}>` : href;
  return cleaned ? `[${cleaned}](${destination})` : `<${href}>`;
}

/** What a person copies out of T3 Code: a Markdown link that opens the thread anywhere. */
export function formatHostedThreadLink(
  ref: ScopedThreadRef,
  label: string,
  origin?: string,
): string {
  const href = hostedThreadLink(ref, origin);
  const cleaned = linkLabel(label);
  return cleaned ? `[${cleaned}](${href})` : href;
}

export function hasThreadLinks(markdown: string): boolean {
  return markdown.includes(`${THREAD_LINK_PROTOCOL}://v`) || markdown.includes(HOSTED_PREFIX);
}

/** Every thread the markdown's links can name, so their titles are keyed reads. */
export function threadLinkRefs(
  markdown: string,
  messageEnvironmentId: EnvironmentId,
): ReadonlyArray<ScopedThreadRef> {
  const refs = new Map<string, ScopedThreadRef>();
  for (const segment of splitMarkdownFences(markdown)) {
    if (segment.fenced) continue;
    // Hermes' matchAll yields matches without `groups`; exec keeps them.
    const pattern = new RegExp(THREAD_LINK_OUTSIDE_CODE);
    for (
      let match = pattern.exec(segment.text);
      match !== null;
      match = pattern.exec(segment.text)
    ) {
      const href =
        match.groups?.angleHref ??
        match.groups?.href ??
        match.groups?.autolink ??
        match.groups?.bare;
      const link = href === undefined ? null : parseThreadLinkHref(href);
      if (link === null) continue;
      for (const ref of threadLinkCandidates(link, messageEnvironmentId)) {
        refs.set(`${ref.environmentId}/${ref.threadId}`, ref);
      }
    }
  }
  return [...refs.values()];
}

/** Rewrites each link outside code `replace` answers for. `label` is a Markdown link's own text. */
export function replaceThreadLinks(
  markdown: string,
  replace: (link: ThreadLink, label: string | undefined) => string | undefined,
): string {
  if (!hasThreadLinks(markdown)) return markdown;
  return splitMarkdownFences(markdown)
    .map((segment) =>
      segment.fenced
        ? segment.text
        : segment.text.replace(THREAD_LINK_OUTSIDE_CODE, (source, ...args) => {
            const groups = args.at(-1) as Partial<
              Record<"angleHref" | "href" | "autolink" | "bare" | "label", string>
            >;
            const href = groups.angleHref ?? groups.href ?? groups.autolink ?? groups.bare;
            const link = href === undefined ? null : parseThreadLinkHref(href);
            return (link && replace(link, groups.label)) ?? source;
          }),
    )
    .join("");
}
