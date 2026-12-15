import type { ThreeElements } from '@react-three/fiber'
import { forwardRef, useEffect, useState } from 'react'
import type { Group } from 'three'
import { loadModel, type LoadedModel, type LoadModelOptions, type ModelSource } from '../three/model'

export type ModelStatus = 'loading' | 'ready' | 'error'

/**
 * Load a glTF/GLB model for the life of the component and free it afterwards. Options are read
 * when `src` or one of the primitive options changes (pass a stable `loader` if you use one).
 */
export function useModel(
  src: ModelSource | null | undefined,
  options: LoadModelOptions = {},
): { model: LoadedModel | null; status: ModelStatus; error: Error | null } {
  const [state, setState] = useState<{ model: LoadedModel | null; status: ModelStatus; error: Error | null }>({
    model: null,
    status: 'loading',
    error: null,
  })
  const { look, edges, size, center, color, edgeOpacity, edgeAngle, scanlines, loader, resourcePath } = options

  useEffect(() => {
    if (src == null) return
    const abort = new AbortController()
    setState({ model: null, status: 'loading', error: null })
    let loaded: LoadedModel | null = null

    loadModel(src, { look, edges, size, center, color, edgeOpacity, edgeAngle, scanlines, loader, resourcePath, signal: abort.signal })
      .then((model) => {
        loaded = model
        setState({ model, status: 'ready', error: null })
      })
      .catch((err: unknown) => {
        if (abort.signal.aborted) return
        setState({ model: null, status: 'error', error: err instanceof Error ? err : new Error(String(err)) })
      })

    return () => {
      abort.abort()
      loaded?.dispose()
    }
  }, [src, look, edges, size, center, color, edgeOpacity, edgeAngle, scanlines, loader, resourcePath])

  return state
}

export interface ModelProps extends LoadModelOptions, Omit<ThreeElements['group'], 'ref' | 'children'> {
  /** A URL, `File`/`Blob` (drag-and-drop, file input) or raw bytes. */
  src: ModelSource | null | undefined
  /** The model finished loading. */
  onLoad?: (model: LoadedModel) => void
  /** Loading failed (bad file, network...). */
  onError?: (error: Error) => void
}

/**
 * A glTF/GLB model, centered and scaled to a predictable size, optionally with the hologram look.
 * Wrap it in `<Interactive>` to make it respond to hands. Renders nothing until loaded; the ref is
 * the model's group.
 *
 *     <Interactive glow>
 *       <Model src={file} look="hologram" />
 *     </Interactive>
 */
export const Model = forwardRef<Group, ModelProps>(function Model(
  { src, onLoad, onError, look, edges, size, center, color, edgeOpacity, edgeAngle, scanlines, loader, resourcePath, onProgress, signal: _signal, ...groupProps },
  ref,
) {
  const { model, error } = useModel(src, { look, edges, size, center, color, edgeOpacity, edgeAngle, scanlines, loader, resourcePath, onProgress })

  useEffect(() => {
    if (model) onLoad?.(model)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model])
  useEffect(() => {
    if (error) onError?.(error)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [error])

  return model ? <primitive ref={ref} object={model.object} {...groupProps} /> : null
})
