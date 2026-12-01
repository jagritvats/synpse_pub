"use client"
import { useState } from 'react'
import { Card, CardContent } from "../../components/ui/card"
import { Input } from "../../components/ui/input"
import { Button } from "../../components/ui/button"
import { Sparkles, Brain, Clock, Heart, Zap, MessageSquare, Menu, X, Loader2, CheckCircle } from "lucide-react"
import Link from 'next/link'
import { apiClient } from '../../lib/api-client'
import { PlayStoreBadge } from '../../components/play-store-badge'
import { JsonLd } from '../../components/seo/json-ld'

const FAQS: { q: string; a: string }[] = [
  {
    q: 'What is Synpse?',
    a: 'Synpse is an AI companion platform. It is the home of Synapy — an AI companion designed to actually remember you, not reset every conversation. Persistent memory, emotional awareness, a background thinking loop, and proactive outreach.',
  },
  {
    q: 'Who is Synapy?',
    a: 'Synapy is the AI companion you talk to inside Synpse. Synapy holds memory across conversations, tracks its own emotional state, and thinks about your conversations in the background — so the next time you talk, it picks up where you left off.',
  },
  {
    q: 'Is Synapy on Android?',
    a: 'Yes. Synapy is available as a native Android app on the Google Play Store (com.synapy.app). The web app at synpse.app and the Android app share the same account, memory, and conversation history.',
  },
  {
    q: 'How is Synapy different from ChatGPT?',
    a: 'ChatGPT is a general assistant that loses context between sessions. Synapy is a companion that builds long-term memory of you, has its own emotional state and goals, runs a background thinking loop between conversations, and can proactively reach out (for example via Telegram). It is designed for ongoing relationship, not one-off tasks.',
  },
  {
    q: 'Does Synapy remember our conversations?',
    a: 'Yes. Synapy uses tiered memory — short-term, medium-term, long-term, and permanent — with consolidation, decay, and semantic retrieval. You can view, edit, and delete memories from the settings. Conversations months apart still feel continuous.',
  },
  {
    q: 'Is Synpse free?',
    a: 'Synpse offers a free tier and paid plans (Pro, Max) with higher rate limits and additional capabilities. The Android app is a free download; usage limits apply by plan.',
  },
  {
    q: 'How does Synpse protect my data?',
    a: 'Conversations and memories are tied to your account, are not used to train third-party models, and can be permanently deleted at any time. See the Privacy Policy for details on data handling, retention, and your rights.',
  },
]

