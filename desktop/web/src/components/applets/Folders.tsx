// The Folders applet (kakurai/folders.ts): the host folders in the guest under ~/work. The bar item
// counts the mounted ones; the panel lists every folder used before, each with Einbinden (one
// click, the browser may ask once more) or Aushängen, and Vergessen, and adds a new one.
import { KW } from "../../kw.ts";
import { addFolder, foldersBlocker, reconnect, reconnectFolder, removeFolder, unmountFolder, useFolders } from "../../kakurai/folders.ts";
import type { PopoverProps } from "../ControlCenter.tsx";
import { AppletButton, AppletPanel, ICON, type AppletItemProps, type AppletTone } from "./Applet.tsx";
import { Count, DeviceList, DeviceRow, Empty, RowButton } from "./Devices.tsx";

const ID = "folders";

export const FolderIcon = ({ size = 16 }: { size?: number }) => (
	<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
		<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
	</svg>
);

const fail = (e: unknown) => { if ((e as DOMException)?.name !== "AbortError") KW.ui?.toast(`Ordner: ${(e as Error).message}`); };

function summary(n: number, waiting: number): { word: string; tone: AppletTone; line: string } {
	if (waiting && !n) return { word: `${waiting} bekannt`, tone: "off", line: `Ordner: ${waiting} bekannt, keiner eingebunden (klicken zum Einbinden)` };
	if (n) return { word: `${n} eingebunden`, tone: "ok", line: `Ordner: ${n} unter ~/work eingebunden` };
	return { word: "Keine", tone: "off", line: "Ordner: keiner eingebunden" };
}

export function FoldersItem(props: AppletItemProps) {
	const folders = useFolders();
	if (foldersBlocker()) return null;
	const mounted = folders.filter((f) => f.mounted).length;
	const s = summary(mounted, folders.length - mounted);
	return (
		<AppletButton id={ID} title={s.line} wide off={!mounted} tone={s.tone} {...props}>
			<FolderIcon size={ICON} />
			{mounted > 0 && <Count n={mounted} />}
		</AppletButton>
	);
}

export function FoldersPanel(props: PopoverProps) {
	const folders = useFolders();
	const mounted = folders.filter((f) => f.mounted).length;
	const waiting = folders.length - mounted;
	const s = summary(mounted, waiting);
	return (
		<AppletPanel id={ID} title="Ordner" icon={<FolderIcon />} state={s.word} tone={s.tone} width={360} {...props}
			actions={() => (
				<>
					{waiting > 1 && <button id="tb-folders-reconnect" type="button" className="btn btn-sm my-1" onClick={() => void reconnect().catch(fail)}>Alle einbinden</button>}
					<button id="tb-folders-add" type="button" data-autofocus="" className="btn btn-sm btn-primary my-1" onClick={() => void addFolder().catch(fail)}>Einbinden…</button>
				</>
			)}>
			{!folders.length ? <Empty id="tb-folders-empty">Kein Ordner. „Einbinden…“ gibt einen Ordner dieses Rechners unter ~/work an den Gast; die Agenten können darin alles ändern und löschen.</Empty>
				: (
					<DeviceList id="tb-folders-list" label="Ordner">
						{folders.map((f) => (
							<DeviceRow key={f.name} id={`tb-folder-${f.name}`} tone={f.mounted ? "ok" : "idle"} label={f.name} where={f.path}
								detail={f.mounted ? "eingebunden" : "nicht eingebunden"}>
								{f.mounted
									? <RowButton id={`tb-folder-${f.name}-unmount`} title={`${f.name} aushängen, in der Liste behalten`} onClick={() => void unmountFolder(f.name).catch(fail)}>Aushängen</RowButton>
									: <RowButton id={`tb-folder-${f.name}-mount`} title={`${f.name} wieder unter ${f.path} einbinden`} onClick={() => void reconnectFolder(f.name).catch(fail)}>Einbinden</RowButton>}
								<RowButton id={`tb-folder-${f.name}-remove`} title={`${f.name} aushängen und aus der Liste nehmen`} onClick={() => void removeFolder(f.name).catch(fail)}>Vergessen</RowButton>
							</DeviceRow>
						))}
					</DeviceList>
				)}
		</AppletPanel>
	);
}
