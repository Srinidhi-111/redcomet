export type Stop = 'menu' | 'home' | 'patterns' | 'scam' | 'investigation' | 'decision'

export type SpaceApi = {
  /** Fly to a stop. Resolves when the flight ends (or is cut short). */
  goTo(stop: Stop, instant?: boolean): Promise<void>
  /** Finish the current flight right away. */
  skip(): void
  /** Shooting stars for a normal payment; red meteors and a small shake for a risky one. */
  react(kind: 'safe' | 'risky'): Promise<void>
  setReduced(on: boolean): void
}

export type SpaceOptions = {
  reduced: boolean
  /** Buttons that float over the objects in the open-sky view. The scene moves them. */
  labels: Partial<Record<Stop, HTMLElement | null>>
  onPick: (stop: Stop) => void
}
