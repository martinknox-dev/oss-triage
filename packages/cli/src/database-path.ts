import path from "node:path"
import { OPENCODE_CHANNEL } from "./version"

export function databasePath(data: string) {
  const filename =
    process.env.OSS_TRIAGE_DB ??
    process.env.OPENCODE_DB ??
    (["latest", "dev", "beta", "next", "prod"].includes(OPENCODE_CHANNEL) ||
    process.env.OSS_TRIAGE_DISABLE_CHANNEL_DB === "1" ||
    process.env.OPENCODE_DISABLE_CHANNEL_DB === "1" ||
    process.env.OSS_TRIAGE_DISABLE_CHANNEL_DB === "true" ||
    process.env.OPENCODE_DISABLE_CHANNEL_DB === "true"
      ? "oss-triage.db"
      : `oss-triage-${OPENCODE_CHANNEL.replace(/[^a-zA-Z0-9._-]/g, "-")}.db`)
  return filename === ":memory:" ? filename : path.resolve(data, filename)
}
