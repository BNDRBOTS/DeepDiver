/**
 * Compatibility entry point for the legacy import path `server/utils/openai`.
 * The implementation lives in `server/research/openai` (same exported symbols:
 * `generateResearchReport`, `ResearchReportOptions`, outline types, constants).
 */
export * from "../research/openai";
export { default } from "../research/openai";
