// The apps that are starting (kakurai/launching.ts): a pill above the Dock with a spinner and
// "<app> startet…", one line per app.
import { useLaunching } from "../kakurai/launching.ts";

export function LaunchFeedback() {
	const launching = useLaunching();
	if (!launching.length) return null;
	return (
		<div id="launch-feedback" role="status" aria-live="polite"
			className="pointer-events-none absolute bottom-20 left-1/2 z-(--z-resume) flex -translate-x-1/2 flex-col items-center gap-1.5">
			{launching.map((l) => (
				<span key={l.id} className="flex items-center gap-2.5 rounded-full border border-(--alert-border) bg-(--alert-bg) px-4 py-2 font-sans text-[13px] text-fg shadow-(--alert-shadow)">
					<span className="size-4 animate-spin rounded-full border-2 border-ink/25 border-t-accent" />
					{l.title} startet…
				</span>
			))}
		</div>
	);
}
