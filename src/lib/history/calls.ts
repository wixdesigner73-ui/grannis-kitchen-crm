// T-HISTORY: the call rows of the etaps call-recording exports mapped as in requirements 5.2 and the owner's rules.
//   ANSWER, Answered            -> CONNECTED
//   Drop                        -> CONNECTED, dropped
//   NOANSWER, Not Answered, CANCEL, Cancel, CHANUNAVAIL -> NO_ANSWER
//   BUSY, Busy                  -> BUSY
// Skipped: robo-calls, IVR / system rows (ivrdrop, abandon, agents_unavailable, failed, CONGESTION), and inbound
// calls we did not answer (they are not our attempts). Inbound answered calls count as a contact. Pure.

import { createHash } from "node:crypto";

export type CallResultKey = "CONNECTED" | "BUSY" | "NO_ANSWER";
export type CallDirectionKey = "OUTBOUND" | "INBOUND";
export type CallSkip = "ROBO" | "SYSTEM" | "INBOUND_MISSED" | "BLANK" | "UNKNOWN";

export type CallMapping =
  | { keep: true; result: CallResultKey; dropped: boolean; direction: CallDirectionKey }
  | { keep: false; reason: CallSkip; word?: string };

const norm = (v: unknown) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").toLowerCase() : "");
const SYSTEM = ["ivrdrop", "abandon", "agents_unavailable", "failed", "congestion"];
const CONNECTED = ["answer", "answered"];
const NO_ANSWER = ["noanswer", "not answered", "cancel", "chanunavail"];
const BUSY = ["busy"];

export function mapCall(callType: unknown, disposition: unknown): CallMapping {
  const type = norm(callType);
  const disp = norm(disposition);
  if (type === "" && disp === "") return { keep: false, reason: "BLANK" };
  if (type === "robo-call") return { keep: false, reason: "ROBO" };
  if (SYSTEM.includes(disp)) return { keep: false, reason: "SYSTEM" };
  const direction: CallDirectionKey | null = type === "outbound" ? "OUTBOUND" : type === "inbound" ? "INBOUND" : null;
  if (!direction) return { keep: false, reason: "UNKNOWN", word: type };
  let result: CallResultKey;
  let dropped = false;
  if (CONNECTED.includes(disp)) result = "CONNECTED";
  else if (disp === "drop") { result = "CONNECTED"; dropped = true; }
  else if (NO_ANSWER.includes(disp)) result = "NO_ANSWER";
  else if (BUSY.includes(disp)) result = "BUSY";
  else return { keep: false, reason: "UNKNOWN", word: disp };
  if (direction === "INBOUND" && result !== "CONNECTED") return { keep: false, reason: "INBOUND_MISSED" };
  return { keep: true, result, dropped, direction };
}

// The big file has a unique id per call; the small one does not, so the key is phone + start + agent.
export function callDedupeKey(input: { file: "BIG" | "SMALL"; externalId?: string | null; phoneE164: string; calledAt: Date; agentKey: string }): string {
  if (input.file === "BIG" && input.externalId) return `big:${input.externalId}`;
  const raw = `${input.phoneE164}|${input.calledAt.toISOString()}|${input.agentKey}`;
  return `small:${createHash("sha1").update(raw).digest("hex")}`;
}

// Strip Miss / Mr / Mrs / Ms, extra spaces, case. Blank stays blank (calls without an agent).
export function normaliseAgentName(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/\s+/g, " ").trim().replace(/^(miss|mr|mrs|ms)\s+/i, "").trim().toLowerCase();
}
