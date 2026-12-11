// Supabase: login + shared database. Values come from Vercel Environment Variables.
import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_KEY;
export const supabase = url && key ? createClient(url.trim(), key.trim()) : null;

export function cloudStore() {
  const listeners = { clients: new Set(), updates: new Set() };

  async function fetchAll(table) {
    const rows = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase.from(table).select("id,data").order("id").range(from, from + 999);
      if (error) throw error;
      rows.push(...data);
      if (data.length < 1000) return rows.map((r) => ({ ...r.data, id: r.id }));
    }
  }
  const load = (table) =>
    fetchAll(table).then(
      (rows) => listeners[table].forEach((l) => l.cb(rows)),
      () => listeners[table].forEach((l) => l.err && l.err())
    );
  const reload = () => { load("clients"); load("updates"); };

  const watch = (table, cb, err) => {
    const l = { cb, err };
    listeners[table].add(l);
    load(table);
    // Live changes from teammates, plus a refresh when the tab is opened again.
    const channel = supabase
      .channel(table + "-" + Math.random().toString(36).slice(2))
      .on("postgres_changes", { event: "*", schema: "public", table }, () => load(table))
      .subscribe();
    const onFocus = () => load(table);
    window.addEventListener("focus", onFocus);
    return () => {
      listeners[table].delete(l);
      window.removeEventListener("focus", onFocus);
      supabase.removeChannel(channel);
    };
  };
  const check = ({ error }) => { if (error) throw error; };

  return {
    shared: true,
    clients: (cb, err) => watch("clients", cb, err),
    updates: (cb, err) => watch("updates", cb, err),
    set: async (table, id, data) => { check(await supabase.from(table).upsert({ id, data })); await load(table); },
    remove: async (table, id) => { check(await supabase.from(table).delete().eq("id", id)); await load(table); },
    removeClient: async (id) => {
      check(await supabase.from("updates").delete().eq("data->>clientId", id));
      check(await supabase.from("clients").delete().eq("id", id));
      reload();
    },
    // Copy what was saved in this browser (before login existed) into the shared database.
    importLocal: async (saved) => {
      for (const table of ["clients", "updates"]) {
        const rows = Object.entries(saved[table] || {}).map(([id, data]) => ({ id, data }));
        if (rows.length) check(await supabase.from(table).upsert(rows, { ignoreDuplicates: true }));
      }
      reload();
    },
  };
}
