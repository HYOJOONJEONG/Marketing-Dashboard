import { resolveRequestSession } from "@/lib/auth/session"
import { buildPermissionIndex, hasPermission } from "@/lib/auth/permissions"

export function isSalesWatchLocalPreview() {
  return process.env.NODE_ENV === "development" && process.env.VERCEL !== "1" && process.env.LOCAL_ANNUAL_SANDBOX === "1"
}

export async function salesWatchRequestAllowed() {
  if (isSalesWatchLocalPreview()) return true
  const session = await resolveRequestSession()
  return Boolean(session && hasPermission(buildPermissionIndex(session.state, session.user), "salesWatch", "view"))
}
