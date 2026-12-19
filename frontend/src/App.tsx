import { useCallback, useEffect, useRef, useState, type CSSProperties, type Dispatch, type FormEvent, type SetStateAction } from 'react'
import SpaceCanvas from './SpaceCanvas'
import type { SpaceApi, Stop } from './space/types'

const API = (import.meta.env.VITE_API_URL ?? 'http://localhost:8000').replace(/\/+$/, '')

type Payment = { id: string; time: string; amount: number | string; receiver: string; category: string }
type Result = {
  score: number; level: 'safe' | 'unsure' | 'danger'; reasons: string[]; explanation?: string; alert_id?: number
  brief?: { amount: number; receiver: string; hour: number; message: string }
}

const rupees = (n: number | string) => '₹' + Number(n).toLocaleString('en-IN')
const words = { safe: 'Looks safe', unsure: 'Be careful', danger: 'High risk' }

const STOPS: { id: Exclude<Stop, 'menu'>; label: string; short: string; blurb: string }[] = [
  { id: 'home', label: 'Home', short: 'Home', blurb: 'Your recent payments' },
  { id: 'scam', label: 'The Scam', short: 'Scam', blurb: 'The message that started it' },
  { id: 'investigation', label: 'Investigation', short: 'Clues', blurb: 'Read the clues' },
  { id: 'decision', label: 'Decision', short: 'Decide', blurb: 'Block it, or say it was you' },
]

async function call<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(API + path, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`The backend answered ${res.status}`)
  return res.json()
}

function startReduced() {
  try {
    const saved = localStorage.getItem('rc-reduced')
    if (saved !== null) return saved === '1'
  } catch { /* storage can be blocked */ }
  return matchMedia('(prefers-reduced-motion: reduce)').matches
}

