// Stockfish 16 (WASM, один поток) в Web Worker. Файлы лежат в public/stockfish
let instance

export function getEngine() {
  return (instance ??= new Engine())
}

class Engine {
  constructor() {
    this.listeners = new Set()
    this.worker = new Worker('/stockfish/stockfish-nnue-16-single.js')
    this.worker.onmessage = e => {
      const line = typeof e.data === 'string' ? e.data : ''
      this.listeners.forEach(f => f(line))
    }
    this.ready = this.wait('uci', l => l === 'uciok').then(() =>
      this.wait('isready', l => l === 'readyok')
    )
  }

  wait(cmd, until) {
    return new Promise(res => {
      const f = line => {
        if (until(line)) {
          this.listeners.delete(f)
          res(line)
        }
      }
      this.listeners.add(f)
      this.worker.postMessage(cmd)
    })
  }

  async newGame() {
    await this.ready
    this.worker.postMessage('ucinewgame')
    await this.wait('isready', l => l === 'readyok')
  }

  // Оценка позиции глазами белых: { cp, mate, best }
  async evaluate(fen, depth = 12) {
    await this.ready
    this.worker.postMessage('position fen ' + fen)
    let last = null
    const best = await new Promise(res => {
      const f = line => {
        if (line.startsWith('info') && line.includes(' score ') && !/bound/.test(line)) {
          const m = line.match(/score (cp|mate) (-?\d+)/)
          const pv = line.match(/ pv (\S+)/)
          if (m) last = { type: m[1], v: +m[2], pv: pv ? pv[1] : null }
        } else if (line.startsWith('bestmove')) {
          this.listeners.delete(f)
          res(line.split(' ')[1])
        }
      }
      this.listeners.add(f)
      this.worker.postMessage('go depth ' + depth)
    })

    const white = fen.split(' ')[1] === 'w'
    const sign = white ? 1 : -1
    if (!last) return { cp: 0, mate: null, best }
    if (last.type === 'mate') {
      const m = last.v * sign
      return { cp: (m > 0 ? 1 : -1) * (10000 - Math.abs(m) * 10), mate: m, best }
    }
    return { cp: last.v * sign, mate: null, best }
  }
}
