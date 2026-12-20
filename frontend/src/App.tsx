import { useCallback, useEffect, useRef, useState, type CSSProperties, type Dispatch, type FormEvent, type SetStateAction } from 'react'
import SpaceCanvas from './SpaceCanvas'
import type { SpaceApi, SpaceOptions, Stop } from './space/types'

const API = (import.meta.env.VITE_API_URL ?? 'http://localhost:8000').replace(/\/+$/, '')

type Payment = { id: string; time: string; amount: number | string; receiver: string; category: string }
type Insights = {
  spent: number; spent_prev: number; change: number | null
  categories: { name: string; total: number; share: number }[]
  months: { label: string; total: number; partial: boolean }[]
  top_receivers: { receiver: string; total: number; count: number }[]
  regular: { receiver: string; amount: number; day: number; count: number }[]
  habits: { usual_big: number; typical: number; night_share: number }
  notes: string[]
  risky: { count: number; total: number }
  review: { checked: number; count: number; items: { time: string; amount: number; receiver: string; score: number; level: string; reasons: string[] }[] }
}
type Result = {
  status?: string; score: number; level: 'safe' | 'unsure' | 'danger'; reasons: string[]; explanation?: string; alert_id?: number
  brief?: { amount: number; receiver: string; hour: number; message: string }
}

const rupees = (n: number | string) => '₹' + Number(n).toLocaleString('en-IN')
const words = { safe: 'Looks safe', unsure: 'Be careful', danger: 'High risk' }

