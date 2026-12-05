// The firewall's questions (kakurai/firewall.ts): one card per target the guest wants to reach,
// over the desktop at its top right: Einmalig (these connections, no rule), Verbieten (a rule that
// refuses this port), Immer (a rule that allows the whole host), Alle (a rule that allows its domain,
// *.example.org), the rules kept in this browser.
import { answer, useFirewallRequests, wildcardOf, type Answer } from "../kakurai/firewall.ts";
import { AlertButton } from "./Dialog.tsx";

const BUTTONS: { a: Answer; label: string; kind?: "primary" | "danger" }[] = [
	{ a: "once", label: "Einmalig", kind: "primary" },
	{ a: "deny", label: "Verbieten", kind: "danger" },
	{ a: "always", label: "Immer" },
	{ a: "all", label: "Alle" },
];

export function FirewallPrompt() {
	const requests = useFirewallRequests();
	if (!requests.length) return null;
	return (
		<div id="firewall" className="pointer-events-none absolute right-6 top-4 z-(--z-resume) flex w-[min(23rem,calc(100%-3rem))] flex-col gap-2">
			{requests.map((r) => (
				<section key={r.key} role="alertdialog" aria-label={`Verbindung zu ${r.target}`}
					className="pointer-events-auto min-w-0 rounded-2xl border border-(--alert-border) bg-(--alert-bg) p-3.5 font-sans text-[13px] text-fg shadow-(--alert-shadow)">
					<p className="text-[12.5px] text-muted">Der Gast möchte sich verbinden ({r.transport.toUpperCase()}) mit</p>
					<p className="mt-1 break-all font-mono text-[13px] text-fg">{r.target}</p>
					<div className="mt-2.5 grid grid-cols-4 gap-1.5">
						{BUTTONS.map((b) => (
							<AlertButton key={b.a} kind={b.kind} className="min-w-0 px-2" title={b.a === "all" ? `Alle unter ${wildcardOf(r.host)} immer erlauben` : undefined} onClick={() => answer(r.key, b.a)}>{b.label}</AlertButton>
						))}
					</div>
				</section>
			))}
		</div>
	);
}
