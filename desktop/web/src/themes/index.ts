// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
// The desktop theme (types.ts tells what one is): KDE Plasma, not
// selectable; :root's data-desktop names the theme shown (index.html sets it
// before the first paint). Its module (its parts and its stylesheet) is
// fetched at start; main.tsx awaits initTheme() before the first render. A
// theme that fails to load leaves the page's own, which needs no module.
import { useSyncExternalStore } from "react";
import type { ThemeInfo, ThemeModule, ThemeParts } from "./types.ts";

export type { ThemeInfo, ThemeModule, ThemeParts, WindowTitleProps } from "./types.ts";

/** The page's own theme: no module, every part the page's. */
export const OWN_THEME = "unkernel";
/** The theme of a profile that chose none (index.html's script decides the same, for the first paint). */
export const DEFAULT_THEME = "kde";

export const THEMES: ThemeInfo[] = [
	{ id: OWN_THEME, name: "unkernel", load: async () => ({ theme: {} }) },
	{ id: "kde", name: "KDE Plasma", load: () => import("./kde/index.tsx") },
];


interface Shown { id: string; parts: Partial<ThemeParts>; scheme?: "light" | "dark" }
let shown: Shown = { id: OWN_THEME, parts: {} };
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

/** The theme shown: its id, the parts it replaces, and its one colour scheme if it has only one. */
export const shownTheme = (): Shown => shown;
/** The theme shown; the component re-renders when it changes. */
export const useTheme = (): Shown => useSyncExternalStore(subscribe, shownTheme);

let wanted = OWN_THEME;
async function show(id: string): Promise<boolean> {
	wanted = id;
	let mod: ThemeModule;
	try {
		mod = (await THEMES.find((t) => t.id === id)!.load()).theme;
	} catch (e) {
		console.error(`desktop theme ${id} failed to load`, e);
		return false;
	}
	if (wanted !== id) return false; // another one was chosen meanwhile
	shown = { id, parts: mod.parts ?? {}, scheme: mod.scheme };
	document.documentElement.dataset.desktop = id;
	for (const fn of [...listeners]) fn();
	return true;
}

/** Shows DEFAULT_THEME, the only one offered. Resolves once it is shown (or failed to load). */
export async function initTheme(): Promise<boolean> {
	const ok = await show(DEFAULT_THEME);
	// The default did not load: the page's own, which needs no fetch.
	return ok || show(OWN_THEME);
}

