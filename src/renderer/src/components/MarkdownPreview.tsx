import { isValidElement, useEffect, useMemo, useState, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import type { ChangedFile } from "@shared/types";
import { useWorkspace } from "../lib/WorkspaceContext";
import { HunkDiff } from "./CodeDiff";
import { UnplacedConversations } from "./PrComments";

type Load = { status: "loading" } | { status: "ready"; text: string; deleted: boolean } | { status: "error"; message: string };

/** The whole markdown file rendered as it reads at the PR head, fetched from the local clone when opened. */
export function MarkdownFileView({ file }: { file: ChangedFile }) {
  const { model } = useWorkspace();
  const [mode, setMode] = useState<"preview" | "source">("preview");
  const [load, setLoad] = useState<Load>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    setLoad({ status: "loading" });
    const deleted = file.status === "removed";
    window.atlas
      .readFile(model.analysis.key, file.path, deleted ? "base" : "head")
      .then((text) => !cancelled && setLoad(text === null ? { status: "error", message: "File not found in the repo." } : { status: "ready", text, deleted }))
      .catch((error: unknown) => !cancelled && setLoad({ status: "error", message: error instanceof Error ? error.message : String(error) }));
    return () => {
      cancelled = true;
    };
  }, [model.analysis.key, file.path, file.status]);

  const sections = useMemo(() => (load.status === "ready" ? docSections(load.text, load.deleted ? null : file) : []), [load, file]);
  const changed = sections.filter((section) => section.change === SectionChange.Changed).length;
  const added = sections.filter((section) => section.change === SectionChange.New).length;

  return (
    <div className="md-file">
      <div className="diff-toolbar">
        <div className="segmented small">
          <button className={mode === "preview" ? "active" : ""} onClick={() => setMode("preview")}>
            Preview
          </button>
          <button className={mode === "source" ? "active" : ""} onClick={() => setMode("source")}>
            Source diff
          </button>
        </div>
        <span className="spacer" />
        {mode === "preview" ? (
          <>
            {changed > 0 && <span className="meta-chip modified">{changed} section{changed === 1 ? "" : "s"} changed</span>}
            {added > 0 && <span className="meta-chip added">{added} new</span>}
            <span className="muted tiny">{load.status === "ready" && load.deleted ? "As it read before this PR" : "As it reads at the PR head"}</span>
          </>
        ) : (
          <span className="muted tiny">
            {file.hunks.length} hunk{file.hunks.length === 1 ? "" : "s"}
          </span>
        )}
      </div>
      {mode === "preview" && (
        <div className="md-doc">
          {load.status === "loading" && (
            <p className="muted small">
              <span className="spinner" /> Loading…
            </p>
          )}
          {load.status === "error" && <p className="muted small">{load.message}</p>}
          {load.status === "ready" && (
            <>
              {load.deleted && <p className="muted small">This PR deletes the file; this is how it read before.</p>}
              {sections.map((section) => (
                <div key={section.start} className={section.change ? `md-chg ${section.change}` : undefined}>
                  <ReactMarkdown remarkPlugins={[remarkGfm]} components={componentsFor(section.change)}>
                    {section.text}
                  </ReactMarkdown>
                </div>
              ))}
            </>
          )}
        </div>
      )}
      {mode === "source" && (
        <>
          <HunkDiff hunks={file.hunks} language={null} path={file.path} />
          <UnplacedConversations path={file.path} />
        </>
      )}
    </div>
  );
}

enum SectionChange {
  Changed = "changed",
  New = "new",
}

interface DocSection {
  start: number;
  text: string;
  change: SectionChange | null;
}

/**
 * The document cut at its headings, each part marked when the PR's hunks touch its lines:
 * "new" when every non-blank line in it was added, "changed" otherwise.
 */
function docSections(text: string, file: ChangedFile | null): DocSection[] {
  const lines = text.split("\n");
  const added = new Set<number>();
  const touched = new Set<number>();
  for (const hunk of file?.hunks ?? []) {
    let nextNew = hunk.newStart;
    for (const line of hunk.lines) {
      if (line.kind === "del") {
        // A removed line is marked on the line that now follows it.
        touched.add(Math.min(nextNew, lines.length));
        continue;
      }
      if (line.newNo === null) continue;
      if (line.kind === "add") {
        added.add(line.newNo);
        touched.add(line.newNo);
      }
      nextNew = line.newNo + 1;
    }
  }

  const starts = [0];
  let fence: string | null = null;
  lines.forEach((line, index) => {
    const marker = /^\s*(```|~~~)/.exec(line)?.[1];
    if (marker) fence = fence === marker ? null : (fence ?? marker);
    else if (!fence && index > 0 && /^#{1,6}\s/.test(line)) starts.push(index);
  });

  return starts.map((start, index) => {
    const end = index + 1 < starts.length ? starts[index + 1] : lines.length;
    const numbers = Array.from({ length: end - start }, (_, offset) => start + offset + 1);
    const content = numbers.filter((number) => lines[number - 1].trim());
    const change = !numbers.some((number) => touched.has(number))
      ? null
      : content.length > 0 && content.every((number) => added.has(number))
        ? SectionChange.New
        : SectionChange.Changed;
    return { start, text: lines.slice(start, end).join("\n"), change };
  });
}

/** GitHub's heading anchors: lower-case, punctuation dropped, spaces to hyphens. */
function slug(children: ReactNode): string {
  const text = (node: ReactNode): string => {
    if (typeof node === "string" || typeof node === "number") return String(node);
    if (Array.isArray(node)) return node.map(text).join("");
    if (isValidElement<{ children?: ReactNode }>(node)) return text(node.props.children);
    return "";
  };
  return text(children)
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

const heading =
  (Tag: "h1" | "h2" | "h3" | "h4" | "h5" | "h6", change: SectionChange | null) =>
  ({ children }: { children?: ReactNode }) => (
    <Tag id={`md-${slug(children)}`}>
      {children}
      {change && <span className={`chg ${change}`}>{change}</span>}
    </Tag>
  );

// Images would need repo auth to load, so they show as labelled placeholders; links open in the browser.
const baseComponents: Components = {
  a: ({ href, children }) =>
    href && /^https?:\/\//.test(href) ? (
      <button className="md-link external" onClick={() => void window.atlas.openExternal(href)}>
        {children}
      </button>
    ) : href?.startsWith("#") ? (
      <button
        className="md-link"
        onClick={() => document.getElementById(`md-${decodeURIComponent(href.slice(1))}`)?.scrollIntoView({ behavior: "smooth", block: "start" })}
      >
        {children}
      </button>
    ) : (
      <span className="md-link-local" title={href}>
        {children}
      </span>
    ),
  img: ({ alt, src }) => (
    <span className="md-image" title={typeof src === "string" ? src : undefined}>
      🖼 {alt || "image"}
    </span>
  ),
};

// Each section's headings carry its marker, so there is one components map per marker.
const componentsByChange = new Map<SectionChange | null, Components>(
  [null, SectionChange.Changed, SectionChange.New].map((change) => [
    change,
    {
      ...baseComponents,
      h1: heading("h1", change),
      h2: heading("h2", change),
      h3: heading("h3", change),
      h4: heading("h4", change),
      h5: heading("h5", change),
      h6: heading("h6", change),
    },
  ]),
);

function componentsFor(change: SectionChange | null): Components {
  return componentsByChange.get(change)!;
}
