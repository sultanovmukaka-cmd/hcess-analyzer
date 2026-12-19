import { Chess } from 'chess.js'
import { findOpening } from './opening'

// --- математика оценок (формулы как у lichess) ---
export const winPct = cp =>
  50 + 50 * (2 / (1 + Math.exp(-0.00368208 * Math.max(-1000, Math.min(1000, cp)))) - 1)
const moveAccuracy = loss => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669))

export const CLASSES = {
  book: { label: 'Теория', color: '#b08d5b', icon: 'B' },
  brilliant: { label: 'Бриллиантовый', color: '#26b8a5', icon: '◆' },
  best: { label: 'Лучший', color: '#81b64c', icon: '★' },
  excellent: { label: 'Отличный', color: '#96bc4b', icon: '!' },
  good: { label: 'Хороший', color: '#a3b18a', icon: '✓' },
  inaccuracy: { label: 'Неточность', color: '#f7c631', icon: '?!' },
  mistake: { label: 'Ошибка', color: '#e58f2a', icon: '?' },
  blunder: { label: 'Зевок', color: '#ca3431', icon: '??' },
}

export function fmtEval(ev) {
  if (!ev) return '…'
  if (ev.mate != null) return (ev.mate > 0 ? '+M' : '-M') + Math.abs(ev.mate)
  const v = Math.max(-10, Math.min(10, ev.cp / 100))
  return (v > 0 ? '+' : '') + v.toFixed(1)
}

// --- разбор партии (быстро, без движка) ---
export function parseGame(pgn, book) {
  const g = new Chess()
  g.loadPgn(pgn)
  const moves = g.history({ verbose: true })
  if (!moves.length) throw new Error('EMPTY')
  const fens = [moves[0].before, ...moves.map(m => m.after)]
  const { opening, lastBookPly } = findOpening(fens, book)
  return { moves, fens, opening, lastBookPly }
}

function terminalEval(fen) {
  const c = new Chess(fen)
  if (c.isCheckmate()) {
    const whiteToMove = c.turn() === 'w'
    return { cp: whiteToMove ? -10000 : 10000, mate: 0, best: null }
  }
  if (c.isDraw() || c.isStalemate()) return { cp: 0, mate: null, best: null }
  return null
}

// --- прогон движка по всем позициям ---
export async function runEngine(game, engine, depth, onEval, cancelled) {
  await engine.newGame()
  for (let i = 0; i < game.fens.length; i++) {
    if (cancelled()) return false
    const fen = game.fens[i]
    const ev = terminalEval(fen) || (await engine.evaluate(fen, depth))
    if (cancelled()) return false
    onEval(i, ev)
  }
  return true
}

function uciToSan(fen, uci) {
  if (!uci || uci === '(none)') return null
  try {
    const c = new Chess(fen)
    const m = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] })
    return m.san
  } catch {
    return null
  }
}

// Эвристика жертвы: лучший ход движка, который оставляет фигуру под боем
// при сохранении оценки. Это не официальный алгоритм Chess.com.
function isBrilliantCandidate(fen, move, before, after, loss) {
  if (!before?.best || before.best !== move.lan || loss > 1.2) return false
  if (move.piece === 'p' || move.piece === 'k') return false
  try {
    const pos = new Chess(move.after)
    const enemy = move.color === 'w' ? 'b' : 'w'
    const attacked = pos.attackers(move.to, enemy).length > 0
    const defended = pos.attackers(move.to, move.color).length > 0
    return attacked && !defended && (after.cp * (move.color === 'w' ? 1 : -1)) > -80
  } catch {
    return false
  }
}

// --- итоговый разбор по имеющимся оценкам (работает и на неполных) ---
export function buildReview(game, evals, myColor) {
  const { moves, fens, lastBookPly } = game
  const items = moves.map((m, i) => {
    const before = evals[i]
    const after = evals[i + 1]
    if (!before || !after) return { ready: false }
    const sign = m.color === 'w' ? 1 : -1
    const wb = winPct(before.cp * sign)
    const wa = winPct(after.cp * sign)
    const loss = Math.max(0, wb - wa)
    const isBest = before.best && before.best === m.lan
    let cls
    if (i + 1 <= lastBookPly) cls = 'book'
    else if (isBest || loss < 0.5) cls = 'best'
    else if (loss < 2) cls = 'excellent'
    else if (loss < 5) cls = 'good'
    else if (loss < 10) cls = 'inaccuracy'
    else if (loss < 20) cls = 'mistake'
    else cls = 'blunder'
    const bad = ['inaccuracy', 'mistake', 'blunder'].includes(cls)
    return {
      ready: true,
      cls,
      loss,
      acc: moveAccuracy(loss),
      bestUci: before.best,
      bestSan: bad || i + 1 === lastBookPly + 1 ? uciToSan(fens[i], before.best) : null,
    }
  })

  const side = color => {
    const counts = {}
    let sum = 0
    let n = 0
    moves.forEach((m, i) => {
      const it = items[i]
      if (m.color !== color || !it.ready) return
      counts[it.cls] = (counts[it.cls] || 0) + 1
      sum += it.acc
      n++
    })
    return { counts, accuracy: n ? sum / n : null }
  }

  return {
    items,
    w: side('w'),
    b: side('b'),
    opening: openingVerdict(game, items, evals, myColor),
    advice: buildAdvice(moves, items, myColor),
    openingTraining: recommendOpenings(moves, items, myColor),
  }
}

