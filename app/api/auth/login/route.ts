import { NextResponse } from "next/server"
import QRCode from "qrcode"
import { validateCredentials } from "@/lib/auth/auth-service"
import { createUserSessionWithStateUpdate } from "@/lib/auth/session"
import { getRequestIp, getRequestUserAgent } from "@/lib/auth/server"
import { createTotpSecret, createTotpUri, verifyTotpCode } from "@/lib/auth/totp"
import { appendActivityLog, findUserByLoginId, updateAuthState } from "@/lib/auth/store"

async function recordFailure(loginId: string, reason: string) {
  try {
    await updateAuthState(state => {
      const user = findUserByLoginId(state, loginId)
      appendActivityLog(state, {
        actorUserId: "", actorName: "미인증", actionType: "login_failure",
        targetType: "user", targetId: user?.id || "", pageKey: "login",
        beforeValue: user?.name || "알 수 없는 계정", afterValue: reason,
        ipAddress: "", sessionId: "", success: false,
      })
    })
  } catch {
    console.warn("Login failure audit unavailable")
  }
}

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

async function buildTwoFactorPayload(loginId: string, secret: string, setup: boolean, error?: string) {
  const otpauthUrl = createTotpUri({ loginId, secret })
  const message = setup ? "인증앱 등록 후 6자리 코드를 입력해주세요." : "인증앱의 6자리 코드를 입력해주세요."
  let qrDataUrl: string | null = null
  let qrError = ""
  if (setup) {
    try {
      qrDataUrl = await QRCode.toDataURL(otpauthUrl, {
        margin: 1,
        width: 220,
        color: {
          dark: "#0f172a",
          light: "#ffffff",
        },
      })
    } catch (caught) {
      qrError = caught instanceof Error ? caught.message : "QR 생성 실패"
    }
  }
  return {
    ok: false,
    requiresTwoFactor: true,
    twoFactorSetupRequired: setup,
    twoFactorResetAvailable: setup,
    message,
    error: error || "",
    qrDataUrl,
    manualSecret: setup ? secret : null,
    qrError,
    issuedAt: new Date().toISOString(),
  }
}

export async function POST(request: Request) {
  let body: any
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ ok: false, error: "잘못된 요청입니다." }, { status: 400 })
  }

  const loginId = String(body?.loginId || "").trim()
  const password = String(body?.password || "")
  const otpCode = String(body?.otpCode || "").replace(/\D/g, "").slice(0, 6)
  const resetTwoFactor = Boolean(body?.resetTwoFactor)
  const requestStartedAt = Date.now()
  const timing: Record<string, number> = {}
  if (!loginId || !password) {
    return NextResponse.json({ ok: false, error: "이름(ID)과 비밀번호를 입력해주세요." }, { status: 400 })
  }

  const result = await validateCredentials(loginId, password)
  timing.credentialsMs = Date.now() - requestStartedAt
  if (!result.ok) {
    const configurationError = result.error.includes("환경변수")
    await recordFailure(loginId, configurationError ? "서버 인증 설정 오류" : result.error)
    const error = configurationError
      ? "로그인 설정을 확인할 수 없습니다. 관리자에게 문의해 주세요."
      : "아이디 또는 비밀번호를 확인해 주세요."
    return NextResponse.json({ ok: false, error }, { status: 401 })
  }

  let twoFactorSecret = result.user.twoFactorSecret || ""
  const twoFactorEnabled = Boolean(result.user.twoFactorEnabled)

  if (twoFactorEnabled && (resetTwoFactor || !twoFactorSecret)) {
    await recordFailure(loginId, "등록된 인증앱 초기화 요청")
    return NextResponse.json({ ok: false, error: "관리자에게 2FA 초기화를 요청한 뒤 다시 로그인해주세요." }, { status: 403 })
  }

  if (resetTwoFactor) {
    twoFactorSecret = createTotpSecret()
    const resetAt = new Date().toISOString()
    await updateAuthState((state) => {
      const target = state.users.find((user) => user.id === result.user.id)
      if (!target?.active || target.twoFactorEnabled) throw new Error("인증 상태가 변경되었습니다.")
      target.twoFactorSecret = twoFactorSecret
      target.twoFactorEnabled = false
      target.twoFactorConfirmedAt = null
      target.updatedAt = resetAt
      state.userSessions = state.userSessions.filter((session) => session.userId !== target.id)
      state.presenceSessions = state.presenceSessions.filter((session) => session.userId !== target.id)
    }, { preserveConcurrentSessions: false })
    const payload = await buildTwoFactorPayload(
      result.user.loginId || result.user.name,
      twoFactorSecret,
      true,
    )
    return NextResponse.json({
      ...payload,
      message: "새 QR을 발급했습니다. 인증앱에 새로 등록한 뒤 6자리 코드를 입력해주세요.",
    })
  }

  if (!twoFactorSecret) {
    twoFactorSecret = createTotpSecret()
    await updateAuthState((state) => {
      const target = state.users.find((user) => user.id === result.user.id)
      if (!target?.active || target.twoFactorEnabled || target.twoFactorSecret) throw new Error("인증 상태가 변경되었습니다.")
      target.twoFactorSecret = twoFactorSecret
      target.twoFactorEnabled = false
      target.updatedAt = new Date().toISOString()
    }, { preserveConcurrentSessions: false })
  }

  if (!otpCode || !verifyTotpCode(twoFactorSecret, otpCode)) {
    if (otpCode) await recordFailure(loginId, twoFactorEnabled ? "인증번호 불일치" : "QR 등록 중 인증번호 불일치")
    const payload = await buildTwoFactorPayload(result.user.loginId || result.user.name, twoFactorSecret,
      !twoFactorEnabled, otpCode ? "인증번호가 올바르지 않습니다." : "")
    return NextResponse.json(payload, { status: otpCode ? 401 : 200 })
  }

  const stale = new Error("인증 상태가 변경되었습니다. 다시 로그인해주세요.")
  try {
    await createUserSessionWithStateUpdate(
    result.user,
    {
      ipAddress: getRequestIp(request),
      userAgent: getRequestUserAgent(request),
    },
    (_state, target) => {
      if (!target.active || target.twoFactorSecret !== twoFactorSecret || Boolean(target.twoFactorEnabled) !== twoFactorEnabled) throw stale
      if (!twoFactorEnabled) {
        target.twoFactorEnabled = true
        target.twoFactorConfirmedAt = new Date().toISOString()
        target.updatedAt = target.twoFactorConfirmedAt
      }
    },
    )
  } catch (error) {
    if (error !== stale) throw error
    await recordFailure(loginId, stale.message)
    return NextResponse.json({ ok: false, error: stale.message }, { status: 409 })
  }
  timing.sessionMs = Date.now() - requestStartedAt - timing.credentialsMs
  const elapsedMs = Date.now() - requestStartedAt
  if (elapsedMs > 2500) {
    console.warn("Slow auth login", {
      loginId: result.user.loginId || result.user.name,
      elapsedMs,
      ...timing,
    })
  }

  return NextResponse.json({
    ok: true,
    redirectTo: "/daily-report?view=daily-report",
    elapsedMs,
    user: {
      id: result.user.id,
      name: result.user.name,
      role: result.user.role,
      teamId: result.user.teamId,
    },
  })
}
