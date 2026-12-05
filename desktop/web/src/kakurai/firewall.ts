// The guest's firewall: a new connection to a target (name or address, and port) without a rule
// waits for the user's answer (components/FirewallPrompt.tsx). "once" lets the waiting
// connections through and keeps nothing; "deny" keeps a rule that refuses that target, "always"
// one that allows the host on every port, "all" one that allows its whole domain (wildcardOf()),
// all in this browser (localStorage RULES_KEY). A target's own rule wins over its host's, and
// that over its domain's. Unanswered requests are refused after
// ANSWER_TIMEOUT_MS. Switched off (the Network panel, localStorage ENABLED_KEY), every target is
// let through and only listed. The relay (page/serve.mjs) refuses the host's loopback addresses
// whatever the firewall says.
import { useSyncExternalStore } from "react";
import type { NetPolicyInfo, NetPolicyVerdict } from "../sdk.ts";

const RULES_KEY = "kakurai.firewall";
const ENABLED_KEY = "kakurai.firewall.enabled";
const ANSWER_TIMEOUT_MS = 60_000;
/** Entries the connection list keeps, newest first. */
const LOG_LIMIT = 200;
/** The port part of a rule that covers every port of its host. */
export const ANY_PORT = "*";

export type Answer = "once" | "deny" | "always" | "all";
export type Rule = "allow" | "deny";

export interface FirewallRequest {
	key: string;
	transport: "tcp" | "udp";
	host: string;
	port: number;
	/** What the guest asked for: the sniffed or looked-up name, else the address, with the port. */
	target: string;
}

export interface Connection {
	target: string;
	transport: "tcp" | "udp";
	allowed: boolean;
	/** Why: "rule", "host", "domain", "off", "once", "answer" or "timeout". */
	by: string;
	/** Date.now() of the last connection to it. */
	at: number;
	count: number;
}

interface Pending { request: FirewallRequest; waiters: ((allowed: boolean) => void)[]; timer: ReturnType<typeof setTimeout> }

const pending = new Map<string, Pending>();
const listeners = new Set<() => void>();
const logListeners = new Set<() => void>();
let snapshot: FirewallRequest[] = [];
let log: Connection[] = [];
let enabled = readEnabled();

function readEnabled(): boolean {
	try {
		return localStorage.getItem(ENABLED_KEY) !== "0";
	} catch {
		return true;
	}
}

const ruleKey = (transport: string, host: string, port: number | string) => `${transport}:${host}:${port}`;

function loadRules(): Record<string, Rule> {
	try {
		return JSON.parse(localStorage.getItem(RULES_KEY) ?? "{}") as Record<string, Rule>;
	} catch {
		return {};
	}
}

function storeRules(rules: Record<string, Rule>): void {
	try {
		localStorage.setItem(RULES_KEY, JSON.stringify(rules));
	} catch (e) {
		console.error("firewall: rules not saved", e);
	}
	log = [...log];
	for (const fn of [...logListeners]) fn();
}

function changed(): void {
	snapshot = [...pending.values()].map((p) => p.request);
	for (const fn of [...listeners]) fn();
}

function record(transport: "tcp" | "udp", target: string, allowed: boolean, by: string): void {
	const old = log.find((c) => c.target === target && c.transport === transport);
	const entry = { target, transport, allowed, by, at: Date.now(), count: (old?.count ?? 0) + 1 };
	log = [entry, ...log.filter((c) => c !== old)].slice(0, LOG_LIMIT);
	for (const fn of [...logListeners]) fn();
}

function settle(key: string, allowed: boolean, by: string): void {
	const p = pending.get(key);
	if (!p) return;
	clearTimeout(p.timer);
	pending.delete(key);
	for (const w of p.waiters) {
		w(allowed);
		record(p.request.transport, p.request.target, allowed, by);
	}
	changed();
}

/** The verdict of the rules for a target, and which rule gave it, or null without one. */
function decide(rules: Record<string, Rule>, transport: string, host: string, port: number): { allowed: boolean; by: string } | null {
	const own = rules[ruleKey(transport, host, port)];
	if (own) return { allowed: own === "allow", by: "rule" };
	const any = rules[ruleKey(transport, host, ANY_PORT)];
	if (any) return { allowed: any === "allow", by: "host" };
	// "*.example.org" covers example.org and every name below it, the nearest such rule first.
	const labels = host.split(".");
	for (let i = 0; i < labels.length - 1; i++) {
		const wild = rules[ruleKey(transport, `*.${labels.slice(i).join(".")}`, ANY_PORT)];
		if (wild) return { allowed: wild === "allow", by: "domain" };
	}
	return null;
}

