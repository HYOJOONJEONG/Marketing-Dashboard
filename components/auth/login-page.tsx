"use client"

import { REGEXP_ONLY_DIGITS } from "input-otp"
import { ArrowLeft, ArrowRight, Check, CircleAlert, Eye, EyeOff, Loader2, LockKeyhole, Moon, RefreshCw, Sun, UserRound } from "lucide-react"
import { useRouter } from "next/navigation"
import { useEffect, useRef, useState } from "react"
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp"
import styles from "./login-page.module.css"

type TwoFactorState = {
  required: boolean
  setupRequired: boolean
  qrDataUrl: string | null
  manualSecret: string | null
  resetAvailable: boolean
  issuedAt: string | null
}

const EMPTY_TWO_FACTOR: TwoFactorState = {
  required: false,
  setupRequired: false,
  qrDataUrl: null,
  manualSecret: null,
  resetAvailable: false,
  issuedAt: null,
}

function LoginScreen({ children }: { children: React.ReactNode }) {
  const [dark, setDark] = useState(false)

  useEffect(() => {
    const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches
    try {
      const preference = localStorage.getItem("login-appearance")
      setDark(preference ? preference === "dark" : prefersDark)
    } catch {
      setDark(prefersDark)
    }
  }, [])

  const toggleAppearance = () => {
    setDark(!dark)
    try {
      localStorage.setItem("login-appearance", dark ? "light" : "dark")
    } catch {
      // The current page still supports theme changes when browser storage is blocked.
    }
  }
  const label = dark ? "라이트 모드로 전환" : "다크 모드로 전환"

  return (
    <main className={styles.scene} data-theme={dark ? "dark" : "light"}>
      <section aria-labelledby="login-title" className={styles.panel}>
        <button type="button" onClick={toggleAppearance} className={styles.appearance} aria-label={label} title={label}>
          {dark ? <Sun className="size-5" /> : <Moon className="size-5" />}
        </button>
        {children}
      </section>
    </main>
  )
}

