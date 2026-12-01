"use client"

import { useState, useEffect } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Loader2, AlertCircle } from "lucide-react"
import { apiClient } from "@/lib/api-client"
import { useAuth } from "@/context/auth-context"

export function VerifyForm() {
  const [code, setCode] = useState("")
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [isExpired, setIsExpired] = useState(false)
  const [countdown, setCountdown] = useState(30)
  const [canResend, setCanResend] = useState(false)

  const router = useRouter()
  const { user, setUser, logout } = useAuth()

  useEffect(() => {
    if (countdown > 0 && !canResend) {
      const timer = setTimeout(() => setCountdown(countdown - 1), 1000)
      return () => clearTimeout(timer)
    } else if (countdown === 0 && !canResend) {
      setCanResend(true)
    }
  }, [countdown, canResend])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)

    if (code.trim().length !== 6) {
      setError("Verification code must be 6 digits")
      return
    }

    setIsLoading(true)
    try {
      await apiClient("/auth/verify-email", {
        method: "POST",
        body: { code: code.trim() },
      })

      // Update local user state
      if (user) {
        setUser({ ...user, emailVerified: true })
      }

      // Route based on approval and onboarding state
      if (user?.status === 'approved' || user?.role === 'admin') {
        router.push(!user?.onboardingComplete ? '/onboarding' : '/chat')
      } else {
        router.push('/pending-approval')
      }
    } catch (err: any) {
      const code = err.response?.code
      if (code === "REGISTRATION_EXPIRED" || code === "USER_NOT_FOUND" || err.status === 410) {
        logout()
        setIsExpired(true)
      } else {
        setError(err.message || "Verification failed. Please try again.")
      }
    } finally {
      setIsLoading(false)
    }
  }

  const handleResendCode = async () => {
    setIsLoading(true)
    setError(null)
    try {
      await apiClient("/auth/send-verification", { method: "POST" })
      setCountdown(30)
      setCanResend(false)
    } catch (err: any) {
      const code = err.response?.code
      if (code === "REGISTRATION_EXPIRED" || code === "USER_NOT_FOUND" || err.status === 410) {
        logout()
        setIsExpired(true)
      } else {
        setError(err.message || "Failed to resend code")
      }
    } finally {
      setIsLoading(false)
    }
  }

  if (isExpired) {
    return (
      <div className="space-y-4 text-center">
        <div className="rounded-md border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
          Your registration window has expired. Please register again to create your account.
        </div>
        <Button asChild className="w-full">
          <a href="/register">Register Again</a>
        </Button>
      </div>
    )
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {error && (
        <div className="flex items-center gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="space-y-2">
        <Label htmlFor="code">Verification Code</Label>
        <Input
          id="code"
          placeholder="123456"
          value={code}
          onChange={(e) => { setCode(e.target.value); setError(null); }}
          disabled={isLoading}
          maxLength={6}
          className="text-center text-lg tracking-widest"
        />
      </div>

      <Button type="submit" className="w-full" disabled={isLoading}>
        {isLoading ? (
          <>
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            Verifying...
          </>
        ) : (
          "Verify Email"
        )}
      </Button>

      <div className="text-center text-sm">
        {canResend ? (
          <Button
            type="button"
            variant="link"
            onClick={handleResendCode}
            disabled={isLoading}
            className="text-muted-foreground hover:text-foreground"
          >
            Resend code
          </Button>
        ) : (
          <p className="text-muted-foreground">Resend code in {countdown} seconds</p>
        )}
      </div>
    </form>
  )
}
