import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { CATALOG } from "./catalog";

export type PlaylistEntry = { title: string; project: string };

function usePlaylists(token: string | undefined) {
  return useQuery({
    queryKey: ["playlists", token],
    queryFn: () => api.getPlaylists({ token: token! }),
    enabled: !!token,
  });
}

const btn = "nes-btn min-h-[44px] px-3 py-2 text-left disabled:opacity-40";
const inputCls =
  "w-full border-2 border-[var(--border)] bg-[var(--bg)] px-3 py-3 font-data text-[14px] text-[var(--text)]";

export function PlaylistsPanel({
  token,
  hearts,
  onPlay,
  onPlayHearts,
  ensureIdentity,
}: {
  token: string | undefined;
  hearts: { trackTitle: string; project: string }[];
  onPlay: (name: string, entries: PlaylistEntry[]) => void;
  onPlayHearts: () => void;
  ensureIdentity: () => Promise<string | undefined>;
}) {
  const qc = useQueryClient();
  const lists = usePlaylists(token);
  const [newName, setNewName] = useState("");
  const [openId, setOpenId] = useState<number | null>(null);
  const [rename, setRename] = useState("");
  const [search, setSearch] = useState("");
  const [msg, setMsg] = useState("");

  const refresh = () => qc.invalidateQueries({ queryKey: ["playlists"] });
  const run = async (fn: (t: string) => Promise<{ ok: boolean; error: string | null }>, done: string) => {
    const t = token ?? (await ensureIdentity());
    if (!t) { setMsg("Could not sign you in as a guest."); return; }
    const res = await fn(t);
    setMsg(res.ok ? done : res.error ?? "That did not save.");
    if (res.ok) refresh();
  };

  const results = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (q.length < 2) return [];
    return CATALOG.filter(
      (t) => t.title.toLowerCase().includes(q) || t.project.toLowerCase().includes(q),
    ).slice(0, 12);
  }, [search]);

  const open = lists.data?.playlists.find((l) => l.id === openId);

  return (
    <section aria-label="Playlists" className="px-4 pt-4">
      <div className="nes-container with-title px-4 pb-5 pt-4">
        <p className="title font-pixel text-[11px]">PLAYLISTS</p>

        {/* Likes first: hearts are already a playlist */}
        <div className="mt-2 flex items-center justify-between gap-3 border-b border-[var(--border)] pb-3">
          <div>
            <p className="font-pixel text-[14px]">YOUR HEARTS</p>
            <p className="font-data text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
              {hearts.length} {hearts.length === 1 ? "song" : "songs"} · your likes
            </p>
          </div>
          <button type="button" disabled={!hearts.length} onClick={onPlayHearts} className={`${btn} is-pink`}>
            <span className="font-pixel text-[12px]">▶ PLAY</span>
          </button>
        </div>

        {(lists.data?.playlists ?? []).map((l) => (
          <div key={l.id} className="flex items-center justify-between gap-3 border-b border-[var(--border)] py-3">
            <button type="button" className="min-w-0 flex-1 text-left" onClick={() => { setOpenId(openId === l.id ? null : l.id); setRename(l.name); }}>
              <span className="font-pixel block truncate text-[14px]">{l.name.toUpperCase()}</span>
              <span className="font-data text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">
                {l.tracks.length} {l.tracks.length === 1 ? "song" : "songs"} · tap to open
              </span>
            </button>
            <button
              type="button"
              disabled={!l.tracks.length}
              onClick={() => onPlay(l.name.toUpperCase(), l.tracks.map((t) => ({ title: t.trackTitle, project: t.project })))}
              className={`${btn} is-pink`}
            >
              <span className="font-pixel text-[12px]">▶ PLAY</span>
            </button>
          </div>
        ))}
        {lists.isLoading && <p className="font-data mt-3 text-[12px] uppercase">Loading your lists…</p>}
        {token && lists.data && !lists.data.playlists.length && (
          <p className="mt-3 text-sm text-[var(--dim)]">No lists yet. Name one below.</p>
        )}

        {open && (
          <div className="mt-4 border-2 border-[var(--border)] p-3">
            <label className="font-data text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">List name</label>
            <div className="mt-1 flex gap-2">
              <input value={rename} onChange={(e) => setRename(e.target.value)} maxLength={80} className={inputCls} aria-label="Playlist name" />
              <button type="button" className={btn} disabled={!rename.trim() || rename.trim() === open.name}
                onClick={() => run((t) => api.renamePlaylist({ token: t, id: open.id, name: rename.trim() }), "Renamed.")}>
                <span className="font-pixel text-[11px]">RENAME</span>
              </button>
            </div>
            {open.tracks.map((t, i) => (
              <div key={`${t.trackTitle}-${t.project}-${i}`} className="flex items-center justify-between gap-2 border-b border-[var(--border)] py-2">
                <button type="button" className="min-w-0 flex-1 text-left"
                  onClick={() => onPlay(open.name.toUpperCase(), open.tracks.slice(i).concat(open.tracks.slice(0, i)).map((x) => ({ title: x.trackTitle, project: x.project })))}>
                  <span className="block truncate text-sm">{t.trackTitle}</span>
                  <span className="font-data block truncate text-[11px] uppercase text-[var(--dim)]">{t.project}</span>
                </button>
                <button type="button" aria-label={`Remove ${t.trackTitle}`} className="px-2 py-2 text-[var(--dim)]"
                  onClick={() => run((tok) => api.removeFromPlaylist({ token: tok, id: open.id, trackTitle: t.trackTitle, project: t.project }), "Removed.")}>
                  ✕
                </button>
              </div>
            ))}
            {!open.tracks.length && <p className="mt-2 text-sm text-[var(--dim)]">Empty. Add songs below, or from any song.</p>}
            <label className="font-data mt-4 block text-[11px] uppercase tracking-[0.12em] text-[var(--dim)]">Add a song</label>
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search the catalog…" className={`${inputCls} mt-1`} aria-label="Search songs to add" />
            {results.map((t) => (
              <button key={`${t.title}-${t.project}`} type="button" className="flex w-full items-center justify-between gap-2 border-b border-[var(--border)] py-2 text-left"
                onClick={() => run(async (tok) => { const r = await api.addToPlaylist({ token: tok, id: open.id, trackTitle: t.title, project: t.project }); return { ok: r.ok, error: r.ok && !r.added ? "Already on this list." : r.error }; }, `Added ${t.title}.`)}>
                <span className="min-w-0">
                  <span className="block truncate text-sm">{t.title}</span>
                  <span className="font-data block truncate text-[11px] uppercase text-[var(--dim)]">{t.project}</span>
                </span>
                <span className="font-pixel text-[14px] text-[var(--accent)]">+</span>
              </button>
            ))}
            <button type="button" className="font-data mt-4 text-[11px] uppercase tracking-[0.12em] text-[var(--dim)] underline underline-offset-4"
              onClick={() => { if (window.confirm(`Delete "${open.name}"?`)) { setOpenId(null); void run((t) => api.deletePlaylist({ token: t, id: open.id }), "Deleted."); } }}>
              Delete this list
            </button>
          </div>
        )}

        <div className="mt-5 flex gap-2">
          <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="New playlist name" maxLength={80} className={inputCls} aria-label="New playlist name" />
          <button type="button" className={`${btn} is-green`} disabled={!newName.trim()}
            onClick={() => run(async (t) => { const r = await api.createPlaylist({ token: t, name: newName.trim() }); if (r.ok) setNewName(""); return r; }, "Playlist created.")}>
            <span className="font-pixel text-[11px]">+ CREATE</span>
          </button>
        </div>
        {msg && <p className="font-data mt-3 text-[12px] uppercase tracking-[0.08em] text-[var(--accent)]" role="status">{msg}</p>}
      </div>
    </section>
  );
}

