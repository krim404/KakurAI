// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
// Settings > Desktop (Settings.tsx; the state is desktop.ts): how the
// desktop looks, applied at once and kept in this browser (localStorage
// kw.desktop), not a boot option.
// - Wallpaper: thumbnails of the built-in default (the gradient and the
//   mark) and the CSS presets; a click applies one. No photos: nothing is
//   fetched for the wallpaper.
// More desktop options go in as further groups (an H3 and their controls)
// in DesktopSettings below.
import type { ReactNode } from "react";
import { PRESETS, setWallpaper, useDesktop, wallpaperKey, type Wallpaper } from "../desktop.ts";
import { H3 } from "./AppShell.tsx";
import { Theme } from "./Options.tsx";

/** The default wallpaper in a thumbnail: style.css's #app gradient and #desktop mark. */
const DEFAULT_THUMB = {
	background: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32' fill='none' stroke='%23fff' stroke-linecap='round' stroke-linejoin='round'%3E%3Crect x='.5' y='.5' width='31' height='31' rx='7.5' stroke-opacity='.12'/%3E%3Cpath d='M9 11l5.5 5L9 21M16.5 21.5H23' stroke-width='2.4' stroke-opacity='.18'/%3E%3C/svg%3E\") center / 22px no-repeat, radial-gradient(130% 90% at 50% -10%, #171717 0%, #070707 55%, #000 100%)",
};
const Spinner = () => <span className="size-4 animate-spin rounded-full border-2 border-ink/25 border-t-ink" />;

export function DesktopSettings() {
	return (
		<>
			<Theme />
			<H3>Wallpaper</H3>
			<Builtins />
		</>
	);
}

const GRID = "grid grid-cols-[repeat(auto-fill,minmax(92px,1fr))] gap-2.5 pointer-coarse:grid-cols-[repeat(auto-fill,minmax(104px,1fr))]";

/** A wallpaper's thumbnail button: pressed while it is the wallpaper, a spinner while it loads. */
function Tile({ label, w, children }: { label: string; w: Wallpaper; children: ReactNode }) {
	const key = wallpaperKey(w);
	const on = useDesktop((s) => wallpaperKey(s.prefs.wallpaper) === key);
	const busy = useDesktop((s) => s.pending === key);
	return (
		<button type="button" aria-pressed={on} aria-label={label} title={label} onClick={() => void setWallpaper(w)}
			className="relative aspect-[16/10] overflow-hidden rounded-md border border-line bg-surface transition-[border-color,box-shadow] outline-none hover:border-(--line-hover) focus-visible:ring-2 focus-visible:ring-accent aria-pressed:border-fg aria-pressed:ring-2 aria-pressed:ring-fg/70">
			{children}
			{busy && <span className="absolute inset-0 grid place-items-center bg-bg/45"><Spinner /></span>}
		</button>
	);
}

function Builtins() {
	return (
		<div className={GRID}>
			<Tile label="Default" w={{ kind: "default" }}><span className="absolute inset-0" style={DEFAULT_THUMB} /></Tile>
			{PRESETS.map((p) => (
				<Tile key={p.id} label={p.name} w={{ kind: "preset", id: p.id }}><span className="absolute inset-0" style={{ background: p.css }} /></Tile>
			))}
		</div>
	);
}