export function LoginPage() {
  const router = useRouter()
  const formRef = useRef<HTMLFormElement | null>(null)
  const otpInputRef = useRef<HTMLInputElement | null>(null)
  const submittedOtpRef = useRef("")
  const otpFailures = useRef(0)
  const [showPassword, setShowPassword] = useState(false)
  const [capsLock, setCapsLock] = useState(false)
  const [loginId, setLoginId] = useState("")
  const [password, setPassword] = useState("")
  const [otpCode, setOtpCode] = useState("")
  const [twoFactor, setTwoFactor] = useState<TwoFactorState>(EMPTY_TWO_FACTOR)
  const [notice, setNotice] = useState("")
  const [error, setError] = useState("")
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isRedirecting, setIsRedirecting] = useState(false)

  useEffect(() => {
    router.prefetch("/daily-report?view=daily-report")
  }, [router])

  useEffect(() => {
    // On first setup the phone keyboard would cover the QR code.
    if (!twoFactor.required || (twoFactor.setupRequired && !error)) return
    otpInputRef.current?.focus()
  }, [twoFactor.required, twoFactor.setupRequired, error])

  useEffect(() => {
    if (!twoFactor.required || isSubmitting || isRedirecting || otpCode.length !== 6) return
    if (submittedOtpRef.current === otpCode) return
    submittedOtpRef.current = otpCode
    formRef.current?.requestSubmit()
  }, [isRedirecting, isSubmitting, otpCode, twoFactor.required])

  const submitLogin = async (resetTwoFactor = false) => {
    if (isSubmitting || isRedirecting) return

    setError("")
    setNotice("")
    setIsSubmitting(true)
    if (resetTwoFactor) {
      setOtpCode("")
      submittedOtpRef.current = ""
    }

    const controller = new AbortController()
    const timeoutId = window.setTimeout(() => controller.abort(), 20000)
    let keepPending = false

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ loginId, password, otpCode: resetTwoFactor ? "" : otpCode, resetTwoFactor }),
        signal: controller.signal,
      })
      const payload = await response.json().catch(() => null)
      if (payload?.requiresTwoFactor) {
        if (!response.ok) {
          setOtpCode("")
          submittedOtpRef.current = ""
        }
        setTwoFactor({
          required: true,
          setupRequired: Boolean(payload.twoFactorSetupRequired),
          qrDataUrl: payload.qrDataUrl || null,
          manualSecret: payload.manualSecret || null,
          resetAvailable: Boolean(payload.twoFactorSetupRequired && payload.twoFactorResetAvailable),
          issuedAt: payload.issuedAt || null,
        })
        if (response.ok) {
          otpFailures.current = 0
          setNotice(payload?.message || "인증 앱의 6자리 코드를 입력해 주세요.")
          setShowPassword(false)
          setCapsLock(false)
          setError("")
        } else {
          setNotice("")
          otpFailures.current += 1
          const recovery = payload.twoFactorSetupRequired
            ? "현재 화면의 QR을 다시 등록해주세요."
            : "계속 실패하면 관리자에게 2FA 초기화를 요청한 뒤 새 QR을 등록해주세요."
          setError(otpFailures.current >= 3
            ? "인증번호가 연속으로 일치하지 않습니다. 휴대폰 자동 시간 설정을 확인해주세요. " + recovery
            : payload.error || "인증번호가 올바르지 않습니다.")
        }
        return
      }
      if (!response.ok || !payload?.ok) {
        setError(payload?.error || "로그인에 실패했습니다.")
        return
      }
      keepPending = true
      setIsRedirecting(true)
      router.replace(payload?.redirectTo || "/daily-report?view=daily-report")
    } catch (loginError) {
      setIsRedirecting(false)
      setError(
        loginError instanceof DOMException && loginError.name === "AbortError"
          ? "로그인 확인이 지연되고 있습니다. 잠시 후 다시 시도해 주세요."
          : "로그인 처리 중 오류가 발생했습니다. 잠시 후 다시 시도해주세요.",
      )
    } finally {
      window.clearTimeout(timeoutId)
      if (!keepPending) {
        setIsSubmitting(false)
      }
    }
  }

  const handleLogin = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    await submitLogin(false)
  }

  const requestTwoFactorReset = () => {
    if (isSubmitting || isRedirecting) return
    const confirmed = window.confirm("새 QR을 발급할까요? 기존 인증앱 코드는 폐기되고, 새 QR 등록 후 6자리 코드를 입력해야 로그인됩니다.")
    if (!confirmed) return
    void submitLogin(true)
  }

  const busy = isSubmitting || isRedirecting
  const submitLabel = isRedirecting ? "로그인 중" : isSubmitting ? "확인 중" : twoFactor.required ? "로그인" : "다음"

  const editCredentials = () => {
    setTwoFactor(EMPTY_TWO_FACTOR)
    setOtpCode("")
    setError("")
    setNotice("")
    submittedOtpRef.current = ""
    otpFailures.current = 0
  }

  const checkCapsLock = (event: React.KeyboardEvent<HTMLInputElement>) => {
    setCapsLock(event.getModifierState("CapsLock"))
  }

  return (
    <LoginScreen>
        <header className="text-center">
          {twoFactor.setupRequired ? (
            <h1 id="login-title" className="text-xl leading-9 font-bold">인증 앱 등록</h1>
          ) : (
            <>
              <img src="/sign-in-lock.webp" width="68" height="68" alt="" className="mx-auto drop-shadow-md" />
              <h1 id="login-title" className="mt-4 text-[28px] leading-9 font-bold">로그인</h1>
            </>
          )}
          <ol aria-label="로그인 단계" className={styles.steps}>
            <li aria-current={!twoFactor.required ? "step" : undefined}>
              <span>{twoFactor.required ? <Check aria-label="완료" className="size-4" /> : 1}</span>
              계정 확인
            </li>
            <li aria-current={twoFactor.required ? "step" : undefined}>
              <span>2</span>
              추가 인증
            </li>
          </ol>
        </header>

        <form ref={formRef} className={twoFactor.setupRequired ? "mt-4" : "mt-8"} onSubmit={handleLogin} aria-busy={busy}>
          <fieldset hidden={twoFactor.required} disabled={twoFactor.required} className="space-y-5">
            <div>
              <label htmlFor="login-id" className="mb-2 block text-sm font-semibold">아이디</label>
              <div className={styles.field}>
                <UserRound aria-hidden="true" />
                <input
                  id="login-id"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="이름 또는 아이디"
                  value={loginId}
                  readOnly={busy}
                  onChange={(event) => {
                    setLoginId(event.target.value)
                    setError("")
                  }}
                  aria-label="이름 또는 로그인 아이디"
                />
              </div>
            </div>
            <div>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-x-2">
                <label htmlFor="login-password" className="text-sm font-semibold">비밀번호</label>
                {capsLock && <span role="status" className="text-xs font-semibold text-[var(--accent)]">Caps Lock 켜짐</span>}
              </div>
              <div className={styles.field}>
                <LockKeyhole aria-hidden="true" />
                <input
                  id="login-password"
                  autoComplete="current-password"
                  placeholder="비밀번호 입력"
                  type={showPassword ? "text" : "password"}
                  value={password}
                  readOnly={busy}
                  onKeyDown={checkCapsLock}
                  onKeyUp={checkCapsLock}
                  onBlur={() => setCapsLock(false)}
                  onChange={(event) => {
                    setPassword(event.target.value)
                    setError("")
                  }}
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setShowPassword((prev) => !prev)}
                  className={styles.reveal}
                  aria-label={showPassword ? "비밀번호 숨기기" : "비밀번호 보기"}
                  title={showPassword ? "비밀번호 숨기기" : "비밀번호 보기"}
                >
                  {showPassword ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
                </button>
              </div>
            </div>
          </fieldset>

          {twoFactor.required && (
            <div className={twoFactor.setupRequired ? "space-y-3" : "space-y-5"}>
              {notice && !isRedirecting && (
                <p className="text-center text-sm leading-6 break-keep text-[var(--secondary-text)]" role="status">{notice}</p>
              )}
              {twoFactor.setupRequired && (
                <div className="text-center text-sm text-[var(--secondary-text)]">
                  {twoFactor.qrDataUrl && (
                    <img src={twoFactor.qrDataUrl} alt="인증 앱 등록용 QR 코드" width={220} height={220} className="mx-auto max-w-full rounded-lg border-8 border-white" />
                  )}
                  {twoFactor.issuedAt && (
                    <div className="mt-1 text-xs">발급 시각 {new Date(twoFactor.issuedAt).toLocaleTimeString("ko-KR")}</div>
                  )}
                  <div className="mt-1 flex flex-wrap items-center justify-center gap-x-5">
                    {twoFactor.manualSecret && (
                      <details className="min-w-0 open:w-full" open={!twoFactor.qrDataUrl}>
                        <summary className="cursor-pointer py-3 font-semibold text-[var(--accent)]">수동 입력 키</summary>
                        <code className="block rounded-lg bg-[var(--field)] p-3 break-all select-all">{twoFactor.manualSecret}</code>
                      </details>
                    )}
                    {twoFactor.resetAvailable && (
                      <button
                        type="button"
                        onClick={requestTwoFactorReset}
                        disabled={busy}
                        className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 hover:text-[var(--accent)] disabled:cursor-wait"
                      >
                        <RefreshCw aria-hidden="true" className="size-4" />새 QR 다시 발급
                      </button>
                    )}
                  </div>
                </div>
              )}
              <div>
                <label htmlFor="login-otp" className="mb-2 block text-sm font-semibold">인증번호</label>
                <InputOTP
                  id="login-otp"
                  ref={otpInputRef}
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  maxLength={6}
                  pattern={REGEXP_ONLY_DIGITS}
                  pasteTransformer={(value) => value.replace(/\D/g, "")}
                  value={otpCode}
                  readOnly={busy}
                  aria-invalid={!!error}
                  onChange={(nextCode) => {
                    setOtpCode(nextCode)
                    setError("")
                    if (nextCode.length < 6) submittedOtpRef.current = ""
                  }}
                  aria-label="2FA 인증번호"
                >
                  <InputOTPGroup className="grid w-full grid-cols-6 gap-1.5 sm:gap-2">
                    {Array.from({ length: 6 }, (_, index) => (
                      <InputOTPSlot
                        key={index}
                        index={index}
                        className="h-13 w-full rounded-[10px] border border-[var(--line)] bg-[var(--field)] text-xl font-semibold tabular-nums first:rounded-l-[10px] last:rounded-r-[10px] data-[active=true]:border-[var(--accent)] data-[active=true]:ring-blue-400/25"
                      />
                    ))}
                  </InputOTPGroup>
                </InputOTP>
              </div>
            </div>
          )}

          {error && (
            <div className="mt-4 flex items-start gap-2 rounded-lg bg-rose-500/10 px-3 py-2.5 text-sm leading-5 break-keep text-[var(--error-text)]" role="alert">
              <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className={styles.submit}
          >
            {busy && <Loader2 aria-hidden="true" className="size-5 motion-safe:animate-spin" />}
            {submitLabel}
            {!busy && <ArrowRight aria-hidden="true" className="size-[18px]" />}
          </button>
          {twoFactor.required && (
            <button
              type="button"
              disabled={busy}
              onClick={editCredentials}
              className="mx-auto mt-3 flex min-h-11 cursor-pointer items-center justify-center gap-1.5 text-sm font-medium text-[var(--secondary-text)] hover:text-[var(--accent)] disabled:cursor-wait"
            >
              <ArrowLeft aria-hidden="true" className="size-4" />계정 다시 입력
            </button>
          )}
        </form>
    </LoginScreen>
  )
}
