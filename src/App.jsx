import { useState, useEffect, useMemo, useRef, createContext, useContext, forwardRef } from 'react'
import { Chessboard } from 'react-chessboard'
import { loadBook } from './opening'
import { fetchRecentGames, gameInfo } from './chesscom'
import { getEngine } from './engine'
import { parseGame, runEngine, buildReview, winPct, fmtEval, CLASSES } from './analysis'

const DEPTHS = [
  { v: 10, label: 'Быстро' },
  { v: 12, label: 'Нормально' },
  { v: 16, label: 'Глубоко' },
]
const RESULT = { win: 'Победа', loss: 'Поражение', draw: 'Ничья' }
const BAD = ['inaccuracy', 'mistake', 'blunder']

// ---------- значок оценки хода на клетке ----------
const BadgeCtx = createContext(null)

function Glyph({ cls }) {
  if (cls === 'book')
    return (
      <svg viewBox="0 0 24 24" width="62%" height="62%" fill="#fff" aria-hidden="true">
        <path d="M3 5.5h7a2 2 0 0 1 2 2V20a2.5 2.5 0 0 0-2.5-2.5H3zM21 5.5h-7a2 2 0 0 0-2 2V20a2.5 2.5 0 0 1 2.5-2.5H21z" />
      </svg>
    )
  return <>{CLASSES[cls].icon}</>
}

const Square = forwardRef(function Square({ children, square, style }, ref) {
  const b = useContext(BadgeCtx)
  const show = b && b.square === square
  return (
    <div ref={ref} style={{ ...style, position: 'relative' }}>
      {children}
      {show && (
        <span key={b.key} className="badge" style={{ background: CLASSES[b.cls].color }} title={CLASSES[b.cls].label}>
          <Glyph cls={b.cls} />
        </span>
      )}
    </div>
  )
})

