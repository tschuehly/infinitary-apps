import { randomUUID } from "node:crypto";
import type { AppDatabase } from "./db";

export type PanelThreadTarget = {
  panel: string;
  view: string;
  task: string;
  card: string;
  lifecycle: string;
};

export type PanelThreadBinding = PanelThreadTarget & { id: string };

type Row = {
  id: string;
  panel: string;
  view: string;
  task: string;
  card: string;
  lifecycle: string;
};

export function migratePanelThreadBindings(db: AppDatabase): void {
  // i18n-exempt: SQL, never shown
  db.exec(`
    CREATE TABLE panel_thread_bindings (
      panel TEXT NOT NULL,
      view TEXT NOT NULL,
      id TEXT NOT NULL UNIQUE,
      task TEXT NOT NULL,
      card TEXT NOT NULL,
      lifecycle TEXT NOT NULL,
      PRIMARY KEY (panel, view)
    );
    CREATE TABLE panel_thread_binding_history (
      id TEXT PRIMARY KEY,
      panel TEXT NOT NULL,
      view TEXT NOT NULL,
      task TEXT NOT NULL,
      card TEXT NOT NULL,
      lifecycle TEXT NOT NULL
    );
    CREATE TABLE panel_thread_binding_proposals (
      panel TEXT NOT NULL,
      view TEXT NOT NULL,
      id TEXT NOT NULL UNIQUE,
      task TEXT NOT NULL,
      card TEXT NOT NULL,
      lifecycle TEXT NOT NULL,
      PRIMARY KEY (panel, view)
    );
    CREATE TABLE panel_thread_deliveries (
      request_id TEXT PRIMARY KEY,
      panel TEXT NOT NULL,
      view TEXT NOT NULL,
      binding_id TEXT NOT NULL,
      payload_hash TEXT NOT NULL,
      message_id INTEGER NOT NULL,
      inbox_id INTEGER NOT NULL UNIQUE,
      handled_at INTEGER,
      refused_at INTEGER
    );
  `);
}

/** The home owns these records; panel code has no access to this store. */
export class PanelThreadBindings {
  constructor(private readonly db: AppDatabase) {}

  active(panel: string, view: string): PanelThreadBinding | undefined {
    return this.db
      .prepare(
        // i18n-exempt: SQL, never shown
        "SELECT id, panel, view, task, card, lifecycle FROM panel_thread_bindings WHERE panel = ? AND view = ?",
      )
      .get(panel, view) as Row | undefined;
  }

  known(panel: string, view: string, id: string): PanelThreadBinding | undefined {
    return this.db
      .prepare(
        // i18n-exempt: SQL, never shown
        "SELECT id, panel, view, task, card, lifecycle FROM panel_thread_binding_history WHERE panel = ? AND view = ? AND id = ?",
      )
      .get(panel, view, id) as Row | undefined;
  }

  proposal(panel: string, view: string): PanelThreadBinding | undefined {
    return this.db
      .prepare(
        // i18n-exempt: SQL, never shown
        "SELECT id, panel, view, task, card, lifecycle FROM panel_thread_binding_proposals WHERE panel = ? AND view = ?",
      )
      .get(panel, view) as Row | undefined;
  }

  prepare(target: PanelThreadTarget): PanelThreadBinding {
    const binding = { ...target, id: randomUUID() };
    this.db
      // i18n-exempt: SQL, never shown
      .prepare(`
      INSERT INTO panel_thread_binding_proposals (panel, view, id, task, card, lifecycle)
      VALUES (@panel, @view, @id, @task, @card, @lifecycle)
      ON CONFLICT(panel, view) DO UPDATE SET
        id = excluded.id, task = excluded.task, card = excluded.card, lifecycle = excluded.lifecycle
    `)
      .run(binding);
    return binding;
  }

  confirm(panel: string, view: string, proposalId: string): PanelThreadBinding | undefined {
    return this.db.transaction(() => {
      const proposed = this.proposal(panel, view);
      if (!proposed || proposed.id !== proposalId) return undefined;
      this.db
        // i18n-exempt: SQL, never shown
        .prepare(`
        INSERT INTO panel_thread_bindings (panel, view, id, task, card, lifecycle)
        VALUES (@panel, @view, @id, @task, @card, @lifecycle)
        ON CONFLICT(panel, view) DO UPDATE SET
          id = excluded.id, task = excluded.task, card = excluded.card, lifecycle = excluded.lifecycle
      `)
        .run(proposed);
      this.db
        .prepare(
          // i18n-exempt: SQL, never shown
          "INSERT INTO panel_thread_binding_history (id, panel, view, task, card, lifecycle) VALUES (@id, @panel, @view, @task, @card, @lifecycle)",
        )
        .run(proposed);
      this.db
        .prepare(
          // i18n-exempt: SQL, never shown
          "DELETE FROM panel_thread_binding_proposals WHERE panel = ? AND view = ? AND id = ?",
        )
        .run(panel, view, proposalId);
      return proposed;
    })();
  }

  cancel(panel: string, view: string, proposalId: string): boolean {
    return (
      this.db
        .prepare(
          // i18n-exempt: SQL, never shown
          "DELETE FROM panel_thread_binding_proposals WHERE panel = ? AND view = ? AND id = ?",
        )
        .run(panel, view, proposalId).changes === 1
    );
  }

  revoke(panel: string, view: string, bindingId: string): boolean {
    return this.db.transaction(() => {
      const removed =
        this.db
          // i18n-exempt: SQL, never shown
          .prepare("DELETE FROM panel_thread_bindings WHERE panel = ? AND view = ? AND id = ?")
          .run(panel, view, bindingId).changes === 1;
      if (removed) {
        this.db
          // i18n-exempt: SQL, never shown
          .prepare("DELETE FROM panel_thread_binding_proposals WHERE panel = ? AND view = ?")
          .run(panel, view);
      }
      return removed;
    })();
  }
}