export function AddToPlaylistPicker({
  token,
  track,
  ensureIdentity,
  onClose,
}: {
  token: string | undefined;
  track: PlaylistEntry;
  ensureIdentity: () => Promise<string | undefined>;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const lists = usePlaylists(token);
  const [newName, setNewName] = useState("");
  const [msg, setMsg] = useState("");
  const refresh = () => qc.invalidateQueries({ queryKey: ["playlists"] });
  const withToken = async () => token ?? (await ensureIdentity());

  const add = async (id: number, name: string) => {
    const t = await withToken();
    if (!t) { setMsg("Could not sign you in as a guest."); return; }
    const r = await api.addToPlaylist({ token: t, id, trackTitle: track.title, project: track.project });
    setMsg(r.ok ? (r.added ? `Added to ${name}.` : `Already on ${name}.`) : r.error ?? "That did not save.");
    if (r.ok) refresh();
  };
  const create = async () => {
    const t = await withToken();
    if (!t) { setMsg("Could not sign you in as a guest."); return; }
    const r = await api.createPlaylist({ token: t, name: newName.trim(), trackTitle: track.title, project: track.project });
    setMsg(r.ok ? `Created ${newName.trim()} with this song.` : r.error ?? "That did not save.");
    if (r.ok) { setNewName(""); refresh(); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 sm:items-center" role="dialog" aria-label="Add to playlist">
      <div className="nes-container with-title max-h-[85vh] w-full max-w-md overflow-y-auto bg-[var(--bg)] px-4 pb-5 pt-4">
        <p className="title font-pixel text-[11px]">ADD TO PLAYLIST</p>
        <p className="truncate text-sm">{track.title}</p>
        <p className="font-data truncate text-[11px] uppercase text-[var(--dim)]">{track.project}</p>
        {(lists.data?.playlists ?? []).map((l) => (
          <button key={l.id} type="button" className={`${btn} mt-2 w-full`} onClick={() => void add(l.id, l.name)}>
            <span className="font-pixel text-[12px]">{l.name.toUpperCase()}</span>
            <span className="font-data block text-[11px] uppercase text-[var(--dim)]">{l.tracks.length} songs</span>
          </button>
        ))}
        {token && lists.data && !lists.data.playlists.length && (
          <p className="mt-3 text-sm text-[var(--dim)]">No lists yet. Make the first one:</p>
        )}
        <div className="mt-4 flex gap-2">
          <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="New playlist name" maxLength={80} className={inputCls} aria-label="New playlist name" />
          <button type="button" className={`${btn} is-green`} disabled={!newName.trim()} onClick={() => void create()}>
            <span className="font-pixel text-[11px]">+ CREATE</span>
          </button>
        </div>
        {msg && <p className="font-data mt-3 text-[12px] uppercase text-[var(--accent)]" role="status">{msg}</p>}
        <button type="button" className={`${btn} mt-4 w-full`} onClick={onClose}>
          <span className="font-pixel text-[12px]">CLOSE</span>
        </button>
      </div>
    </div>
  );
}