const STOPS: { id: Exclude<Stop, 'menu'>; label: string; short: string; blurb: string }[] = [
  { id: 'home', label: 'Home', short: 'Home', blurb: 'Manage your expenses' },
  { id: 'patterns', label: 'Patterns', short: 'Trends', blurb: 'Understand your spending' },
  { id: 'scam', label: 'The Scam', short: 'Scam', blurb: 'Detect a suspicious payment' },
  { id: 'investigation', label: 'Investigation', short: 'Clues', blurb: 'Read the clues' },
  { id: 'decision', label: 'Decision', short: 'Decide', blurb: 'Prevent it: block or allow' },
]
const CATEGORIES = ['Food', 'Travel', 'Shopping', 'Bills', 'Health', 'Rent', 'Other']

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
  const [insights, setInsights] = useState<Insights | null>(null)
  const [budget, setBudget] = useState(() => { try { return Number(localStorage.getItem('rc-budget')) || 0 } catch { return 0 } })
  const [current, setCurrent] = useState<Result | null>(null) // the case being looked at
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const space = useRef<SpaceApi | null>(null)
  const labels = useRef<SpaceOptions['labels']>({})
  const [shake, setShake] = useState(false)
  const [tint, setTint] = useState(false)
  const flightId = useRef(0)
  const panel = useRef<HTMLDivElement>(null)

  const fail = () => setNote('Cannot reach the server. Please try again in a minute.')
  const loadInsights = () => call<Insights>('/insights').then(setInsights).catch(() => { /* the other screens still work */ })
  const load = () => {
    loadInsights()
    return call<Payment[]>('/transactions?limit=12').then(setPayments).catch(fail)
  }

  // a free server sleeps when unused, so the first visit keeps trying while it wakes up
  useEffect(() => {
    let stopped = false
    async function connect() {
      for (let attempt = 0; attempt < 12 && !stopped; attempt++) {
        try {
          setPayments(await call<Payment[]>('/transactions?limit=12'))
          setNote('')
          loadInsights()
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

  /** Shooting stars for a normal payment. Red meteors and a small shake for a risky one. */
  async function react(kind: 'safe' | 'risky') {
    if (reduced) {
      if (kind === 'risky') { setTint(true); await new Promise((d) => setTimeout(d, 900)); setTint(false) } // a calm red glow instead of motion
      return
    }
    if (kind === 'risky') { setTimeout(() => setShake(true), 350); setTimeout(() => setShake(false), 1300) }
    await (space.current?.react(kind) ?? Promise.resolve())
  }

  async function simulate() {
    setNote(''); setBusy(true)
    try {
      const r = await call<Result>('/simulate', {})
      setCurrent(r)
      refine(r, setCurrent)
      await react('risky')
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
      if (r.level === 'safe') react('safe'); else await react('risky')
      await go('investigation')
    } catch { fail() } finally { setBusy(false) }
  }

  async function addPayment(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    setNote(''); setBusy(true)
    const f = new FormData(form)
    try {
      const r = await call<Result>('/transactions', {
        amount: Number(f.get('amount')), receiver: f.get('receiver'), category: f.get('category'),
      })
      if (r.status === 'recorded') {
        form.reset()
        setNote('Payment recorded. It looked normal.')
        react('safe')
        await load()
      } else {
        setCurrent(r)
        refine(r, setCurrent)
        await react('risky')
        await go('investigation')
      }
    } catch { fail() } finally { setBusy(false) }
  }

  function saveBudget(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const v = Number(new FormData(e.currentTarget).get('budget')) || 0
    setBudget(v)
    try { localStorage.setItem('rc-budget', String(v)) } catch { /* ignore */ }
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
      {glOk && <SpaceCanvas reduced={reduced} labels={labels} onPick={(s) => go(s)} onReady={(api) => { space.current = api }} onFail={() => setGlOk(false)} />}
      {tint && <div className="tint" aria-hidden="true" />}

      <div className={`ui ${shake ? 'shake' : ''}`}>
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

        {stop === 'menu' && STOPS.map((s) => (
          <button key={s.id} ref={(el) => { labels.current[s.id] = el }} className={`pin ${s.id === 'scam' ? 'accent' : ''}`} onClick={() => go(s.id)}>
            <strong>{s.label}</strong><span>{s.blurb}</span>
          </button>
        ))}

        <main className="main">
          {stop === 'menu' && (
            <section className={`menu ${shown ? 'in' : 'out'}`} ref={panel} tabIndex={-1} aria-label="Choose where to go">
              <div className="menu-head">
                <h1>Where do you want to go?</h1>
                <p className="lead">Click a planet, the galaxy or the nebula to fly there</p>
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
            <section className={`glass panel wide ${shown ? 'in' : 'out'}`} ref={panel} tabIndex={-1} aria-label="Home">
              <p className="eyebrow">Stop 1 · Home · Manage your expenses</p>
              {insights && !('empty' in insights) && (
                <div className="stats">
                  <div className="stat">
                    <small>Spent in the last 30 days</small>
                    <b>{rupees(insights.spent)}</b>
                    {insights.change !== null && <span>{insights.change > 0 ? '▲' : '▼'} {Math.abs(insights.change)}% vs the 30 days before</span>}
                  </div>
                  <div className="stat">
                    <small>Monthly budget</small>
                    {budget > 0 ? (
                      <>
                        <b className={insights.spent > budget ? 'over' : ''}>{Math.round((insights.spent / budget) * 100)}% used</b>
                        <div className="meter" role="img" aria-label={`${Math.round((insights.spent / budget) * 100)} percent of the budget used`}>
                          <i className={insights.spent > budget ? 'over' : ''} style={{ width: `${Math.min(100, (insights.spent / budget) * 100)}%` }} />
                        </div>
                        <span>{rupees(insights.spent)} of {rupees(budget)}</span>
                      </>
                    ) : <span>Set a budget to see how much is left.</span>}
                    <form className="inline" onSubmit={saveBudget}>
                      <input name="budget" type="number" min="0" placeholder="₹ per month" defaultValue={budget || ''} aria-label="Monthly budget in rupees" />
                      <button className="btn" type="submit">Save</button>
                    </form>
                  </div>
                  <div className="stat">
                    <small>Held back as very risky</small>
                    <b className={insights.risky.count ? 'over' : ''}>{insights.risky.count} {insights.risky.count === 1 ? 'payment' : 'payments'}</b>
                    <span>{rupees(insights.risky.total)} in the last 30 days, not counted as spending</span>
                  </div>
                </div>
              )}
              <div className="two">
                <div>
                  <h2>Recent payments</h2>
                  {payments.length === 0 && <p className="muted">No payments to show yet.</p>}
                  <table>
                    <tbody>
                      {payments.slice(0, 6).map((p) => (
                        <tr key={p.id}>
                          <td>{p.receiver}<small>{p.category} · {new Date(p.time).toLocaleString('en-IN')}</small></td>
                          <td>{rupees(p.amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div>
                  <h2>Add a payment</h2>
                  <p className="muted">Every payment is checked first. Risky ones are held.</p>
                  <form onSubmit={addPayment}>
                    <label>Amount (₹)<input name="amount" type="number" min="1" required /></label>
                    <label>UPI ID<input name="receiver" minLength={3} required /></label>
                    <label>Category
                      <select name="category" defaultValue="Food">{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>
                    </label>
                    <button className="btn primary" type="submit" disabled={busy}>{busy ? 'Checking…' : 'Check and save'}</button>
                  </form>
                </div>
              </div>
              <p className="small">Demo with made-up data. No real bank is connected.</p>
            </section>
          )}

          {stop === 'patterns' && (
            <section className={`glass panel wide ${shown ? 'in' : 'out'}`} ref={panel} tabIndex={-1} aria-label="Patterns">
              <p className="eyebrow">Stop 2 · Patterns · Understand your spending</p>
              {insights && !('empty' in insights) ? (
                <>
                  <h2>What we noticed</h2>
                  <ul className="notes">{insights.notes.map((n) => <li key={n}>{n}</li>)}</ul>
                  <div className="two">
                    <div>
                      <h3>Where the money goes (last 30 days)</h3>
                      {insights.categories.map((c) => (
                        <div className="row" key={c.name}>
                          <span>{c.name}</span>
                          <div className="meter"><i style={{ width: `${c.share}%` }} /></div>
                          <b>{rupees(c.total)}</b>
                        </div>
                      ))}
                    </div>
                    <div>
                      <h3>Month by month</h3>
                      <div className="months" role="img" aria-label="Spending for each of the last months">
                        {insights.months.map((m) => {
                          const top = Math.max(...insights.months.map((x) => x.total), 1)
                          return (
                            <div key={m.label} className={m.partial ? 'partial' : ''}>
                              <i style={{ height: `${Math.max(4, (m.total / top) * 100)}%` }} />
                              <small>{m.label}{m.partial ? '*' : ''}</small>
                            </div>
                          )
                        })}
                      </div>
                      <small className="muted">*month not finished. Very risky payments are not included.</small>
                    </div>
                  </div>
                  <div className="two">
                    <div>
                      <h3>Regular payments</h3>
                      {insights.regular.length === 0 && <p className="muted">None found yet.</p>}
                      {insights.regular.map((r) => (
                        <p className="line" key={r.receiver}><b>{r.receiver}</b><span>{rupees(r.amount)} · about day {r.day} · {r.count} times</span></p>
                      ))}
                      <h3>Who you pay most</h3>
                      {insights.top_receivers.slice(0, 3).map((r) => (
                        <p className="line" key={r.receiver}><b>{r.receiver}</b><span>{rupees(r.total)} · {r.count}×</span></p>
                      ))}
                    </div>
                    <div>
                      <h3>Looked unusual in your history</h3>
                      <p className="muted">{insights.review.count} of {insights.review.checked} past payments. Newest first:</p>
                      {insights.review.items.slice(0, 4).map((i) => (
                        <p className="line" key={i.time + i.receiver}>
                          <b>{i.receiver}</b>
                          <span><em className={`pill ${i.level}`}>{i.score}</em> {rupees(i.amount)} · {new Date(i.time).toLocaleDateString('en-IN')}</span>
                        </p>
                      ))}
                    </div>
                  </div>
                  <div className="actions"><button className="btn primary" onClick={() => go('scam')}>See a scam attempt →</button></div>
                </>
              ) : (
                <>
                  <h2>Patterns will show here</h2>
                  <p className="muted">{note || 'Loading your payment history…'}</p>
                </>
              )}
              <p className="small">Demo with made-up data. No real bank is connected.</p>
            </section>
          )}

          {stop === 'scam' && (
            <section className={`glass panel wide ${shown ? 'in' : 'out'}`} ref={panel} tabIndex={-1} aria-label="The scam">
              <p className="eyebrow">Stop 3 · The scam</p>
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
              <p className="eyebrow">Stop 4 · Investigation</p>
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
              <p className="eyebrow">Stop 5 · Decision</p>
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
