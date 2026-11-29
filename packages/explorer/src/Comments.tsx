// A reviewer's comments on claims (FR-79; CONTRACT-005 E2; UF-012-05). They
// live only in this page until saved to one file, which the reviewer sends the
// author by their own means: nothing is sent from here, and nothing relies on
// browser storage. Everything shown is a text node.
import { useEffect, useState } from "react";
import { canonical } from "../../records/src/canonical.ts";
import {
  COMMENT_LIMITS, COMMENT_SCHEMA, type CommentFile, commentTextProblem, commentUnsafe, type ReviewComment, reviewerProblem,
} from "../../records/src/comment-file.ts";
import { recordHref } from "./route.ts";
import { Text } from "./SourcePanel.tsx";

export const COMMENTS_HREF = "#/comments";
export const SAVE_NAME = "stemma-comments.json";
export const UNSAVED_WARNING = "Comments live only in this page until you save them to a file. Reloading or closing the page can lose them.";

const ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";
const randomId = (): string => Array.from(crypto.getRandomValues(new Uint8Array(20)), (byte) => ALPHABET[byte % 32]).join("");
const now = (): string => new Date().toISOString().replace(/\.\d+Z$/, "Z");
/** Why a comment or a name would not reach the author's project: what `review import` would refuse is refused here, while it can be changed. */
const textProblem = (text: string): string | undefined => commentTextProblem(text) ?? commentUnsafe(text);
const nameProblem = (name: string): string | undefined => (name === "" ? undefined : reviewerProblem(name) ?? commentUnsafe(name));
const sha256 = async (text: string): Promise<string> =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))), (byte) => byte.toString(16).padStart(2, "0")).join("");

export interface CommentStore {
  /** The claims this page shows, by ID, with their text as shown. */
  claims: Map<string, string>;
  comments: ReviewComment[];
  reviewer: string;
  setReviewer(name: string): void;
  add(claim: string, text: string): Promise<string | undefined>;
  change(id: string, text: string): string | undefined;
  remove(id: string): void;
  undo: (() => void) | undefined;
  /** Whether something has changed since the file was last asked for. */
  unsaved: boolean;
  /** The file's text as last asked for, to copy where the browser saved nothing. */
  saved: string | undefined;
  save(): string | undefined;
}

export function useComments(claims: Map<string, string>, corpusDigest: string): CommentStore {
  const [comments, setComments] = useState<ReviewComment[]>([]);
  const [reviewer, setName] = useState("");
  const [saved, setSaved] = useState<string>();
  const [unsaved, setUnsaved] = useState(false);
  const [removed, setRemoved] = useState<{ comment: ReviewComment; at: number }>();
  useEffect(() => {
    if (!unsaved || comments.length === 0) return;
    // A backup that a browser may not show: the page says in words that comments can be lost.
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved, comments.length]);
  const touched = () => setUnsaved(true);
  return {
    claims, comments, reviewer, unsaved, saved,
    setReviewer(name) {
      setName(name);
      touched();
    },
    async add(claim, text) {
      const shown = claims.get(claim);
      if (shown === undefined) return "This page shows no such claim.";
      const problem = textProblem(text);
      if (problem) return `The comment cannot be added: ${problem}.`;
      if (comments.length >= COMMENT_LIMITS.comments) return `A comment file holds at most ${COMMENT_LIMITS.comments} comments.`;
      const comment = { comment_id: randomId(), claim, claim_sha256: await sha256(shown), text, commented_at: now() };
      setComments((held) => [...held, comment]);
      setRemoved(undefined);
      touched();
      return undefined;
    },
    change(id, text) {
      const problem = textProblem(text);
      if (problem) return `The comment cannot be changed: ${problem}.`;
      setComments((held) => held.map((c) => (c.comment_id === id ? { ...c, text, commented_at: now() } : c)));
      touched();
      return undefined;
    },
    remove(id) {
      const at = comments.findIndex((c) => c.comment_id === id);
      if (at < 0) return;
      setRemoved({ comment: comments[at]!, at });
      setComments((held) => held.filter((c) => c.comment_id !== id));
      touched();
    },
    undo: removed && (() => {
      setComments((held) => [...held.slice(0, removed.at), removed.comment, ...held.slice(removed.at)]);
      setRemoved(undefined);
      touched();
    }),
    save() {
      const name = reviewer.trim();
      const problem = nameProblem(name);
      if (problem) return `The name cannot be used: ${problem}. Change or clear it, then save again. Your comments are all still here.`;
      const file: CommentFile = {
        schema: COMMENT_SCHEMA, package: { corpus_digest: corpusDigest, audience: "reviewer" },
        ...(name === "" ? {} : { reviewer: name }), comments,
      };
      const text = canonical(file);
      if (new TextEncoder().encode(text).length > COMMENT_LIMITS.bytes) return `The file would be over ${COMMENT_LIMITS.bytes} bytes. Shorten or remove some comments.`;
      setSaved(text);
      try {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
        link.download = SAVE_NAME;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
      } catch {
        return "The browser did not save the file. Copy the text below into a file instead.";
      }
      setUnsaved(false);
      return undefined;
    },
  };
}

