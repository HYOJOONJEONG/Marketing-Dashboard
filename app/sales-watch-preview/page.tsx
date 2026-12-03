import { notFound } from "next/navigation"
import { SalesWatchPreview } from "@/components/sales-watch-preview"

export default function Page() {
  if (process.env.NODE_ENV !== "development" || process.env.VERCEL === "1" || process.env.LOCAL_ANNUAL_SANDBOX !== "1") notFound()
  return <SalesWatchPreview />
}
