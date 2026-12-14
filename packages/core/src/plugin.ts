import type { Holokit } from './holokit'

/**
 * A plugin adds behavior using only the public Holokit API (`on`, `onFrame`, `isActive`,
 * `emit`, ...). The built-in grab/rotate/scale presets are plugins too, so anything they
 * do, yours can.
 *
 * `install` may return a cleanup function, called on `disable(name)` and `stop()`.
 */
export interface Plugin {
  /** Unique name. `kit.disable(name)` / `kit.enable(name)` address it. */
  name: string
  install(kit: Holokit): void | (() => void)
}
