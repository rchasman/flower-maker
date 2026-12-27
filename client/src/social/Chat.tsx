import { useEffect, useMemo, useRef, useState } from "react";
import { useSession } from "../session/SessionProvider.tsx";
import { useChatMessages, useUsers } from "../spacetime/hooks.ts";
import type { User } from "../spacetime/types.ts";
import "./chat.css";

const COLOR_SLOTS = 12;

export function buildColorMap(users: readonly User[]): Map<string, number> {
  const online = users
    .filter(user => user.online)
    .map(user => String(user.identity));
  return new Map(online.sort().map((id, index) => [id, index % COLOR_SLOTS]));
}

export function colorForIdentity(
  colorMap: ReadonlyMap<string, number>,
  identity: string,
): number {
  const slot = colorMap.get(identity);
  if (slot !== undefined) return slot;

  // Keep the offline sender's hash bounded even for long identities.
  let hash = 0;
  for (let i = 0; i < identity.length; i++) {
    hash = (hash * 31 + identity.charCodeAt(i)) % COLOR_SLOTS;
  }
  return hash;
}

interface ChatProps {
  draft?: string;
  onDraftChange?: (value: string) => void;
}

export function Chat({ draft, onDraftChange }: ChatProps) {
  const { conn } = useSession();
  const messages = useChatMessages(conn);
  const users = useUsers(conn);
  const [localDraft, setLocalDraft] = useState("");
  const input = draft ?? localDraft;
  const updateDraft = (value: string) => {
    if (draft === undefined) setLocalDraft(value);
    onDraftChange?.(value);
  };
  const scrollRef = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const names = useMemo(
    () => new Map(users.map(user => [String(user.identity), user.name])),
    [users],
  );
  const colors = useMemo(() => buildColorMap(users), [users]);
  const displayed = useMemo(
    () =>
      messages
        .toSorted(
          (a, b) =>
            Number(
              a.sentAt.microsSinceUnixEpoch - b.sentAt.microsSinceUnixEpoch,
            ) || Number(a.id - b.id),
        )
        .slice(-50),
    [messages],
  );
  const latest = displayed.at(-1);

  useEffect(() => {
    const log = scrollRef.current;
    if (!log) return;
    const observer = new ResizeObserver(() => {
      if (pinned.current) log.scrollTop = log.scrollHeight;
    });
    observer.observe(log);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const log = scrollRef.current;
    if (log && pinned.current) log.scrollTop = log.scrollHeight;
  }, [latest?.id, latest?.sentAt.microsSinceUnixEpoch]);

  return (
    <div className="garden-chat">
      <div
        className="garden-chat__log"
        ref={scrollRef}
        onScroll={event => {
          const log = event.currentTarget;
          pinned.current =
            log.scrollHeight - log.scrollTop - log.clientHeight < 48;
        }}
        role="log"
        aria-label="Messages"
      >
        {displayed.map(message => {
          const sender = String(message.sender);
          return (
            <p key={String(message.id)}>
              <span
                className={`nick nick--${colorForIdentity(colors, sender)}`}
              >
                {names.get(sender) ?? sender.slice(0, 8)}
              </span>{" "}
              {message.text}
            </p>
          );
        })}
        {!displayed.length && <p className="caption">No messages yet.</p>}
      </div>
      <form
        className="garden-chat__compose"
        onSubmit={event => {
          event.preventDefault();
          const text = input.trim();
          if (!text || !conn) return;
          pinned.current = true;
          void conn.reducers.sendChat({ text });
          updateDraft("");
        }}
      >
        <input
          className="field"
          aria-label="Message"
          placeholder="Say something to the garden…"
          value={input}
          onChange={event => updateDraft(event.target.value)}
        />
        <button
          type="submit"
          className="btn btn--primary"
          disabled={!conn || !input.trim()}
        >
          Send
        </button>
      </form>
    </div>
  );
}