/**
 * The domain an "all" answer allows: the last two labels of a name ("static.google.de":
 * "*.google.de"), or the address itself. shortcut: no public suffix list, so "a.example.co.uk"
 * gives "*.co.uk"; take the list when such names come up.
 */
export function wildcardOf(host: string): string {
	if (/^[\d.]+$/.test(host) || !host.includes(".")) return host;
	return `*.${host.split(".").slice(-2).join(".")}`;
}

/** The user's answer to the request `key`. */
export function answer(key: string, a: Answer): void {
	const p = pending.get(key);
	if (!p) return;
	if (a === "once") {
		settle(key, true, "once");
		return;
	}
	const { transport, host, port } = p.request;
	const rules = loadRules();
	if (a === "always") rules[ruleKey(transport, host, ANY_PORT)] = "allow";
	else if (a === "all") rules[ruleKey(transport, wildcardOf(host), ANY_PORT)] = "allow";
	else rules[ruleKey(transport, host, port)] = "deny";
	storeRules(rules);
	// The new rule may answer other waiting requests too (Immer: the host's other ports).
	for (const [k, other] of [...pending]) {
		const v = decide(rules, other.request.transport, other.request.host, other.request.port);
		if (v) settle(k, v.allowed, "answer");
	}
}

/** policyBackend() policy: a rule's verdict, else the user's answer. */
export function firewallPolicy(info: NetPolicyInfo): NetPolicyVerdict | Promise<NetPolicyVerdict> {
	const host = info.name ?? info.dnsName ?? info.host;
	const target = `${host}:${info.port}`;
	if (!enabled) {
		record(info.transport, target, true, "off");
		return true;
	}
	const v = decide(loadRules(), info.transport, host, info.port);
	if (v) {
		record(info.transport, target, v.allowed, v.by);
		return v.allowed;
	}
	const key = ruleKey(info.transport, host, info.port);
	return new Promise<boolean>((resolve) => {
		const p = pending.get(key);
		if (p) { p.waiters.push(resolve); return; }
		const timer = setTimeout(() => settle(key, false, "timeout"), ANSWER_TIMEOUT_MS);
		pending.set(key, { request: { key, transport: info.transport, host, port: info.port, target }, waiters: [resolve], timer });
		changed();
	});
}

/** Keeps a rule that allows one target (the page's own needs, such as the LLM endpoint). */
export function allowTarget(transport: "tcp" | "udp", host: string, port: number): void {
	const rules = loadRules();
	if (rules[ruleKey(transport, host, port)] === "allow") return;
	rules[ruleKey(transport, host, port)] = "allow";
	storeRules(rules);
}

/** The kept rules, by key ("tcp:host:port", ANY_PORT for the whole host). */
export function savedRules(): Record<string, Rule> {
	return loadRules();
}

/** Drops a kept rule: its target is asked again. */
export function forgetRule(key: string): void {
	const rules = loadRules();
	delete rules[key];
	storeRules(rules);
}

/** Whether the firewall asks for new targets (else it lets every target through). */
export const firewallEnabled = (): boolean => enabled;

/** Switches the firewall on or off, kept in this browser; off answers the waiting requests too. */
export function setFirewallEnabled(on: boolean): void {
	enabled = on;
	try {
		localStorage.setItem(ENABLED_KEY, on ? "1" : "0");
	} catch (e) {
		console.error("firewall: switch not saved", e);
	}
	if (!on) for (const k of [...pending.keys()]) settle(k, true, "off");
	log = [...log];
	for (const fn of [...logListeners]) fn();
}

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const subscribeLog = (fn: () => void) => { logListeners.add(fn); return () => { logListeners.delete(fn); }; };

/** The requests waiting for an answer; the component re-renders when they change. */
export const useFirewallRequests = (): FirewallRequest[] => useSyncExternalStore(subscribe, () => snapshot);

/** The guest's connections, newest first; re-renders when they or the rules change. */
export const useConnections = (): Connection[] => useSyncExternalStore(subscribeLog, () => log);
