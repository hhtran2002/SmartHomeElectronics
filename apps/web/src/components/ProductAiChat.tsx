import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { askAiAboutProducts } from '../api'
import type { Product } from '../types'
import './ProductAiChat.css'

type Message = { role: 'user' | 'assistant'; content: string }

type Props = { product: Product; token: string }

export function ProductAiChat({ product, token }: Props) {
  const greeting = `Bạn đang xem sản phẩm "${product.name}". Bạn có cần tôi giúp gì với sản phẩm này không?`
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState<Message[]>([{ role: 'assistant', content: greeting }])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const bodyRef = useRef<HTMLDivElement>(null)

  // Reset the conversation whenever the customer moves to another product.
  useEffect(() => {
    setMessages([{ role: 'assistant', content: greeting }])
    setInput('')
    setOpen(false)
  }, [product.id]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    bodyRef.current?.scrollTo({ top: bodyRef.current.scrollHeight })
  }, [messages, loading, open])

  async function send(event: FormEvent) {
    event.preventDefault()
    const question = input.trim()
    if (!question || loading) return
    if (!token) {
      setMessages((current) => [...current, { role: 'user', content: question }, { role: 'assistant', content: 'Vui lòng đăng nhập để trò chuyện với trợ lý AI.' }])
      setInput('')
      return
    }
    const history = messages.slice(1)
    setMessages((current) => [...current, { role: 'user', content: question }])
    setInput('')
    setLoading(true)
    try {
      const result = await askAiAboutProducts(
        `Về sản phẩm "${product.name}": ${question}`,
        history,
        [product.id],
        token,
      )
      setMessages((current) => [...current, { role: 'assistant', content: result.data.answer }])
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Trợ lý AI đang bận, vui lòng thử lại.'
      setMessages((current) => [...current, { role: 'assistant', content: message }])
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="product-ai-chat">
      {open && (
        <section className="product-ai-chat__panel" aria-label="Trợ lý AI sản phẩm">
          <header className="product-ai-chat__header">
            <strong>Trợ lý AI</strong>
            <button type="button" aria-label="Đóng" onClick={() => setOpen(false)}>×</button>
          </header>
          <div className="product-ai-chat__body" ref={bodyRef}>
            {messages.map((message, index) => (
              <p key={index} className={`product-ai-chat__msg product-ai-chat__msg--${message.role}`}>{message.content}</p>
            ))}
            {loading && <p className="product-ai-chat__msg product-ai-chat__msg--assistant">Đang trả lời...</p>}
          </div>
          <form className="product-ai-chat__form" onSubmit={send}>
            <input
              value={input}
              maxLength={300}
              placeholder="Hỏi về sản phẩm này..."
              onChange={(event) => setInput(event.target.value)}
            />
            <button type="submit" disabled={loading || !input.trim()}>Gửi</button>
          </form>
        </section>
      )}
      <button type="button" className="product-ai-chat__fab" aria-label="Hỏi AI về sản phẩm" onClick={() => setOpen((value) => !value)}>
        AI
      </button>
    </div>
  )
}
