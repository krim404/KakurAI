// The Account applet (kakurai/session.ts): the Authentik login. The bar item shows whether the
// user is logged in; the panel logs in (a popup) and says whether the agents have the LLM key.
import { KW } from "../../kw.ts";
import { logIn, useSession, type Session } from "../../kakurai/session.ts";
import type { PopoverProps } from "../ControlCenter.tsx";
import { AppletButton, AppletPanel, ICON, type AppletItemProps } from "./Applet.tsx";
import { Empty } from "./Devices.tsx";

const ID = "account";

export const AccountIcon = ({ size = 16 }: { size?: number }) => (
	<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
		<circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7" />
	</svg>
);

/** The LLM key's state in a few words. */
const llmLine = (s: Session) => s.llm ? "LLM-Key im Gast" : s.pending ? "LLM-Key wird eingerichtet" : s.llmError ? "LLM-Key nicht eingerichtet" : "kein LLM-Key";

/** Hermes' part of the LLM setup in a sentence. */
const hermesLine = (s: Session) => s.hermes === "pending" ? "Hermes wird noch eingerichtet …"
	: s.hermes === "failed" ? `Hermes ließ sich nicht einrichten: ${s.hermesError}`
	: "Hermes nutzt ihn auch.";

const run = () => void logIn().then((line) => KW.ui?.toast(line), (e: Error) => KW.ui?.toast(`Login: ${e.message}`));

export function AccountItem(props: AppletItemProps) {
	const s = useSession();
	const title = s.user ? `Angemeldet als ${s.user}, ${llmLine(s)}` : "Nicht angemeldet";
	return (
		<AppletButton id={ID} title={title} off={!s.user} tone={s.user && !s.llm ? "warn" : undefined} {...props}>
			<AccountIcon size={ICON} />
		</AppletButton>
	);
}

export function AccountPanel(props: PopoverProps) {
	const s = useSession();
	return (
		<AppletPanel id={ID} title="Konto" icon={<AccountIcon />} state={s.user ? "Angemeldet" : "Abgemeldet"} tone={s.user ? (s.llm || s.pending ? "ok" : "warn") : "off"} width={340} {...props}
			actions={() => (
				<button id="tb-account-login" type="button" data-autofocus="" className="btn btn-sm btn-primary my-1" onClick={run}>
					{s.user ? "Neu anmelden" : "Authentik login"}
				</button>
			)}>
			<Empty id="tb-account-state">
				{s.user
					? <>Angemeldet als <b className="text-fg">{s.user}</b>. {s.llm ? `Dein LiteLLM-Key ist im Gast: pi, Codex und opencode nutzen ihn in neuen Terminals. ${hermesLine(s)}`
						: s.pending ? "Dein LiteLLM-Key wird im Gast eingerichtet …"
						: s.llmError ? `Dein LiteLLM-Key ließ sich nicht im Gast einrichten: ${s.llmError}`
						: "Dieses Konto hat keinen LiteLLM-Key."}</>
					: "Der Login öffnet Authentik in einem Browser-Fenster und gibt danach deinen LiteLLM-Key an die Agenten im Gast."}
			</Empty>
		</AppletPanel>
	);
}
