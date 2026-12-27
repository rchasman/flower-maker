import { useState, useEffect } from "react";
import { connect, getConnection, onConnectionChange } from "./connection.ts";
import type { ConnectionState } from "./connection.ts";
import type { DbConnection } from "./types.ts";

export function useSpacetimeDB(oidcToken?: string) {
  const [state, setState] = useState<ConnectionState>(() =>
    getConnection() ? "connected" : "connecting",
  );
  const [conn, setConn] = useState<DbConnection | null>(getConnection());

  useEffect(() => {
    const unsub = onConnectionChange((s, c) => {
      setState(s);
      setConn(c);
    });
    connect(oidcToken).catch(() => {});
    return () => {
      unsub();
    };
  }, [oidcToken]);

  return { state, conn };
}

// Generic hook for subscribing to a SpacetimeDB table.
// Batches rapid-fire DB events into a single microtask flush
// and skips setState when row identity hasn't changed.
interface SubscribedTable<T> {
  iter(): Iterable<T>;
  onInsert(cb: () => void): void;
  onUpdate(cb: () => void): void;
  onDelete(cb: () => void): void;
  removeOnInsert(cb: () => void): void;
  removeOnUpdate(cb: () => void): void;
  removeOnDelete(cb: () => void): void;
}

function useTable<T>(table: SubscribedTable<T> | undefined): T[] {
  const [rows, setRows] = useState<T[]>([]);

  useEffect(() => {
    if (!table) return;
    let active = true;
    let dirty = false;
    const flush = () => {
      dirty = false;
      if (!active) return;
      setRows(prev => {
        const next = [...table.iter()];
        if (prev.length === next.length && prev.every((r, i) => r === next[i]))
          return prev;
        return next;
      });
    };

    const markDirty = () => {
      if (!dirty) {
        dirty = true;
        queueMicrotask(flush);
      }
    };

    table.onInsert(markDirty);
    table.onUpdate(markDirty);
    table.onDelete(markDirty);

    // Initial load
    flush();

    return () => {
      active = false;
      table.removeOnInsert(markDirty);
      table.removeOnUpdate(markDirty);
      table.removeOnDelete(markDirty);
    };
  }, [table]);

  return rows;
}

export function useFlowerSessions(conn: DbConnection | null) {
  return useTable(conn?.db.flowerSession);
}

export function useFlowerSpecs(conn: DbConnection | null) {
  return useTable(conn?.db.flowerSpec);
}

export function useUsers(conn: DbConnection | null) {
  return useTable(conn?.db.user);
}

export function useChatMessages(conn: DbConnection | null) {
  return useTable(conn?.db.chatMessage);
}

export function usePartOverrides(conn: DbConnection | null) {
  return useTable(conn?.db.partOverride);
}
