import Link from "next/link";
import type { Metadata } from "next";
import { DIFFICULTIES } from "@/engine";
import { LEVELS } from "@/game/levels";

export const metadata: Metadata = { title: "How to play · Nines" };

export default function RulesPage() {
  return (
    <main className="page rules" style={{ maxWidth: 640 }}>
      <div className="stack" style={{ gap: 4 }}>
        <p className="overline">How to play</p>
        <h1>The rules</h1>
      </div>
      <nav className="toc" aria-label="On this page">
          <a href="#sudoku">Sudoku</a>
          <a href="#levels">Levels</a>
          <a href="#what-counts-as-a-strike">What counts as a strike</a>
          <a href="#solo">Solo</a>
          <a href="#versus">Versus</a>
          <a href="#interactive-versus">Interactive versus</a>
          <a href="#chaos">Chaos</a>
          <a href="#co-op">Co-op</a>
          <a href="#requests">Requests</a>
      </nav>

      <section className="stack" id="sudoku" style={{ scrollMarginTop: 72 }}>
        <h2>Sudoku</h2>
        <ul>
          <li>The board is 9 rows by 9 columns, split into nine 3×3 boxes.</li>
          <li>Fill every empty cell with a digit from 1 to 9.</li>
          <li>Each row, each column and each box must contain 1 to 9 exactly once.</li>
          <li>Every puzzle has exactly one solution, and it can be reached by logic alone. You never need to guess.</li>
          <li>Digits printed in the puzzle at the start (the givens) can't be changed.</li>
        </ul>
      </section>

      <section className="stack" id="levels" style={{ scrollMarginTop: 72 }}>
        <h2>Levels</h2>
        <dl>
          {DIFFICULTIES.map((d) => (
            <div key={d} style={{ borderLeft: `4px solid var(--lvl-${d})`, paddingLeft: 12, marginBottom: 12 }}>
              <dt><strong>{LEVELS[d].name}</strong> <span className="muted">({LEVELS[d].plain})</span></dt>
              <dd className="muted" style={{ margin: 0 }}>{LEVELS[d].blurb}</dd>
            </div>
          ))}
        </dl>
        <p className="muted">Levels are set by the hardest trick the puzzle needs, not just by how many digits are given.</p>
      </section>

      <section className="stack" id="what-counts-as-a-strike" style={{ scrollMarginTop: 72 }}>
        <h2>What counts as a strike</h2>
        <p>A strike (a mistake) is placing a digit that is not the one in the puzzle's solution.</p>
        <ul>
          <li>It counts even if the digit doesn't clash with anything on the board yet. The game checks against the solution, not just the visible rules.</li>
          <li>Every wrong placement is its own strike, including putting the same wrong digit back in.</li>
          <li>Erasing a wrong digit or pressing Undo does not take the strike away.</li>
        </ul>
        <p>These never count as a strike:</p>
        <ul>
          <li>Notes (the small pencil marks), however many you add or remove.</li>
          <li>Erasing, undoing, moving around the board or pausing.</li>
          <li>Using a hint. A hint adds 30 seconds to your solo time instead.</li>
          <li>Anything in a solo game with checking set to <em>Check at end</em>.</li>
        </ul>
        <p>A correct digit locks in place and can't be erased, so a right answer is never lost by accident.</p>
      </section>

      <section className="stack" id="solo" style={{ scrollMarginTop: 72 }}>
        <h2>Solo</h2>
        <ul>
          <li><strong>Win</strong> by filling every cell correctly.</li>
          <li>In Settings you choose how digits are checked: allow 3 strikes, allow 1 strike, or <em>Check at end</em>.</li>
          <li>With a strike limit, each digit is checked as you place it. Reaching the limit ends the game as a loss. You can keep going, but the game is then unranked and doesn't count.</li>
          <li>With <em>Check at end</em>, nothing is checked until the board is full. If some cells are wrong, you're told how many and can keep looking or reveal them.</li>
          <li>The clock only runs while the game is on screen. Leaving the tab pauses it.</li>
          <li><strong>Restart puzzle</strong> clears your digits and notes. The clock, strikes and hints stay.</li>
          <li><strong>End game</strong> shows the solution. It counts as a loss and resets your streak.</li>
          <li>Your streak is the number of wins in a row at one level. A loss at that level resets it to zero.</li>
        </ul>
      </section>

      <section className="stack" id="versus" style={{ scrollMarginTop: 72 }}>
        <h2>Versus (2 to 5 players)</h2>
        <ul>
          <li>Everyone gets the same puzzle on their own board. You see each other's progress bars and strikes, but never each other's digits.</li>
          <li>Each player has their own strike limit, 1 or 3, chosen by whoever sends the request.</li>
          <li><strong>Win</strong> by filling your board correctly first.</li>
          <li>You're <strong>out</strong> when you reach your strike limit, when you resign, or when you leave. With three or more players the rest race on, and you can watch. When only one player is left in, they win.</li>
          <li>Resigning always counts as a loss. If leaving in the first 30 seconds leaves only one player in, the match is voided and doesn't count.</li>
          <li>If you lose your connection, you have 90 seconds to come back before it counts as leaving.</li>
          <li>There's no pausing in versus.</li>
          <li>Matches stop at 60 minutes. Then, of the players still in, whoever has the most correct cells wins. If that's tied, fewer strikes wins. If that's tied too, it's a draw between them.</li>
          <li>After a loss you can <strong>Finish anyway</strong> to complete the board for practice. It doesn't change the result.</li>
          <li>Ask for a <strong>rematch</strong> from the results screen. Everyone else can accept it right there.</li>
          <li>Your head-to-head record on your profile counts 1-on-1 matches only.</li>
        </ul>
      </section>

      <section className="stack" id="interactive-versus" style={{ scrollMarginTop: 72 }}>
        <h2>Interactive versus</h2>
        <p>Tick <strong>Interactive</strong> when you send a versus request. You still never see anyone's digits, and you no longer see their exact progress bar. Instead you get hints:</p>
        <ul>
          <li><strong>Milestones.</strong> A ping when someone finishes a row, column or box on their board.</li>
          <li><strong>Heat glow.</strong> A faint glow, in their colour, on the 3×3 box someone is working in. It fades 10 seconds after their last move.</li>
          <li><strong>Momentum.</strong> A flame next to anyone who has placed 3 or more correct digits in a row, each within 12 seconds of the last. A mistake or a pause puts it out.</li>
          <li><strong>Final stretch.</strong> Everyone is alerted once when a player still in the race is down to fewer than 10 cells.</li>
        </ul>
      </section>

      <section className="stack" id="chaos" style={{ scrollMarginTop: 72 }}>
        <h2>Chaos (2 to 5 players)</h2>
        <ul>
          <li>A versus race with cards. All the versus rules above apply.</li>
          <li><strong>Charge.</strong> Your meter has 9 segments. A correct digit adds 1, every third quick one in a row (each within 8 seconds) adds 1 more, and each row, column or box you finish adds 2. A mistake knocks off 2.</li>
          <li><strong>Cards.</strong> A full meter deals two cards: keep one. You can hold 2. With a full hand the meter waits until you play one. Everyone sees how many cards you hold, never which.</li>
          <li><strong>Ink</strong> splats the box a rival last filled. They wipe it off with three swipes, or it fades after 12 seconds.</li>
          <li><strong>Frost</strong> freezes a rival's number pad for 6 seconds. Each tap on the ice takes half a second off.</li>
          <li><strong>Fog</strong> hides a rival's pencil notes for 10 seconds. Digits stay clear.</li>
          <li><strong>Lantern</strong> lights every cell in your box where a digit you pick can still go.</li>
          <li><strong>Spyglass</strong> shows how many cells each rival has left, for 6 seconds. They see that you looked.</li>
          <li><strong>Mirror</strong> bounces the next Ink or Frost back at whoever threw it, even one already in the air. It lasts 45 seconds. Fog goes through it.</li>
          <li>Attacks take 1.5 seconds to land, and the target sees them coming. With two or more rivals, tap a card and then the rival you want.</li>
        </ul>
      </section>

      <section className="stack" id="co-op" style={{ scrollMarginTop: 72 }}>
        <h2>Co-op (2 to 5 players)</h2>
        <ul>
          <li>Everyone works on one shared board. Each player's digits appear in their own colour, and you can see where the others are looking.</li>
          <li>Strikes are shared by the team: 3 or 5 in total. A correct digit locks for everyone.</li>
          <li>A wrong digit is only shown to the player who placed it, but everyone hears and sees the strike.</li>
          <li><strong>Win</strong> together by filling the board correctly.</li>
          <li><strong>Lose</strong> together when the team runs out of strikes, or when the optional time limit (10, 20 or 30 minutes) runs out.</li>
          <li>Each player can pause for everyone up to 3 times. A pause ends after 2 minutes on its own.</li>
          <li>If you drop off for more than 90 seconds, the others carry on. Come back while the game is still on and you rejoin. If everyone is gone for 10 minutes, the game ends.</li>
          <li>Leaving on purpose takes you out for the rest of the game.</li>
        </ul>
      </section>

      <section className="stack" id="requests" style={{ scrollMarginTop: 72 }}>
        <h2>Requests</h2>
        <ul>
          <li>You can only invite friends. Add them by username on the Friends tab.</li>
          <li>A match request stays open for 10 minutes. If the host leaves the lobby, the request is cancelled.</li>
          <li>You can't start or join a new match while you're still playing one.</li>
        </ul>
      </section>

      <p><Link className="btn" href="/">Back to Play</Link></p>
    </main>
  );
}
