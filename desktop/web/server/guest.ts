// The KakurAI guest image of this server, when it comes from a GitLab artifact
// (KAKURAI_GUEST_ARTIFACT, KAKURAI_GUEST_FILE, KAKURAI_GUEST_CACHE; server/artifact.ts): one
// instance for /distros/ (server/distros.ts) and the readiness check (server/guest-ready.ts).
import { artifactImage } from "./artifact.ts";

export const GUEST_FILE = process.env.KAKURAI_GUEST_FILE || "kakurai.erofs";
const GUEST_ARTIFACT = process.env.KAKURAI_GUEST_ARTIFACT ?? "";

export const guest = GUEST_ARTIFACT ? artifactImage(GUEST_ARTIFACT, GUEST_FILE, process.env.KAKURAI_GUEST_CACHE ?? "") : null;
