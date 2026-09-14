import { useEffect, useId, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { sendChat } from '../api'
import type { Profile } from '../types'

/**
 * Pricing assistant. Sends the message to the Input Agent, which either
 * extracts rate changes from plain language and returns the saved profile, or
 * answers a question about the profile without touching it.
 *
 * The stub in the starter template blindly multiplied every rate by 1.15; this
 * one only changes what the user actually asked for, and says so.
 */
type ChatRole = 'user' | 'assistant'
type ChatLine = { id: string; role: ChatRole; text: string }

type Props = {
  profile: Profile
  onProfileUpdated: (profile: Profile) => void
}

export function QuotePageChatbot({ profile, onProfileUpdated }: Props) {
  const panelId = useId()
  const listRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [lines, setLines] = useState<ChatLine[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: 'Set a price or ask about your setup — in plain English.',
    },
  ])

  useEffect(() => {
    if (!open) return
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight })
  }, [lines, open])

  async function send(e: FormEvent) {
    e.preventDefault()
    const text = input.trim()
    if (!text || busy) return

    const userLine: ChatLine = { id: `u-${Date.now()}`, role: 'user', text }
    setLines((prev) => [...prev, userLine])
    setInput('')
    setBusy(true)

    try {
      // The agent is stateless, so hand it the tail of the conversation: that is
      // what lets "yes, add them" resolve against whatever it just offered.
      const res = await sendChat(
        text,
        lines.slice(-6).map(({ role, text: t }) => ({ role, text: t })),
      )
      setLines((prev) => [...prev, { id: `a-${Date.now()}`, role: 'assistant', text: res.reply }])
      if (res.understood) onProfileUpdated(res.profile)
    } catch (err) {
      setLines((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          text: err instanceof Error ? err.message : 'Something went wrong.',
        },
      ])
    } finally {
      setBusy(false)
    }
  }

  return (
    // The stylesheet reveals .quote-chat-panel only for data-open="true".
    <div className="quote-chat-root" data-open={open ? 'true' : 'false'}>
      {open ? (
        <div className="quote-chat-panel" id={panelId}>
          <div className="quote-chat-header">
            <span className="quote-chat-title">Pricing assistant</span>
            <button
              type="button"
              className="quote-chat-close"
              onClick={() => setOpen(false)}
              aria-label="Close pricing assistant"
            >
              ×
            </button>
          </div>
          <div className="quote-chat-messages" ref={listRef}>
            {lines.map((line) => (
              <div
                key={line.id}
                className={`quote-chat-bubble quote-chat-bubble--${line.role}`}
              >
                {line.text}
              </div>
            ))}
            {busy ? <div className="quote-chat-bubble quote-chat-bubble--assistant">…</div> : null}
          </div>
          <form className="quote-chat-form" onSubmit={send}>
            <input
              className="quote-chat-input"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="set a price, or ask what is configured"
              disabled={busy}
            />
            <button type="submit" className="quote-chat-send" disabled={busy || !input.trim()}>
              Send
            </button>
          </form>
          <p className="quote-chat-foot">
            {Object.keys(profile.rates).length} of 5 rates set
          </p>
        </div>
      ) : null}
      <button
        type="button"
        className="quote-chat-launcher"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={panelId}
      >
        {open ? 'Hide assistant' : 'Pricing assistant'}
      </button>
    </div>
  )
}
