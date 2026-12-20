/** Minimal structured logger. Never logs request bodies or secrets. */
export interface Logger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string, err?: unknown): void;
}

function format(level: string, message: string): string {
  return `${new Date().toISOString()} [${level}] ${message}`;
}

export function createLogger(sink: Pick<Console, "log" | "warn" | "error"> = console): Logger {
  return {
    info: (m) => sink.log(format("info", m)),
    warn: (m) => sink.warn(format("warn", m)),
    error: (m, err) => sink.error(format("error", m), err instanceof Error ? `${err.message}\n${err.stack ?? ""}` : err ?? ""),
  };
}