function AddComment({ store, claim }: { store: CommentStore; claim: string }) {
  const [text, setText] = useState("");
  const [said, setSaid] = useState("");
  return (
    <form onSubmit={(event) => {
      event.preventDefault();
      void store.add(claim, text).then((problem) => {
        setSaid(problem ?? "Comment added. It is not saved to a file yet.");
        if (!problem) setText("");
      });
    }}>
      <label>
        Your comment on this claim
        <textarea rows={3} dir="auto" value={text} onChange={(event) => setText(event.target.value)} />
      </label>
      <button type="submit">Add comment</button> <span role="status">{said}</span>
    </form>
  );
}

/** Beside a claim's record page: the comments on it and a place to add one. */
export function ClaimComments({ store, claim }: { store: CommentStore; claim: string }) {
  if (!store.claims.has(claim)) return null;
  const own = store.comments.filter((c) => c.claim === claim).length;
  return (
    <section className="stemma-comment-here" aria-label="Comment on this claim">
      <details>
        <summary>Comment on this claim{own === 0 ? "" : ` (${own} here)`}</summary>
        <AddComment key={claim} store={store} claim={claim} />
        <p>{UNSAVED_WARNING} <a href={COMMENTS_HREF}>See, change and save your comments</a>.</p>
      </details>
    </section>
  );
}

function Held({ store, comment }: { store: CommentStore; comment: ReviewComment }) {
  const [draft, setDraft] = useState<string>();
  const [said, setSaid] = useState("");
  return (
    <li>
      <p><a href={recordHref("Claim", comment.claim)} aria-label={`Open claim ${comment.claim}`}><Text value={store.claims.get(comment.claim) ?? comment.claim} /></a></p>
      {draft === undefined ? <blockquote><Text value={comment.text} /></blockquote> : (
        <label>Comment<textarea rows={3} dir="auto" value={draft} onChange={(event) => setDraft(event.target.value)} /></label>
      )}
      {draft === undefined ? (
        <button type="button" aria-label={`Edit comment on claim ${comment.claim}`} onClick={() => setDraft(comment.text)}>Edit</button>
      ) : (
        <button type="button" onClick={() => {
          const problem = store.change(comment.comment_id, draft);
          setSaid(problem ?? "");
          if (!problem) setDraft(undefined);
        }}>Keep change</button>
      )}{" "}
      <button type="button" aria-label={`Delete comment on claim ${comment.claim}`} onClick={() => store.remove(comment.comment_id)}>Delete</button> <span role="status">{said}</span>
    </li>
  );
}

/** Every comment, the reviewer's name, and saving the one file. */
export function CommentList({ store }: { store: CommentStore }) {
  const [said, setSaid] = useState("");
  const named = nameProblem(store.reviewer.trim());
  return (
    <main className="stemma-comments">
      <h1>Your comments</h1>
      <p className="stemma-statement">{UNSAVED_WARNING} Nothing is sent anywhere. {store.unsaved && store.comments.length > 0 ? "There are changes you have not saved." : ""}</p>
      <label>
        Your name (optional; saved with the file as you type it, and not checked)
        <input type="text" dir="auto" value={store.reviewer} onChange={(event) => store.setReviewer(event.target.value)} />
      </label>
      {named === undefined ? null : <p role="alert">The name cannot be used: {named}.</p>}
      {store.comments.length === 0 ? <p>No comments yet. Open a claim from <a href="#/explore">Records</a> and add one there.</p> : (
        <ul>{store.comments.map((c) => <Held key={c.comment_id} store={store} comment={c} />)}</ul>
      )}
      {store.undo ? <p role="status">Comment deleted. <button type="button" onClick={store.undo}>Undo</button></p> : null}
      <p>
        <button type="button" disabled={store.comments.length === 0} onClick={() => {
          setSaid(store.save() ?? "Save requested. Check that the file exists, then send it to the author yourself.");
        }}>Save comment file</button>{" "}
        {store.comments.length === 0 ? "There is nothing to save." : null} <span role="status">{said}</span>
      </p>
      {store.saved === undefined ? null : (
        <details>
          <summary>The file’s text, to copy into a file named {SAVE_NAME} if the browser saved none</summary>
          <textarea readOnly rows={10} aria-label="Comment file text" value={store.saved} onFocus={(event) => event.target.select()} />
        </details>
      )}
    </main>
  );
}
