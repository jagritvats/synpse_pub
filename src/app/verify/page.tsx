'use client';

import { useAuth } from "@/context/auth-context"
import { VerifyForm } from "@/components/auth/verify-form"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { useRouter } from "next/navigation"
import { useEffect } from "react"

export default function VerifyPage() {
  const { user, isAuthenticated, isEmailVerified, isApproved, isLoading } = useAuth()
  const router = useRouter()

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      router.replace('/login')
      return
    }
    if (!isLoading && isAuthenticated && isEmailVerified) {
      if (isApproved) {
        router.replace(!user?.onboardingComplete ? '/onboarding' : '/chat')
      } else {
        router.replace('/pending-approval')
      }
    }
  }, [isLoading, isAuthenticated, isEmailVerified, isApproved, user, router])

  if (isLoading || !isAuthenticated || isEmailVerified) {
    return null
  }

  return (
    <div className="flex items-center justify-center min-h-screen bg-gray-100">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <CardTitle className="text-2xl font-bold">Verify your email</CardTitle>
          <CardDescription>
            We&apos;ve sent a verification code to <strong>{user?.email}</strong>. Enter it below or click the link in the email.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <VerifyForm />
        </CardContent>
      </Card>
    </div>
  )
}
