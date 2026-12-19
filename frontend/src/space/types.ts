export type Stop = 'menu' | 'home' | 'scam' | 'investigation' | 'decision'

export type SpaceApi = {
  /** Fly to a stop. Resolves when the flight ends (or is cut short). */
  goTo(stop: Stop, instant?: boolean): Promise<void>
  /** Finish the current flight right away. */
  skip(): void
  /** A red comet sweeps in. Used when a scam is found. */
  flash(): void
  setReduced(on: boolean): void
}
