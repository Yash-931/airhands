import type { Frame, Hand, Handedness } from '../types'

interface Track {
  label: Handedness
  x: number
  y: number
  t: number
  /** Consecutive frames in which the detector disagreed with `label`. */
  disagree: number
}

export interface StabilizeOptions {
  /** A hand continues the previous frame's hand if it is this close (normalized image units). Default 0.2. */
  maxJump?: number
  /** A hand not seen for this long (ms) starts fresh. Default 300. */
  maxGapMs?: number
  /** If the detector keeps saying a different hand for this many frames, believe it. Default 12. */
  trustAfter?: number
}

const other = (h: Handedness): Handedness => (h === 'Left' ? 'Right' : 'Left')

/**
 * Hand-tracking models sometimes call one hand "Left" for a frame and "Right" the next, or call
 * two hands by the same name. Everything downstream is keyed by hand, so a flip ends gestures and
 * restarts filters. This keeps each hand's label steady by continuity: a hand that is where a labelled
 * hand just was keeps its label, two hands with the same label are told apart by which is on which
 * side, and only a sustained disagreement from the detector changes a label.
 */
export class HandednessStabilizer {
  private tracks: Track[] = []
  private o: Required<StabilizeOptions>

  constructor(options: StabilizeOptions = {}) {
    this.o = { maxJump: 0.2, maxGapMs: 300, trustAfter: 12, ...options }
  }

  process(frame: Frame): Frame {
    const t = frame.timestamp
    const hands = frame.hands
    if (hands.length === 0) {
      this.tracks = this.tracks.filter((k) => t - k.t <= this.o.maxGapMs)
      return frame
    }
    const prev = this.tracks.filter((k) => t - k.t <= this.o.maxGapMs && t >= k.t)

    // Match hands to the previous frame's tracks, nearest first.
    const wrist = hands.map((h) => h.landmarks[0]!)
    const pairs: { hand: number; track: number; d: number }[] = []
    hands.forEach((_, hi) =>
      prev.forEach((k, ki) => {
        const d = Math.hypot(wrist[hi]!.x - k.x, wrist[hi]!.y - k.y)
        if (d <= this.o.maxJump) pairs.push({ hand: hi, track: ki, d })
      }),
    )
    pairs.sort((a, b) => a.d - b.d)
    const labelOf = new Array<Handedness | null>(hands.length).fill(null)
    const matched = new Array<Track | null>(hands.length).fill(null)
    const usedTrack = new Set<number>()
    const takenLabel = new Set<Handedness>()
    for (const p of pairs) {
      if (labelOf[p.hand] || usedTrack.has(p.track)) continue
      const k = prev[p.track]!
      if (takenLabel.has(k.label)) continue
      const detected = hands[p.hand]!.handedness
      k.disagree = detected === k.label ? 0 : k.disagree + 1
      // Sustained disagreement: the detector is probably right and we were wrong.
      const label = k.disagree >= this.o.trustAfter && !takenLabel.has(detected) ? detected : k.label
      if (label === detected) k.disagree = 0
      labelOf[p.hand] = label
      matched[p.hand] = k
      usedTrack.add(p.track)
      takenLabel.add(label)
    }

    // New hands: the detector's label, unless it is taken; two hands that claim the same label split by side.
    const fresh = hands.map((_, i) => i).filter((i) => !labelOf[i])
    const wanted = new Map<Handedness, number[]>()
    for (const i of fresh) wanted.set(hands[i]!.handedness, [...(wanted.get(hands[i]!.handedness) ?? []), i])
    for (const [label, idx] of wanted) {
      if (idx.length === 1 && !takenLabel.has(label)) {
        labelOf[idx[0]!] = label
        takenLabel.add(label)
      } else if (idx.length === 1) {
        if (!takenLabel.has(other(label))) (labelOf[idx[0]!] = other(label)), takenLabel.add(other(label))
      }
    }
    const pending = fresh.filter((i) => !labelOf[i])
    if (pending.length > 0) {
      // Left to right on the (mirrored) image: the user's left hand is on the left.
      const free = (['Left', 'Right'] as Handedness[]).filter((l) => !takenLabel.has(l))
      pending.sort((a, b) => wrist[a]!.x - wrist[b]!.x)
      const labels = pending.length === 2 && free.length === 2 ? free : free.length === 1 ? free : []
      pending.slice(0, labels.length).forEach((hi, n) => (labelOf[hi] = labels[n]!))
    }

    // Anything still unlabelled (a third hand): drop it, the pipeline tracks two.
    const out: Hand[] = []
    const tracks: Track[] = []
    hands.forEach((h, i) => {
      const label = labelOf[i]
      if (!label) return
      out.push(label === h.handedness ? h : { ...h, handedness: label })
      tracks.push({ label, x: wrist[i]!.x, y: wrist[i]!.y, t, disagree: matched[i]?.disagree ?? 0 })
    })
    this.tracks = tracks
    return out.length === hands.length && out.every((h, i) => h === hands[i]) ? frame : { ...frame, hands: out }
  }

  reset(): void {
    this.tracks = []
  }
}
