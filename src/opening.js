import { Chess } from 'chess.js'

// ключ позиции: расстановка + чей ход + рокировки (en passant не берём)
const key = fen => fen.split(' ').slice(0, 3).join(' ')

let bookPromise
export function loadBook() {
  return (bookPromise ??= (async () => {
    const book = new Map()
    for (const f of ['a', 'b', 'c', 'd', 'e']) {
      const url = `https://raw.githubusercontent.com/lichess-org/chess-openings/master/${f}.tsv`
      const txt = await (await fetch(url)).text()
      for (const line of txt.split('\n').slice(1)) {
        const [eco, name, pgn] = line.split('\t')
        if (!pgn) continue
        const c = new Chess()
        c.loadPgn(pgn)
        book.set(key(c.fen()), { eco, name })
      }
    }
    return book
  })())
}

// fens[i] — позиция после i полуходов. Возвращает дебют и последний полуход «из книги»
export function findOpening(fens, book) {
  let hit = null
  let lastPly = 0
  for (let i = 1; i < Math.min(fens.length, 31); i++) {
    const found = book.get(key(fens[i]))
    if (found) {
      hit = found
      lastPly = i
    }
  }
  return { opening: hit, lastBookPly: lastPly }
}
