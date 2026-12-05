// The guest's connections as the firewall saw them (kakurai/firewall.ts): target, protocol,
// allowed or refused, how often and when last. The Network panel shows the newest PANEL_ROWS with
// a button to the Connections window (kakurai/connections.ts), which shows them all and the
// rules kept in this browser (Verbieten for one port, Immer for the whole host), each with a
// button that drops it, so its target is asked again. The panel part also has the firewall's switch.
import { useState } from "react";
import { ANY_PORT, firewallEnabled, forgetRule, setFirewallEnabled, savedRules, useConnections } from "../kakurai/firewall.ts";
import { CheckIcon, CloseIcon, NetIcon } from "./icons.tsx";
import { openConnections } from "../kakurai/connections.ts";

/** Rows in the Network panel, newest first. */
const PANEL_ROWS = 5;

const time = (at: number) => new Date(at).toLocaleTimeString();

function ConnectionRows({ limit }: { limit?: number }) {
	const list = useConnections();
	if (!list.length) return <p className="text-muted">Noch keine.</p>;
	return (
		<ul className="flex flex-col gap-0.5">
			{list.slice(0, limit ?? list.length).map((c) => (
				<li key={`${c.transport}:${c.target}`} className="flex items-baseline gap-2" title={`${c.by}, ${c.count}x, zuletzt ${time(c.at)}`}>
					<span className={`size-1.5 flex-none rounded-full ${c.allowed ? "bg-ok" : "bg-err"}`} aria-label={c.allowed ? "erlaubt" : "abgelehnt"} />
					<span className="min-w-0 flex-1 truncate font-mono text-fg">{c.target}</span>
					<span className="text-faint tabular-nums">{c.transport} · {c.count}x · {time(c.at)}</span>
				</li>
			))}
		</ul>
	);
}

/** The firewall's switch: the whole row toggles it. */
function FirewallSwitch() {
	useConnections();
	const on = firewallEnabled();
	return (
		<button id="tb-net-firewall" type="button" role="switch" aria-checked={on}
			title={on ? "Firewall aus: jede Verbindung des Gasts geht durch" : "Firewall an: neue Ziele werden abgefragt"}
			onClick={() => setFirewallEnabled(!on)}
			className="flex min-w-0 items-center gap-3 rounded-lg px-1 py-1.5 text-left font-sans text-[12.5px] text-fg hover:bg-ink/[0.07] focus-visible:bg-ink/[0.07] focus-visible:outline-none">
			<span className="min-w-0 flex-1 truncate">Firewall</span>
			<span aria-hidden="true" className={`relative h-[18px] w-8 flex-none rounded-full transition-colors ${on ? "bg-accent" : "bg-ink/20"}`}>
				<span className={`absolute top-[2px] size-[14px] rounded-full bg-white shadow-sm ring-1 ring-black/5 transition-[left] ${on ? "left-[16px]" : "left-[2px]"}`} />
			</span>
		</button>
	);
}

/** The Network panel's part: the firewall's switch, the newest connections and the way to the window. */
export function Connections() {
	return (
		<div id="net-connections" className="flex flex-col gap-1.5 px-3 py-2 text-[12px]">
			<FirewallSwitch />
			<p className="text-faint">Verbindungen{firewallEnabled() ? "" : " (Firewall aus)"}</p>
			<ConnectionRows limit={PANEL_ROWS} />
			<button type="button" className="btn btn-sm self-start" onClick={openConnections}>Alle Verbindungen…</button>
		</div>
	);
}

interface Row {
	key: string;
	host: string;
	port: string;
	transport: string;
	allowed: boolean;
	/** "Immer", "Sitzung", or how a connection was decided. */
	scope: string;
	/** Rules: drops it. */
	forget?: () => void;
	/** Connections: how often and when last. */
	detail?: string;
}

/** "tcp:example.com:443" or "example.com:443" into its host and port. */
function split(target: string): { host: string; port: string } {
	const i = target.lastIndexOf(":");
	return { host: target.slice(0, i), port: target.slice(i + 1) };
}

function ruleRows(rules: Record<string, string>): Row[] {
	return Object.entries(rules).map(([key, rule]) => {
		const transport = key.slice(0, key.indexOf(":"));
		const { host, port } = split(key.slice(transport.length + 1));
		return { key, host, port, transport, allowed: rule === "allow", scope: host.startsWith("*.") ? "Domain" : port === ANY_PORT ? "Host" : "Port", forget: () => forgetRule(key) };
	});
}

const BY: Record<string, string> = { rule: "Regel", host: "Host-Regel", domain: "Domain-Regel", off: "Firewall aus", once: "Einmalig", answer: "Antwort", timeout: "Zeitüberschreitung" };

