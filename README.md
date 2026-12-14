# holokit

Hand-gesture control for 3D scenes in a few lines of code. See [`packages/core/README.md`](packages/core/README.md) for the SDK docs and [`PLAN.md`](PLAN.md) for the design and status.

```sh
pnpm install
pnpm test                    # unit tests (no camera needed)
pnpm -C apps/demo dev        # http://localhost:5173  holographic demo
                             # http://localhost:5173/r3f.html          same scene as React Three Fiber components
                             # http://localhost:5173/diagnostics.html  threshold tuning
pnpm build                   # build the package into packages/core/dist
```

| Path | What |
| --- | --- |
| `packages/core` | the `holokit` package: tracking, gestures, interactions, `holokit/three`, `holokit/r3f`, `holokit/testing` |
| `apps/demo` | demo app (aliases to the package source, so core edits show up live) |