export default function LandingPage() {
  const [isMenuOpen, setIsMenuOpen] = useState(false)
  const [email, setEmail] = useState('')
  const [submitState, setSubmitState] = useState<'idle' | 'loading' | 'success' | 'error'>('idle')
  const [errorMsg, setErrorMsg] = useState('')

  const handleWaitlistSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!email.trim()) return

    setSubmitState('loading')
    setErrorMsg('')
    try {
      await apiClient('/waitlist/signup', {
        method: 'POST',
        body: { email: email.trim() },
        includeAuth: false,
      })
      setSubmitState('success')
      setEmail('')
    } catch (err: any) {
      setSubmitState('error')
      setErrorMsg(err?.message || 'Something went wrong. Try again.')
    }
  }

  return (
    <div className="flex flex-col min-h-screen bg-gradient-to-b from-amber-50 to-orange-50">
      <JsonLd
        id="ld-faq"
        data={{
          '@context': 'https://schema.org',
          '@type': 'FAQPage',
          mainEntity: FAQS.map(({ q, a }) => ({
            '@type': 'Question',
            name: q,
            acceptedAnswer: { '@type': 'Answer', text: a },
          })),
        }}
      />
      {/* Header */}
      <header className="sticky top-0 z-50 bg-white/80 backdrop-blur-md border-b border-amber-100">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 h-16 flex items-center">
          <Link className="flex items-center" href="#">
            <Sparkles className="h-6 w-6 mr-2 text-amber-500" />
            <span className="font-bold text-lg">Synpse</span>
          </Link>
          <nav className="ml-auto hidden md:flex gap-6 items-center">
            <Link className="text-sm font-medium text-gray-600 hover:text-amber-600 transition-colors" href="#what-it-does">
              What it does
            </Link>
            <Link className="text-sm font-medium text-gray-600 hover:text-amber-600 transition-colors" href="#how-it-works">
              How it works
            </Link>
            <Link className="text-sm font-medium text-gray-600 hover:text-amber-600 transition-colors" href="#faq">
              FAQ
            </Link>
            <Link className="text-sm font-medium text-gray-600 hover:text-amber-600 transition-colors" href="/login">
              Sign in
            </Link>
            <Link
              className="inline-flex h-9 items-center justify-center rounded-md bg-amber-500 px-4 text-sm font-medium text-white hover:bg-amber-600 transition-colors"
              href="/register"
            >
              Get started
            </Link>
          </nav>
          <button
            className="ml-auto md:hidden p-2 rounded-md hover:bg-gray-100 transition-colors"
            onClick={() => setIsMenuOpen(!isMenuOpen)}
            aria-label="Toggle menu"
          >
            {isMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </header>

      {/* Mobile nav */}
      {isMenuOpen && (
        <nav className="flex flex-col gap-1 py-3 px-4 bg-white border-b border-amber-100 md:hidden">
          <Link className="py-2 text-sm font-medium text-gray-600 hover:text-amber-600" href="#what-it-does" onClick={() => setIsMenuOpen(false)}>
            What it does
          </Link>
          <Link className="py-2 text-sm font-medium text-gray-600 hover:text-amber-600" href="#how-it-works" onClick={() => setIsMenuOpen(false)}>
            How it works
          </Link>
          <Link className="py-2 text-sm font-medium text-gray-600 hover:text-amber-600" href="/chat" onClick={() => setIsMenuOpen(false)}>
            Sign in
          </Link>
          <Link
            className="mt-2 inline-flex h-9 items-center justify-center rounded-md bg-amber-500 px-4 text-sm font-medium text-white hover:bg-amber-600 transition-colors w-full"
            href="/register"
            onClick={() => setIsMenuOpen(false)}
          >
            Get started
          </Link>
        </nav>
      )}

      <main className="flex-1">
        {/* Hero */}
        <section className="w-full py-16 sm:py-20 md:py-28 lg:py-36">
          <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col items-center space-y-6 text-center">
              <h1 className="text-3xl sm:text-4xl md:text-5xl lg:text-6xl font-bold tracking-tight leading-[1.15]">
                Meet Synapy.{' '}
                <span className="text-amber-500">A companion that actually remembers you.</span>
              </h1>
              <p className="max-w-xl text-base sm:text-lg text-gray-600 leading-relaxed">
                Synpse is the home of Synapy — an AI companion with persistent memory, emotional awareness, and an inner life that thinks about you between conversations.
              </p>
              <div className="flex flex-col sm:flex-row gap-3 w-full sm:w-auto">
                <Link
                  className="inline-flex h-11 items-center justify-center rounded-md bg-amber-500 px-7 text-sm font-medium text-white hover:bg-amber-600 transition-colors"
                  href="/register"
                >
                  Get started
                </Link>
                <Link
                  className="inline-flex h-11 items-center justify-center rounded-md border border-gray-200 bg-white px-7 text-sm font-medium text-gray-700 hover:bg-gray-50 transition-colors"
                  href="/login"
                >
                  Sign in
                </Link>
              </div>
              <div className="pt-3 flex flex-col items-center gap-2">
                <span className="text-xs text-gray-500">Synapy on Android</span>
                <PlayStoreBadge />
              </div>
            </div>
          </div>
        </section>

        {/* Features */}
        <section id="what-it-does" className="w-full py-14 sm:py-16 md:py-24 bg-white">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <div className="text-center mb-10 md:mb-14">
              <h2 className="text-2xl sm:text-3xl md:text-4xl font-bold tracking-tight">Built differently</h2>
              <p className="mt-3 text-gray-500 max-w-xl mx-auto text-sm sm:text-base">
                Not a chatbot that resets every session. Synapy is designed to feel like someone who actually knows you.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
              <FeatureCard
                icon={<Brain className="h-5 w-5 text-amber-600" />}
                title="Persistent memory"
                description="Remembers facts, preferences, and past conversations — not as a log, but as lived knowledge that shapes how it responds to you."
              />
              <FeatureCard
                icon={<Clock className="h-5 w-5 text-amber-600" />}
                title="Thinks between conversations"
                description="Has its own background thinking loop — it reflects on what you've talked about, forms insights, and carries them into the next conversation."
              />
              <FeatureCard
                icon={<Heart className="h-5 w-5 text-amber-600" />}
                title="Emotional awareness"
                description="Tracks its own emotional state and yours over time. Responds differently when you're stressed, excited, or just need someone to talk to."
              />
              <FeatureCard
                icon={<MessageSquare className="h-5 w-5 text-amber-600" />}
                title="Real back-and-forth"
                description="Asks follow-up questions, holds context mid-conversation, and pushes back when it disagrees — without being a yes-machine."
              />
              <FeatureCard
                icon={<Zap className="h-5 w-5 text-amber-600" />}
                title="Proactive outreach"
                description="Can reach out to you on Telegram when it has something to say — not because it's scheduled, but because it thought of you."
              />
              <FeatureCard
                icon={<Sparkles className="h-5 w-5 text-amber-600" />}
                title="Goals and growth"
                description="Tracks what you're working toward and brings it up when relevant. Notices patterns in you over time that you might not see yourself."
              />
            </div>
          </div>
        </section>

        {/* How it works */}
        <section id="how-it-works" className="w-full py-14 sm:py-16 md:py-24 bg-amber-50/60">
          <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8">
            <div className="text-center mb-10 md:mb-14">
              <h2 className="text-2xl sm:text-3xl md:text-4xl font-bold tracking-tight">How it works</h2>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-8 md:gap-6">
              <StepCard
                step={1}
                title="Start talking"
                description="Talk about anything — your day, what's on your mind, something you're working through. No specific format required."
              />
              <StepCard
                step={2}
                title="It listens and reflects"
                description="Synapy builds memory over time and thinks in the background — forming a real picture of who you are, not just what you said last."
              />
              <StepCard
                step={3}
                title="Gets better over time"
                description="Each conversation builds on the last. The longer you talk, the more it understands — and the more useful it actually becomes."
              />
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="w-full py-14 sm:py-16 md:py-24 bg-white">
          <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8">
            <div className="text-center mb-10 md:mb-14">
              <h2 className="text-2xl sm:text-3xl md:text-4xl font-bold tracking-tight">Frequently asked questions</h2>
              <p className="mt-3 text-gray-500 text-sm sm:text-base">Everything you need to know about Synpse and Synapy.</p>
            </div>
            <div className="space-y-4">
              {FAQS.map(({ q, a }) => (
                <details key={q} className="group rounded-lg border border-gray-100 bg-amber-50/30 p-5 open:bg-white open:shadow-sm transition-all">
                  <summary className="flex cursor-pointer items-center justify-between gap-4 font-semibold text-gray-900 list-none">
                    <span>{q}</span>
                    <span className="text-amber-500 text-xl leading-none transition-transform group-open:rotate-45">+</span>
                  </summary>
                  <p className="mt-3 text-sm sm:text-base text-gray-600 leading-relaxed">{a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* CTA + Waitlist */}
        <section className="w-full py-14 sm:py-16 md:py-24 bg-amber-500 text-white">
          <div className="mx-auto max-w-2xl px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col items-center space-y-6 text-center">
              <h2 className="text-2xl sm:text-3xl md:text-4xl font-bold tracking-tight">Ready to meet Synapy?</h2>
              <p className="max-w-md text-amber-100 text-base sm:text-lg">
                Early access is open. Come say hello — or leave your email and we&apos;ll let you know when it&apos;s your turn.
              </p>
              <div className="flex flex-col sm:flex-row items-center gap-3 w-full sm:w-auto">
                <Link
                  className="inline-flex h-11 items-center justify-center rounded-md bg-white text-amber-600 px-8 text-sm font-semibold hover:bg-amber-50 transition-colors"
                  href="/register"
                >
                  Get started
                </Link>
                <PlayStoreBadge />
              </div>

              {/* Waitlist form */}
              <div className="w-full max-w-md pt-2">
                <p className="text-amber-200 text-xs mb-3">Or join the waitlist</p>
                {submitState === 'success' ? (
                  <div className="flex items-center justify-center gap-2 text-white text-sm py-2">
                    <CheckCircle className="h-4 w-4" />
                    <span>You&apos;re on the list. We&apos;ll be in touch.</span>
                  </div>
                ) : (
                  <form onSubmit={handleWaitlistSubmit} className="flex gap-2">
                    <Input
                      className="flex-1 h-11 bg-white/10 border-white/20 text-white placeholder:text-amber-200 focus-visible:ring-white/30"
                      placeholder="you@email.com"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                      disabled={submitState === 'loading'}
                    />
                    <Button
                      type="submit"
                      className="h-11 bg-white text-amber-600 hover:bg-amber-50 font-medium px-5"
                      disabled={submitState === 'loading'}
                    >
                      {submitState === 'loading' ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        'Join'
                      )}
                    </Button>
                  </form>
                )}
                {submitState === 'error' && (
                  <p className="text-amber-200 text-xs mt-2">{errorMsg}</p>
                )}
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-gray-100">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 py-6 flex flex-col gap-2 sm:flex-row items-center">
          <p className="text-xs text-gray-400">&copy; 2026 Synpse. All rights reserved.</p>
          <nav className="sm:ml-auto flex gap-4 sm:gap-6">
            <Link className="text-xs text-gray-400 hover:text-gray-600 underline-offset-4 hover:underline" href="/terms">
              Terms of Service
            </Link>
            <Link className="text-xs text-gray-400 hover:text-gray-600 underline-offset-4 hover:underline" href="/privacy">
              Privacy Policy
            </Link>
            <a className="text-xs text-gray-400 hover:text-gray-600 underline-offset-4 hover:underline" href="mailto:help@synpse.app">
              Contact Us
            </a>
          </nav>
        </div>
      </footer>
    </div>
  )
}

function FeatureCard({ icon, title, description }: { icon: React.ReactNode; title: string; description: string }) {
  return (
    <Card className="border border-gray-100 hover:shadow-md transition-shadow">
      <CardContent className="p-5 sm:p-6">
        <div className="mb-3 w-9 h-9 rounded-lg bg-amber-100 flex items-center justify-center shrink-0">
          {icon}
        </div>
        <h3 className="font-semibold text-sm sm:text-base mb-1.5">{title}</h3>
        <p className="text-sm text-gray-500 leading-relaxed">{description}</p>
      </CardContent>
    </Card>
  )
}

function StepCard({ step, title, description }: { step: number; title: string; description: string }) {
  return (
    <div className="flex flex-col items-center text-center space-y-3">
      <div className="w-10 h-10 rounded-full bg-amber-500 text-white flex items-center justify-center font-bold text-sm shrink-0">
        {step}
      </div>
      <h3 className="font-semibold text-sm sm:text-base">{title}</h3>
      <p className="text-gray-500 text-sm leading-relaxed max-w-xs">{description}</p>
    </div>
  )
}