const Status = ({ allowed }: { allowed: boolean }) => (
	<span aria-label={allowed ? "erlaubt" : "verboten"}
		className={`grid size-[18px] flex-none place-items-center rounded-full text-white ${allowed ? "bg-ok" : "bg-err"}`}>
		{allowed ? <CheckIcon size={12} /> : <CloseIcon size={12} />}
	</span>
);

const Pill = ({ children, tone }: { children: string; tone: "ok" | "muted" }) => (
	<span className={`flex-none rounded-full border px-2 py-px text-[11px] ${tone === "ok" ? "border-ok/40 text-ok" : "border-ink/15 text-muted"}`}>{children}</span>
);

/** Rows grouped by host (its name on the group's first row), alternate groups shaded. */
function Table({ rows, empty }: { rows: Row[]; empty: string }) {
	if (!rows.length) return <p className="px-4 py-6 text-center text-muted">{empty}</p>;
	const groups = new Map<string, Row[]>();
	for (const r of [...rows].sort((x, y) => x.host.localeCompare(y.host) || Number(x.port) - Number(y.port)))
		groups.set(r.host, [...(groups.get(r.host) ?? []), r]);
	return (
		<div role="table" className="min-w-0">
			<div role="row" className="sticky top-0 z-1 grid grid-cols-[minmax(120px,30%)_1fr_auto] gap-x-3 border-b border-line bg-surface px-4 py-1.5 text-[11.5px] font-semibold text-faint">
				<span role="columnheader">Ziel</span>
				<span role="columnheader">Regel</span>
				<span role="columnheader" className="sr-only">Aktionen</span>
			</div>
			{[...groups].map(([host, list], g) => (
				<div key={host} role="rowgroup" className={`mx-1.5 my-0.5 rounded-md ${g % 2 ? "bg-ink/[0.035]" : ""}`}>
					{list.map((r, i) => (
						<div key={r.key} role="row" className="grid min-h-8 grid-cols-[minmax(120px,30%)_1fr_auto] items-center gap-x-3 px-2.5 py-1">
							<span role="cell" className="min-w-0 truncate font-semibold text-fg" title={host}>{i === 0 ? host : ""}</span>
							<span role="cell" className="flex min-w-0 items-center gap-2">
								<Status allowed={r.allowed} />
								<span className="min-w-0 truncate text-fg">
									{r.allowed ? "Erlaube" : "Verbiete"} {r.port === ANY_PORT ? "alle Ports" : `Port ${r.port}`} <span className="text-faint">({r.transport.toUpperCase()})</span>
								</span>
								{r.detail && <span className="flex-none text-faint tabular-nums">{r.detail}</span>}
							</span>
							<span role="cell" className="flex items-center gap-2">
								<Pill tone={r.scope === "Port" ? "muted" : "ok"}>{r.scope}</Pill>
								{r.forget && <button type="button" className="btn btn-sm" title={`Regel für ${host}:${r.port} löschen`} onClick={r.forget}>Löschen</button>}
							</span>
						</div>
					))}
				</div>
			))}
		</div>
	);
}

type View = "rules" | "connections";

/** The Connections window's body: a header with the counts, Regeln and Verbindungen as tabs. */
export function ConnectionsWindow({ id }: { id: string }) {
	const list = useConnections();
	const [view, setView] = useState<View>("rules");
	const rules = ruleRows(savedRules());
	const connections: Row[] = list.map((c) => ({
		key: `${c.transport}:${c.target}`, ...split(c.target), transport: c.transport, allowed: c.allowed,
		scope: BY[c.by] ?? c.by, detail: `${c.count}x · ${time(c.at)}`,
	}));
	return (
		<div id={id} className="flex h-full min-h-0 flex-col text-[12.5px] select-text">
			<header className="flex items-center gap-3 border-b border-line px-4 py-3">
				<span className="grid size-10 flex-none place-items-center rounded-xl bg-accent text-white"><NetIcon size={22} /></span>
				<div className="min-w-0 flex-1">
					<h2 className="text-[15px] font-semibold text-fg">Netzwerkregeln</h2>
					<p className="text-muted">{rules.length} Regeln · {list.length} Verbindungen{firewallEnabled() ? "" : " · Firewall aus"}</p>
				</div>
				<div role="tablist" className="flex flex-none gap-1">
					{(["rules", "connections"] as const).map((v) => (
						<button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)}
							className={`btn btn-sm ${view === v ? "btn-primary" : ""}`}>{v === "rules" ? "Regeln" : "Verbindungen"}</button>
					))}
				</div>
			</header>
			<div className="min-h-0 flex-1 overflow-y-auto pb-2">
				{view === "rules"
					? <Table rows={rules} empty="Keine Regeln. Verbieten und Immer legen hier Regeln an." />
					: <Table rows={connections} empty="Noch keine Verbindungen." />}
			</div>
		</div>
	);
}