export default function App() {
  const [book, setBook] = useState(null)
  const [username, setUsername] = useState(() => localStorage.getItem('cc_user') || '')
  const [games, setGames] = useState([])
  const [sel, setSel] = useState(0)
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState('')
  const [depth, setDepth] = useState(12)
  const [evals, setEvals] = useState([])
  const [ply, setPly] = useState(0)
  const runId = useRef(0)

  useEffect(() => {
    loadBook().then(setBook).catch(() => setErr('Не удалось загрузить базу дебютов. Проверь интернет и обнови страницу.'))
  }, [])

  const find = async e => {
    e?.preventDefault()
    const u = username.trim()
    if (!u) return
    setLoading(true)
    setErr('')
    try {
      const list = await fetchRecentGames(u, 10)
      if (!list.length) throw new Error('NO_GAMES')
      localStorage.setItem('cc_user', u)
      setGames(list)
      setSel(0)
    } catch (e) {
      setGames([])
      setErr(
        e.message === 'NOT_FOUND'
          ? `Игрока «${u}» нет на chess.com. Проверь написание ника.`
          : e.message === 'NO_GAMES'
          ? 'У этого игрока нет недавних партий в обычные шахматы.'
          : 'Не получилось получить партии с chess.com. Попробуй ещё раз через минуту.'
      )
    }
    setLoading(false)
  }

  const raw = games[sel]
  const info = useMemo(() => (raw ? gameInfo(raw, username) : null), [raw, username])
  const game = useMemo(() => {
    if (!raw || !book) return null
    try {
      return parseGame(raw.pgn, book)
    } catch {
      return null
    }
  }, [raw, book])

  // запуск Stockfish при смене партии или глубины
  useEffect(() => {
    if (!game) return
    const id = ++runId.current
    const arr = []
    setEvals([])
    setPly(game.lastBookPly)
    runEngine(
      game,
      getEngine(),
      depth,
      (i, ev) => {
        arr[i] = ev
        setEvals([...arr])
      },
      () => id !== runId.current
    )
    return () => {
      runId.current++
    }
  }, [game, depth])

  const review = useMemo(
    () => (game && info ? buildReview(game, evals, info.myColor) : null),
    [game, evals, info]
  )

  useEffect(() => {
    if (!game) return
    const h = e => {
      if (['SELECT', 'INPUT'].includes(e.target.tagName)) return
      if (e.key === 'ArrowLeft') setPly(p => Math.max(0, p - 1))
      if (e.key === 'ArrowRight') setPly(p => Math.min(game.moves.length, p + 1))
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [game])

  const done = evals.filter(Boolean).length
  const total = game ? game.fens.length : 0
  const analysing = game && done < total

  const curMove = game && ply > 0 ? game.moves[ply - 1] : null
  const curItem = review && ply > 0 ? review.items[ply - 1] : null
  const badge = curMove && curItem?.ready ? { square: curMove.to, cls: curItem.cls, key: ply } : null

  const squareStyles = {}
  if (curMove) {
    const c = curItem?.ready ? CLASSES[curItem.cls].color : '#d9a441'
    squareStyles[curMove.from] = { background: c + '55' }
    squareStyles[curMove.to] = { background: c + '88' }
  }
  const arrows =
    curItem?.ready && curItem.bestUci && BAD.includes(curItem.cls)
      ? [[curItem.bestUci.slice(0, 2), curItem.bestUci.slice(2, 4), '#2f8f5b']]
      : []

  const curEval = evals[ply]
  const whitePct = curEval ? winPct(curEval.cp) : 50
  const flipped = info?.myColor === 'b'
  const whiteLead = !curEval || curEval.cp >= 0

  return (
    <div className="page">
      <header className="top">
        <div className="brand">
          <span className="knight" aria-hidden="true">♞</span>
          <span>Разбор партии</span>
        </div>
        <form className="search" onSubmit={find}>
          <input
            value={username}
            onChange={e => setUsername(e.target.value)}
            placeholder="Ник на chess.com"
            aria-label="Ник на chess.com"
            autoFocus
            spellCheck="false"
            autoCapitalize="off"
          />
          <button className="primary" disabled={loading || !book || !username.trim()}>
            {loading ? 'Ищу' : !book ? 'Грузится база дебютов' : 'Разобрать'}
          </button>
        </form>
      </header>

      {err && <p className="err" role="alert">{err}</p>}

      {!game && !err && (
        <section className="empty">
          <h1>Что пошло не так в дебюте?</h1>
          <p>
            Введи ник chess.com. Можно выбрать любую из 30 последних партий своего аккаунта; я найду дебют, покажу ход, на котором ты вышел
            из теории, и отмечу каждый ход: от лучшего до зевка.
          </p>
        </section>
      )}

      {games.length > 0 && (
        <div className="toolbar">
          <label>
            <span>Партия из аккаунта (до 30 последних)</span>
            <select value={sel} onChange={e => setSel(+e.target.value)}>
              {games.map((g, i) => {
                const gi = gameInfo(g, username)
                return (
                  <option key={g.url} value={i}>
                    {i === 0 ? 'Последняя: ' : ''}
                    {RESULT[gi.result]} против {gi.opp} ({gi.oppRating}), {gi.timeClass},{' '}
                    {gi.date.toLocaleDateString('ru-RU')}
                  </option>
                )
              })}
            </select>
          </label>
          <label>
            <span>Точность расчёта</span>
            <select value={depth} onChange={e => setDepth(+e.target.value)}>
              {DEPTHS.map(d => (
                <option key={d.v} value={d.v}>
                  {d.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {game && info && review && (
        <main className="layout">
          <section className="left">
            <Player name={info.opp} rating={info.oppRating} color={flipped ? 'w' : 'b'} />
            <div className="boardrow">
              <div className="evalbar" aria-label={`Оценка ${fmtEval(curEval)}`}>
                <div
                  className="evalfill"
                  style={{ height: `${whitePct}%`, [flipped ? 'top' : 'bottom']: 0 }}
                />
                <span className={'evaltxt ' + (whiteLead ? 'lead-w' : 'lead-b')} style={{ [whiteLead !== flipped ? 'bottom' : 'top']: 4 }}>
                  {fmtEval(curEval)}
                </span>
              </div>
              <div className="board">
                <BadgeCtx.Provider value={badge}>
                  <Chessboard
                    position={game.fens[ply]}
                    boardOrientation={flipped ? 'black' : 'white'}
                    arePiecesDraggable={false}
                    customSquare={Square}
                    customSquareStyles={squareStyles}
                    customArrows={arrows}
                    customDarkSquareStyle={{ backgroundColor: '#739552' }}
                    customLightSquareStyle={{ backgroundColor: '#ebecd0' }}
                    customBoardStyle={{ borderRadius: 4 }}
                    animationDuration={160}
                  />
                </BadgeCtx.Provider>
              </div>
            </div>
            <Player name={info.me} rating={info.myRating} color={flipped ? 'b' : 'w'} />

            <div className="nav">
              <button onClick={() => setPly(0)} aria-label="В начало">⏮</button>
              <button onClick={() => setPly(p => Math.max(0, p - 1))} aria-label="Ход назад">←</button>
              <span className="plycount">{ply} / {game.moves.length}</span>
              <button onClick={() => setPly(p => Math.min(game.moves.length, p + 1))} aria-label="Ход вперёд">→</button>
              <button onClick={() => setPly(game.moves.length)} aria-label="В конец">⏭</button>
            </div>

            <div className="movecard" style={{ '--c': curItem?.ready ? CLASSES[curItem.cls].color : 'transparent' }}>
              {curItem?.ready ? (
                <>
                  <span className="chip" style={{ background: CLASSES[curItem.cls].color }}>
                    <Glyph cls={curItem.cls} />
                  </span>
                  <span>
                    <b>{curMove.san}</b> — {CLASSES[curItem.cls].label.toLowerCase()}
                    {curItem.bestSan && curItem.bestSan !== curMove.san && BAD.includes(curItem.cls) && (
                      <> · лучше было <b>{curItem.bestSan}</b></>
                    )}
                  </span>
                </>
              ) : (
                <span className="muted">{ply === 0 ? 'Начальная позиция' : 'Считаю…'}</span>
              )}
            </div>
          </section>

          <section className="right">
            {analysing && (
              <div className="progress" role="progressbar" aria-valuenow={done} aria-valuemax={total}>
                <div style={{ width: `${(done / total) * 100}%` }} />
                <span>Stockfish считает позиции: {done} из {total}</span>
              </div>
            )}

            <OpeningBlock review={review} game={game} ply={ply} goto={setPly} />
            <Chart game={game} evals={evals} review={review} ply={ply} onPick={setPly} />
            <Summary review={review} info={info} />\n            <Advice review={review} />
            <MoveList game={game} review={review} ply={ply} onPick={setPly} />
          </section>
        </main>
      )}
    </div>
  )
}

function Player({ name, rating, color }) {
  return (
    <div className="player">
      <span className={'dot ' + (color === 'w' ? 'w' : 'b')} />
      <b>{name}</b>
      <span className="muted">{rating}</span>
    </div>
  )
}

// ---------- дебют: строка нотации с отметкой «здесь вышел из теории» ----------
function OpeningBlock({ review, game, ply, goto }) {
  const o = review.opening
  const { moves, lastBookPly } = game
  const exitPly = lastBookPly + 1
  const upto = Math.min(moves.length, exitPly + 2)
  const items = []
  for (let i = 1; i <= upto; i++) {
    const m = moves[i - 1]
    const kind = i <= lastBookPly ? 'theory' : i === exitPly ? 'exit' : 'after'
    const it = review.items[i - 1]
    items.push(
      <span key={i} className="plyitem">
        {i % 2 === 1 && <span className="mn">{(i + 1) / 2}.</span>}
        {kind === 'exit' && <span className="exitflag">вышел здесь</span>}
        <button
          className={'ply ' + kind + (ply === i ? ' cur' : '')}
          style={kind === 'exit' && it?.ready ? { '--c': CLASSES[it.cls].color } : undefined}
          onClick={() => goto(i)}
        >
          {m.san}
        </button>
      </span>
    )
  }

  return (
    <div className={'opening ' + (o.verdict || '')}>
      <h2>
        {o.title}
        {o.eco && <span className="eco">{o.eco}</span>}
      </h2>
      <div className="line">{items}</div>
      <p>{o.text}</p>
    </div>
  )
}

function Summary({ review, info }) {
  const rows = ['brilliant', 'best', 'excellent', 'good', 'inaccuracy', 'mistake', 'blunder']
  const me = info.myColor === 'w' ? review.w : review.b
  const opp = info.myColor === 'w' ? review.b : review.w
  const acc = a => (a != null ? a.toFixed(1) : '…')
  return (
    <div className="block">
      <h3>Точность</h3>
      <div className="accs">
        <div>
          <span className="accnum">{acc(me.accuracy)}</span>
          <span className="muted">{info.me}</span>
        </div>
        <div>
          <span className="accnum dim">{acc(opp.accuracy)}</span>
          <span className="muted">{info.opp}</span>
        </div>
      </div>
      <table className="sum">
        <tbody>
          {rows.map(r => (
            <tr key={r}>
              <td>
                <span className="chip sm" style={{ background: CLASSES[r].color }}>
                  <Glyph cls={r} />
                </span>
                {CLASSES[r].label}
              </td>
              <td>{me.counts[r] || 0}</td>
              <td className="dim">{opp.counts[r] || 0}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Advice({ review }) {
  return (
    <>
      <div className="block">
        <h3>Советы по этой партии</h3>
        {review.advice.advice.map((tip, i) => <p key={i} className="tip">{tip}</p>)}
        {review.advice.brilliant > 0 && <p className="tip">Бриллиантовых ходов по эвристике анализа: {review.advice.brilliant}.</p>}
      </div>
      <div className="block">
        <h3>Какие дебюты потренировать</h3>
        <p className="muted">{review.openingTraining.focus}</p>
        <ul className="training">
          {review.openingTraining.picks.map((pick, i) => <li key={i}>{pick}</li>)}
        </ul>
        <p className="muted">Рекомендации ориентировочные: они учитывают цвет и первый ход в этой партии, а не являются полноценной статистической оценкой репертуара.</p>
      </div>
    </>
  )
}

function Chart({ game, evals, review, ply, onPick }) {
  const W = 600
  const H = 120
  const n = game.fens.length - 1
  const x = i => (i / Math.max(1, n)) * W
  const y = i => H - (evals[i] ? winPct(evals[i].cp) : 50) * (H / 100)
  const pts = evals.map((e, i) => (e ? `${x(i)},${y(i)}` : null)).filter(Boolean)
  const area = pts.length ? `0,${H} ${pts.join(' ')} ${x(evals.length - 1)},${H}` : ''
  const click = e => {
    const r = e.currentTarget.getBoundingClientRect()
    onPick(Math.max(0, Math.min(n, Math.round(((e.clientX - r.left) / r.width) * n))))
  }
  return (
    <div className="block">
      <h3>Ход партии</h3>
      <svg viewBox={`0 0 ${W} ${H}`} className="chart" onClick={click} preserveAspectRatio="none" role="img" aria-label="График оценки">
        <rect width={W} height={H} fill="#1e2f2c" />
        {game.lastBookPly > 0 && (
          <rect width={x(game.lastBookPly)} height={H} fill="#b08d5b" opacity="0.22" />
        )}
        <polygon points={area} fill="#ebecd0" opacity="0.92" />
        <line x1="0" x2={W} y1={H / 2} y2={H / 2} stroke="#5d7570" strokeWidth="1" />
        <line x1={x(ply)} x2={x(ply)} y1="0" y2={H} stroke="#d9a441" strokeWidth="2" />
      </svg>
      <div className="dots">
        {review.items.map((it, i) =>
          it.ready && BAD.includes(it.cls) && it.cls !== 'inaccuracy' ? (
            <button
              key={i}
              className="gdot"
              style={{ left: `${(x(i + 1) / W) * 100}%`, background: CLASSES[it.cls].color }}
              onClick={() => onPick(i + 1)}
              title={`${game.moves[i].san}: ${CLASSES[it.cls].label}`}
              aria-label={`${game.moves[i].san}: ${CLASSES[it.cls].label}`}
            />
          ) : null
        )}
      </div>
      <p className="legend muted">Коричневая зона — теория. Точки — ошибки и зевки, по ним можно кликать.</p>
    </div>
  )
}

function MoveList({ game, review, ply, onPick }) {
  const rows = []
  for (let i = 0; i < game.moves.length; i += 2) rows.push(i)
  const cell = i => {
    const m = game.moves[i]
    if (!m) return <td />
    const it = review.items[i]
    const c = it?.ready ? CLASSES[it.cls] : null
    const show = c && !['good', 'excellent', 'best'].includes(it.cls)
    return (
      <td>
        <button className={'mv' + (ply === i + 1 ? ' active' : '')} onClick={() => onPick(i + 1)}>
          {m.san}
          {show && (
            <span className="chip xs" style={{ background: c.color }} title={c.label}>
              <Glyph cls={it.cls} />
            </span>
          )}
        </button>
      </td>
    )
  }
  return (
    <div className="block">
      <h3>Ходы</h3>
      <table className="moves">
        <tbody>
          {rows.map(i => (
            <tr key={i}>
              <td className="n">{i / 2 + 1}</td>
              {cell(i)}
              {cell(i + 1)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
