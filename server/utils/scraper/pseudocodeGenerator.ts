/**
 * Generates readable pseudocode describing a completed transformation, in
 * JavaScript, Python, or language-neutral form. Deterministic output.
 */
import type { TransformationResult } from "./types";

export interface PseudocodeOptions {
  language?: "javascript" | "python" | "java" | "generic";
  includeComments?: boolean;
  style?: "functional" | "imperative" | "object-oriented";
  includeErrorHandling?: boolean;
}

export interface PseudocodeResult {
  /** Legacy field: which transformation produced this pseudocode. */
  sourceTransformation: { id: string; outputField: string };
  pseudocode: string;
  language: string;
  style: string;
  timestamps: { start: number; end: number; duration: number };
  error?: { message: string; code?: string };
}

/** Legacy default options (exported for compatibility). */
export const DEFAULT_PSEUDOCODE_OPTIONS: Required<Omit<PseudocodeOptions, "language" | "style">> &
  Pick<PseudocodeOptions, "language" | "style"> = {
  language: "javascript",
  includeComments: true,
  style: "functional",
  includeErrorHandling: true,
};

function fnName(outputField: string): string {
  const safe = (outputField || "output").replace(/[^a-zA-Z0-9_]+/g, "_").replace(/^(\d)/, "_$1");
  return safe || "output";
}

function jsFor(t: TransformationResult, indent: string, errorHandling: boolean): string {
  const name = fnName(t.outputField);
  const body: string[] = [];
  const data = t.transformedData;
  const sample = typeof data === "string" ? JSON.stringify(data.slice(0, 60)) : JSON.stringify(data)?.slice(0, 80) ?? "null";
  body.push(`// ${t.transformationType} → outputField "${t.outputField}" (${t.sourceUrl})`);
  body.push(`// result preview: ${sample}`);
  switch (t.transformationType) {
    case "filter":
      body.push(`return input.filter((item) => matches(item));`);
      break;
    case "extract":
      body.push(`return Array.from(input.matchAll(new RegExp(pattern, "g")), (m) => m[0]);`);
      break;
    case "replace":
      body.push(`return input.replace(pattern, replacement);`);
      break;
    case "split":
      body.push(`return input.split(delimiter).map((s) => s.trim()).filter(Boolean);`);
      break;
    case "join":
      body.push(`return Array.isArray(input) ? input.join(delimiter) : String(input);`);
      break;
    case "map":
      body.push(`return Array.isArray(input) ? input.map((item) => transformItem(item)) : String(input);`);
      break;
    default:
      body.push(`return input;`);
  }
  const inner = body.map((line) => `${indent}${line}`).join("\n");
  const wrapped = errorHandling
    ? `${indent}try {\n${inner}\n${indent}} catch (error) {\n${indent}  console.error("${name} failed:", error);\n${indent}  return null;\n${indent}}`
    : inner;
  return `export function ${name}(input, { pattern, replacement, delimiter } = {}) {\n${wrapped}\n}\n`;
}

function pyFor(t: TransformationResult, indent: string, errorHandling: boolean): string {
  const name = fnName(t.outputField).toLowerCase();
  const body: string[] = [];
  switch (t.transformationType) {
    case "filter":
      body.push(`return [item for item in data if matches(item)]`);
      break;
    case "extract":
      body.push(`return re.findall(pattern, data)`);
      break;
    case "replace":
      body.push(`return re.sub(pattern, replacement, data)`);
      break;
    case "split":
      body.push(`return [part.strip() for part in data.split(delimiter) if part.strip()]`);
      break;
    case "join":
      body.push(`return delimiter.join(str(item) for item in data)`);
      break;
    case "map":
      body.push(`return [transform_item(item) for item in data]`);
      break;
    default:
      body.push(`return data`);
  }
  const inner = body.map((line) => `${indent}${line}`).join("\n");
  const wrapped = errorHandling
    ? `${indent}try:\n${indent}${inner.trimStart()}\n${indent}except Exception as error:\n${indent}    print(f"${name} failed: {error}")\n${indent}    return None`
    : inner;
  return `import re\n\n\ndef ${name}(data, pattern="", replacement="", delimiter="\\n"):\n    """${t.transformationType} transformation for "${t.outputField}"."""\n${wrapped}\n`;
}

function genericFor(t: TransformationResult): string {
  const verbs: Record<string, string> = {
    filter: 'KEEP items WHERE matches(item)',
    extract: 'COLLECT regex matches OF input',
    replace: 'REPLACE pattern WITH replacement IN input',
    split: 'SPLIT input BY delimiter',
    join: 'JOIN items WITH delimiter',
    map: 'FOR EACH item: transformItem(item)',
  };
  return [
    `ALGORITHM ${fnName(t.outputField).toUpperCase()}`,
    `INPUT input`,
    `OUTPUT transformed`,
    `BEGIN`,
    `  ${verbs[t.transformationType] ?? "RETURN input"}`,
    `  RETURN transformed`,
    `END`,
    "",
  ].join("\n");
}

export function generatePseudocode(
  transformation: TransformationResult,
  options: PseudocodeOptions = {},
  sourceId?: string,
): PseudocodeResult {
  const start = Date.now();
  const language = options.language ?? DEFAULT_PSEUDOCODE_OPTIONS.language ?? "javascript";
  const style = options.style ?? DEFAULT_PSEUDOCODE_OPTIONS.style ?? "functional";
  const includeComments = options.includeComments !== false;
  const includeErrorHandling = options.includeErrorHandling !== false;
  const indent = "  ";

  let code = "";
  if (includeComments) {
    code += `// Generated from ${transformation.sourceUrl}\n`;
    code += `// Operation: ${transformation.transformationType} · field: ${transformation.outputField}\n\n`;
  }
  if (language === "javascript") code += jsFor(transformation, indent, includeErrorHandling);
  else if (language === "python") code += pyFor(transformation, indent, includeErrorHandling);
  else code += genericFor(transformation);

  return {
    sourceTransformation: {
      id: sourceId ?? transformation.outputField,
      outputField: transformation.outputField,
    },
    pseudocode: code,
    language,
    style,
    timestamps: { start, end: Date.now(), duration: Date.now() - start },
  };
}

export default { generatePseudocode };