export default function App() {
  const [stop, setStop] = useState<Stop>('menu')
  const [flying, setFlying] = useState(false)
  const [glOk, setGlOk] = useState(true)
  const [reduced, setReduced] = useState(startReduced)
  const [payments, setPayments] = useState<Payment[]>([])
  const [current, setCurrent] = useState<Result | null>(null) // the case being looked at
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const space = useRef<SpaceApi | null>(null)
  const flightId = useRef(0)
  const panel = useRef<HTMLDivElement>(null)

  const fail = () => setNote('Cannot reach the server. Please try again in a minute.')
  const load = () => call<Payment[]>('/transactions?limit=12').then(setPayments).catch(fail)

  // a free server sleeps when unused, so the first visit keeps trying while it wakes up
  useEffect(() => {
    let stopped = false
    async function connect() {
      for (let attempt = 0; attempt < 12 && !stopped; attempt++) {
        try {
          setPayments(await call<Payment[]>('/transactions?limit=12'))
          setNote('')
          return
        } catch {
          setNote('Waking up the server. This can take about a minute…')
          await new Promise((done) => setTimeout(done, 8000))
        }
      }
      if (!stopped) fail()
    }
    connect()
    return () => { stopped = true }
  }, [])

  const go = useCallback(async (to: Stop) => {
    const id = ++flightId.current
    setStop(to)
    const api = space.current
    if (!api) return
    setFlying(true)
    await api.goTo(to)
    if (id === flightId.current) setFlying(false)
  }, [])

  // keyboard and screen-reader users land on the new page
  useEffect(() => { if (!flying) panel.current?.focus({ preventScroll: true }) }, [stop, flying])

  function toggleReduced() {
    const next = !reduced
    setReduced(next)
    try { localStorage.setItem('rc-reduced', next ? '1' : '0') } catch { /* ignore */ }
    if (next) { space.current?.skip(); setFlying(false) }
  }

  // the verdict appears at once; Gemini's clearer explanation replaces the plain sentence when it arrives
  async function refine(r: Result, set: Dispatch<SetStateAction<Result | null>>) {
    if (!r.brief || r.level === 'safe') return
    try {
      const e = await call<{ explanation: string }>('/explain', { level: r.level, reasons: r.reasons, ...r.brief })
      set((cur) => (cur === r ? { ...r, explanation: e.explanation } : cur))
    } catch { /* keep the plain sentence */ }
  }

  async function simulate() {
    setNote(''); setBusy(true)
    try {
      const r = await call<Result>('/simulate', {})
      setCurrent(r)
      refine(r, setCurrent)
      space.current?.flash()
      await go('investigation')
    } catch { fail() } finally { setBusy(false) }
  }

  async function check(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setNote(''); setBusy(true)
    const f = new FormData(e.currentTarget)
    try {
      const r = await call<Result>('/check', {
        amount: Number(f.get('amount')), receiver: f.get('receiver'), message: f.get('message'),
      })
      setCurrent(r)
      refine(r, setCurrent)
      if (r.level === 'danger') space.current?.flash()
      await go('investigation')
    } catch { fail() } finally { setBusy(false) }
  }

  async function decide(decision: 'block' | 'this_was_me') {
    try {
      await call('/feedback', { alert_id: current!.alert_id, decision })
      setNote(decision === 'block' ? 'Payment blocked.' : 'Payment allowed. We will remember this receiver.')
      setCurrent(null)
      load()
      await go('home')
    } catch { fail() }
  }

  const held = current?.alert_id !== undefined
  const shown = !flying

  return (
    <div className="root" data-reduced={reduced} data-gl={glOk ? 'on' : 'off'}>
      {glOk && <SpaceCanvas reduced={reduced} onReady={(api) => { space.current = api }} onFail={() => setGlOk(false)} />}

      <div className="ui">
        <header className="top">
          <button className="logo" onClick={() => go('menu')} aria-label="RedComet, back to the start">
            <i aria-hidden="true" /> RedComet
          </button>
          <div className="tools">
            {flying && <button className="chip" onClick={() => { space.current?.skip(); setFlying(false) }}>Skip flight</button>}
            <button className="chip" aria-pressed={reduced} onClick={toggleReduced}>
              Reduce effects: {reduced ? 'on' : 'off'}
            </button>
          </div>
        </header>

        {note && <p className="note" role="status">{note}</p>}

        <main className="main">
          {stop === 'menu' && (
            <section className={`menu ${shown ? 'in' : 'out'}`} ref={panel} tabIndex={-1} aria-label="Choose where to go">
              <div className="menu-head">
                <h1>Where do you want to go?</h1>
                <p className="lead">Pick a stop and fly there</p>
              </div>
              <div className="cards">
                {STOPS.map((s, i) => (
                  <button key={s.id} className={`glass card-btn ${s.id === 'scam' ? 'accent' : ''}`} onClick={() => go(s.id)}>
                    <span className="eyebrow">Stop {i + 1}</span>
                    <strong>{s.label}</strong>
                    <span>{s.blurb}</span>
                  </button>
                ))}
              </div>
              <p className="small">Demo with made-up data. No real bank is connected.</p>
            </section>
          )}

          {stop === 'home' && (
            <section className={`glass panel ${shown ? 'in' : 'out'}`} ref={panel} tabIndex={-1} aria-label="Home">
              <p className="eyebrow">Stop 1 · Home</p>
              <h2>Recent payments</h2>
              {payments.length === 0 && <p className="muted">No payments to show yet.</p>}
              <table>
                <tbody>
                  {payments.slice(0, 7).map((p) => (
                    <tr key={p.id}>
                      <td>{p.receiver}<small>{new Date(p.time).toLocaleString('en-IN')}</small></td>
                      <td>{rupees(p.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="actions">
                <button className="btn primary" onClick={() => go('scam')}>Find the scam →</button>
              </div>
              <p className="small">Demo with made-up data. No real bank is connected.</p>
            </section>
          )}

          {stop === 'scam' && (
            <section className={`glass panel wide ${shown ? 'in' : 'out'}`} ref={panel} tabIndex={-1} aria-label="The scam">
              <p className="eyebrow">Stop 2 · The scam</p>
              <div className="two">
                <div>
                  <h2>A message arrives at 2 AM</h2>
                  <p className="muted">Demo message</p>
                  <blockquote className="sms">
                    “Your <mark>power will be cut tonight</mark>. <mark>Pay now.</mark>”
                    <footer>Payment asked for: <b>₹48,000</b> to <b>quickpay-help@upi</b></footer>
                  </blockquote>
                  <div className="actions">
                    <button className="btn primary" onClick={simulate} disabled={busy}>
                      {busy ? 'Checking…' : 'Fly to the investigation →'}
                    </button>
                  </div>
                </div>
                <div>
                  <h2>Or check your own payment</h2>
                  <form onSubmit={check}>
                    <label>Amount (₹)<input name="amount" type="number" min="1" required /></label>
                    <label>UPI ID<input name="receiver" minLength={3} required /></label>
                    <label>Message you received (optional)<textarea name="message" rows={3} /></label>
                    <button className="btn" type="submit" disabled={busy}>Check before I pay</button>
                  </form>
                </div>
              </div>
            </section>
          )}

          {stop === 'investigation' && (
            <section className={`glass panel ${shown ? 'in' : 'out'}`} ref={panel} tabIndex={-1} aria-label="Investigation">
              <p className="eyebrow">Stop 3 · Investigation</p>
              {current ? (
                <>
                  <div className={`verdict ${current.level}`}>
                    <div className="ring" style={{ '--pct': current.score } as CSSProperties} role="img" aria-label={`Risk score ${current.score} out of 100`}>
                      <span>{current.score}<small>/100</small></span>
                    </div>
                    <div>
                      <h2>{words[current.level]}{held && ' · payment held'}</h2>
                      {current.brief && <p className="muted">{rupees(current.brief.amount)} to {current.brief.receiver}</p>}
                    </div>
                  </div>
                  {current.explanation && <p className="explain">{current.explanation}</p>}
                  <h3>The clues</h3>
                  <ul className="clues">{current.reasons.length ? current.reasons.map((r) => <li key={r}>{r}</li>) : <li>Nothing unusual found.</li>}</ul>
                  <div className="actions">
                    {held
                      ? <button className="btn primary" onClick={() => go('decision')}>Decide what to do →</button>
                      : <button className="btn" onClick={() => go('scam')}>Check another payment</button>}
                  </div>
                  {!held && <p className="small">This was only a check. Nothing was paid or saved.</p>}
                </>
              ) : (
                <>
                  <h2>No case yet</h2>
                  <p className="muted">Run the demo scam, or check one of your own payments.</p>
                  <div className="actions"><button className="btn primary" onClick={() => go('scam')}>Go to the scam →</button></div>
                </>
              )}
            </section>
          )}

          {stop === 'decision' && (
            <section className={`glass panel ${shown ? 'in' : 'out'}`} ref={panel} tabIndex={-1} aria-label="Decision">
              <p className="eyebrow">Stop 4 · Decision</p>
              {held && current ? (
                <>
                  <h2>This payment is on hold</h2>
                  {current.brief && <p className="lead">{rupees(current.brief.amount)} to <b>{current.brief.receiver}</b></p>}
                  <p className="muted">Nothing has been paid. You decide what happens next.</p>
                  <div className="actions">
                    <button className="btn primary" onClick={() => decide('block')}>Block payment</button>
                    <button className="btn" onClick={() => decide('this_was_me')}>This was me</button>
                  </div>
                </>
              ) : (
                <>
                  <h2>Nothing is waiting for you</h2>
                  <p className="muted">When a payment looks risky, it is held here until you choose to block it or confirm it.</p>
                  <div className="actions"><button className="btn primary" onClick={() => go('scam')}>Try the demo scam →</button></div>
                </>
              )}
            </section>
          )}
        </main>

        {stop !== 'menu' && (
          <nav className="glass nav" aria-label="Stops">
            {STOPS.map((s) => (
              <button key={s.id} className={s.id === stop ? 'on' : ''} aria-current={s.id === stop ? 'page' : undefined} onClick={() => go(s.id)}>
                <span className="long">{s.label}</span><span className="short">{s.short}</span>
              </button>
            ))}
          </nav>
        )}
      </div>
    </div>
  )
}
