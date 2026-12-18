import { useEffect, useState, type Dispatch, type FormEvent, type SetStateAction } from 'react'

const API = (import.meta.env.VITE_API_URL ?? 'http://localhost:8000').replace(/\/+$/, '')

type Payment = { id: string; time: string; amount: number | string; receiver: string; category: string }
type Result = { score: number; level: 'safe' | 'unsure' | 'danger'; reasons: string[]; explanation?: string; alert_id?: number
  brief?: { amount: number; receiver: string; hour: number; message: string } }

const rupees = (n: number | string) => '₹' + Number(n).toLocaleString('en-IN')
const words = { safe: 'Looks safe', unsure: 'Be careful', danger: 'High risk' }

async function call<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(API + path, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`The backend answered ${res.status}`)
  return res.json()
}

export default function App() {
  const [payments, setPayments] = useState<Payment[]>([])
  const [alert, setAlert] = useState<Result | null>(null)
  const [verdict, setVerdict] = useState<Result | null>(null)
  const [note, setNote] = useState('')

  const fail = () => setNote('Cannot reach the server. Please try again in a minute.')
  const load = () => call<Payment[]>('/transactions?limit=12').then(setPayments).catch(fail)

  // a free server sleeps when unused, so the first visit keeps trying while it wakes up
  useEffect(() => {
    let stop = false
    async function connect() {
      for (let attempt = 0; attempt < 12 && !stop; attempt++) {
        try {
          setPayments(await call<Payment[]>('/transactions?limit=12'))
          setNote('')
          return
        } catch {
          setNote('Waking up the server. This can take about a minute…')
          await new Promise((done) => setTimeout(done, 8000))
        }
      }
      if (!stop) fail()
    }
    connect()
    return () => { stop = true }
  }, [])

  // the verdict appears at once; Gemini's clearer explanation replaces the plain sentence when it arrives
  async function refine(r: Result, set: Dispatch<SetStateAction<Result | null>>) {
    if (!r.brief || r.level === 'safe') return
    try {
      const e = await call<{ explanation: string }>('/explain', { level: r.level, reasons: r.reasons, ...r.brief })
      set((cur) => (cur === r ? { ...r, explanation: e.explanation } : cur))
    } catch { /* keep the plain sentence */ }
  }

  async function simulate() {
    setNote('')
    try {
      const r = await call<Result>('/simulate', {})
      setAlert(r)
      refine(r, setAlert)
    } catch { fail() }
  }

  async function decide(decision: 'block' | 'this_was_me') {
    try {
      await call('/feedback', { alert_id: alert!.alert_id, decision })
      setNote(decision === 'block' ? 'Payment blocked.' : 'Payment allowed. We will remember this receiver.')
      setAlert(null)
      load()
    } catch { fail() }
  }

  async function check(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setNote('')
    const f = new FormData(e.currentTarget)
    try {
      const r = await call<Result>('/check', {
        amount: Number(f.get('amount')), receiver: f.get('receiver'), message: f.get('message'),
      })
      setVerdict(r)
      refine(r, setVerdict)
    } catch { fail() }
  }

  return (
    <main>
      <header>
        <h1>RedComet</h1>
        <button onClick={simulate}>Simulate a scam</button>
      </header>
      {note && <p className="note" role="status">{note}</p>}

      {alert && (
        <section className={`card ${alert.level}`} role="alert">
          <h2>{words[alert.level]} · {alert.score}/100 · payment held</h2>
          {alert.explanation && <p>{alert.explanation}</p>}
          <ul>{alert.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
          <button className="block" onClick={() => decide('block')}>Block payment</button>
          <button onClick={() => decide('this_was_me')}>This was me</button>
        </section>
      )}

      <div className="columns">
        <section className="card">
          <h2>Check before you pay</h2>
          <form onSubmit={check} onChange={() => setVerdict(null)}>
            <label>Amount (₹)<input name="amount" type="number" min="1" required /></label>
            <label>UPI ID<input name="receiver" minLength={3} required /></label>
            <label>Message you received (optional)<textarea name="message" rows={3} /></label>
            <button type="submit">Check</button>
          </form>
          {verdict && (
            <div className={`verdict ${verdict.level}`} role="status">
              <strong>{words[verdict.level]} · {verdict.score}/100</strong>
              {verdict.explanation && <p>{verdict.explanation}</p>}
              <ul>{verdict.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
            </div>
          )}
        </section>

        <section className="card">
          <h2>Recent payments</h2>
          <table>
            <tbody>
              {payments.map((p) => (
                <tr key={p.id}>
                  <td>{p.receiver}<small>{new Date(p.time).toLocaleString('en-IN')}</small></td>
                  <td>{rupees(p.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
      <p className="small">Demo with made-up data. No real bank is connected.</p>
    </main>
  )
}
