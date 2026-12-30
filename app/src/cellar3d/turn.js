// Opening the cellar takes the most graphics memory: meanwhile nobody else draws.
let busy = 0, waiting = [], tell
export const onOpening = f => { tell = f }
export function opening() {
  let done = false; busy++; tell?.()
  return () => { if (done) return; done = true; if (!--busy) for (const go of waiting.splice(0)) go() }
}
export const isOpening = () => busy > 0
export const opened = () => busy ? new Promise(go => waiting.push(go)) : Promise.resolve()