const num = ply => Math.ceil(ply / 2)
const fmtMove = (ply, san) => (ply % 2 ? `${num(ply)}.${san}` : `${num(ply)}...${san}`)

function buildAdvice(moves, items, myColor) {
  const mine = items.filter((it, i) => moves[i].color === myColor && it.ready)
  const counts = Object.fromEntries(['blunder', 'mistake', 'inaccuracy'].map(k => [k, mine.filter(x => x.cls === k).length]))
  const advice = []
  if (counts.blunder) advice.push(`У тебя ${counts.blunder} зевков. Перед каждым ходом проверяй шахи, взятия и прямые угрозы соперника.`)
  if (counts.mistake) advice.push(`Ошибок: ${counts.mistake}. После выбора хода ищи ответ соперника, который выигрывает материал или создаёт угрозу.`)
  if (counts.inaccuracy) advice.push(`Неточностей: ${counts.inaccuracy}. Сравнивай несколько кандидатных ходов и улучшай худшую фигуру.`)
  if (!advice.length) advice.push('Грубых ошибок не обнаружено. Продолжай тренировать расчёт вариантов и позиционное улучшение фигур.')
  const openingErrors = items.slice(0, 20).filter((it, i) => moves[i].color === myColor && ['inaccuracy', 'mistake', 'blunder'].includes(it.cls))
  if (openingErrors.length) advice.push('Отдельно разбери первые 10 своих ходов: ошибки возникли ещё в дебютной стадии.')
  return { counts, advice, brilliant: mine.filter(x => x.cls === 'brilliant').length }
}

function recommendOpenings(moves, items, myColor) {
  const firstWhite = moves.find(m => m.color === 'w')?.san || ''
  const firstBlack = moves.find(m => m.color === 'b')?.san || ''
  const firstMine = moves.find(m => m.color === myColor)?.san || ''
  let picks
  if (myColor === 'w') {
    picks = firstMine.startsWith('d4')
      ? ['Ферзевый гамбит — основы контроля центра и развития.', 'Лондонская система — понятные планы и структура пешек.']
      : ['Итальянская партия — развитие фигур, рокировка и атака на королевском фланге.', 'Шотландская партия — открытая игра и тактика в центре.']
  } else if (firstWhite.startsWith('e4')) {
    picks = ['Защита Каро — Канн — прочная структура и понятные планы.', 'Французская защита — борьба за центр и цепи пешек.']
  } else if (firstWhite.startsWith('d4')) {
    picks = ['Славянская защита — развитие и устойчивый центр.', 'Отказанный ферзевый гамбит — классические планы чёрных.']
  } else {
    picks = ['Универсально изучи принципы развития, центра и безопасности короля.', 'Разбери ответы на 1.e4 и 1.d4 по отдельности.']
  }
  const earlyErrors = items.slice(0, 20).filter((it, i) => moves[i].color === myColor && ['inaccuracy', 'mistake', 'blunder'].includes(it.cls)).length
  return { picks, focus: earlyErrors ? `В этой партии у тебя ${earlyErrors} неточных ходов в дебютной стадии — начни с коротких линий до 8–10 ходов и понимания планов, а не зубрёжки вариантов.` : 'Сначала выучи типовые планы, развитие фигур и безопасную рокировку; длинные варианты учи после понимания идей.' }
}

function openingVerdict(game, items, evals, myColor) {
  const { moves, opening, lastBookPly } = game
  const exitPly = lastBookPly + 1
  const eco = opening ? opening.eco : ''
  const title = opening ? opening.name : 'Дебют не найден в базе'
  const name = title

  if (exitPly > moves.length) {
    return { name, eco, title, text: 'Партия закончилась прямо в теории — из дебюта никто не вышел.' }
  }

  const m = moves[exitPly - 1]
  const it = items[exitPly - 1]
  const byMe = m.color === myColor
  const who = byMe ? 'Ты' : 'Соперник'
  const base = {
    name,
    eco,
    title,
    exitPly,
    exitLabel: fmtMove(exitPly, m.san),
    byMe,
    lastBookMove: lastBookPly ? fmtMove(lastBookPly, moves[lastBookPly - 1].san) : null,
  }

  if (!it.ready) return { ...base, text: 'Считаю оценку позиции…', pending: true }

  const ev = evals[exitPly]
  const evTxt = fmtEval(ev)
  const cls = CLASSES[it.cls].label.toLowerCase()
  const better = it.bestSan && it.bestSan !== m.san ? it.bestSan : null
  let verdict
  let tips = []

  if (['best', 'excellent', 'good'].includes(it.cls)) {
    verdict = byMe ? 'good' : 'opp-good'
    tips.push(
      byMe
        ? 'Дебют сыгран нормально, позицию это не испортило.'
        : 'Ход без потерь, позиция осталась ровной.'
    )
  } else {
    verdict = byMe ? 'bad' : 'opp-bad'
    if (byMe) {
      tips.push(
        `Ход ${base.exitLabel} — ${cls}${better ? `, точнее было ${better}` : ''}.`,
        'Повтори эту линию в теории и запомни ход, на котором сошёл с книги.'
      )
    } else {
      tips.push(
        `Соперник сыграл неточно (${cls}). Это шанс на преимущество${better ? `: лучшим для него был ${better}, а ты можешь наказать ходом из позиции` : ''}.`
      )
    }
  }

  return {
    ...base,
    verdict,
    text: `${who} вышел из теории ходом ${base.exitLabel}. Оценка после хода: ${evTxt}. ${tips.join(' ')}`,
  }
}
