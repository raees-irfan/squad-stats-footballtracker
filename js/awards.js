/* ---------- Yearly awards  ----------
   Five season-long "hall of fame" style awards, computed per calendar
   year from the match date:
   - Ballon d'Or (Player of the Year): most leaderboard points that year,
     with the same tiebreaks as the Leaderboard tab
   - MVP Hoarder: most MVP awards that year. A tie at the top shows
     "No clear winner"
   - Golden Boot: most goals scored that year
   - Maestro Award: most assists that year
   - Great Wall Award: most Best Defender points that year
   Apart from MVP Hoarder, ties are shown as a shared win rather than
   arbitrarily picking one name. Shows every year present in the match data, most
   recent first, not just the current year - so past seasons stay
   visible instead of disappearing once the calendar rolls over.
   Shown two ways, both one season at a time via a year dropdown:
   - Awards page (every approved user): cards that reveal on tap
   - Admin settings (admins only): a plain text list, no reveal
   New years appear by themselves; nothing here is tied to a given year.

   Season window: tallying for a given year only counts matches dated
   Dec 30 or earlier that year - Dec 31 is a buffer day, uncounted. This
   is a general per-year rule (not a 2026 special case), so it applies
   the same way to every season, past and future. */
import { state } from './state.js';
import { escapeHtml } from './utils.js';
import { computePlayerStats } from './stats.js';
import { avatarHtml } from './photos.js';
import { canViewData } from './auth.js';
import { pendingApprovalHtml } from './data.js';
import { switchPanel } from './nav.js';
import { launchFireworks } from './fireworks.js';
import { getAwardsYear, seasonSelectHtml, seasonYears, currentYear } from './season.js';

const CUTOFF_MONTH = 11; // December, 0-indexed
const CUTOFF_DAY = 30;

function getYear(dateStr){
  const d = new Date(dateStr + 'T00:00:00');
  return isNaN(d) ? null : d.getFullYear();
}

/* A match counts toward a year's awards only if it falls on or before
   Dec 30 of that year - Dec 31 matches (rare, but possible) don't count
   toward either year, they're just outside the counted window. */
function isWithinAwardWindow(dateStr){
  const d = new Date(dateStr + 'T00:00:00');
  if(isNaN(d)) return false;
  if(d.getMonth() === CUTOFF_MONTH && d.getDate() > CUTOFF_DAY) return false;
  return true;
}

function nameOf(id){
  const p = state.data.players.find(p => p.id === id);
  return p ? p.name : '(removed player)';
}

/* Turns [id, score] rows, best first, into the winner(s) plus the next two
   places. Rows the compare function can't separate share a place. */
function toAward(rows, compare, value){
  const places = [];
  rows.forEach(row => {
    const last = places[places.length - 1];
    if(last && compare(last.row, row) === 0) last.ids.push(row[0]);
    else places.push({ row, count: value(row[1]), ids: [row[0]] });
  });
  const [first, ...rest] = places.map(({ count, ids }) => ({ count, ids }));
  return { ...(first || { count: 0, ids: [] }), runnersUp: rest.slice(0, 2) };
}

function topPlayers(countsObj){
  const compare = (a, b) => b[1] - a[1];
  const rows = Object.entries(countsObj).filter(([, c]) => c > 0).sort(compare);
  return toAward(rows, compare, c => c);
}

/* Ranked by points, then G+A, goals and matches played - keep in step with
   the sort in leaderboard.js. */
function pointsRanking(matches){
  const compare = ([, a], [, b]) => b.points - a.points || (b.goals + b.assists) - (a.goals + a.assists) || b.goals - a.goals || b.matches - a.matches;
  const rows = Object.entries(computePlayerStats(matches)).filter(([, r]) => r.points > 0).sort(compare);
  return toAward(rows, compare, r => r.points);
}

/* Best Defender pick points only - the team's low-conceding bonus, which
   also feeds the DEF rating, doesn't count towards this award */
function defenceRanking(matches){
  const counts = {};
  Object.entries(computePlayerStats(matches)).forEach(([id, r]) => { counts[id] = r.breakdown.bestDefender; });
  return topPlayers(counts);
}

export function computeYearlyAwards(){
  const byYear = {};
  state.data.matches.forEach(m => {
    if(!isWithinAwardWindow(m.date)) return;
    const year = getYear(m.date);
    if(year === null) return;
    if(!byYear[year]) byYear[year] = { matches: [], mvpCounts: {}, goalCounts: {}, assistCounts: {} };
    byYear[year].matches.push(m);

    if(m.pollClosed && m.mvpPlayerId){
      byYear[year].mvpCounts[m.mvpPlayerId] = (byYear[year].mvpCounts[m.mvpPlayerId] || 0) + 1;
    }
    m.events.forEach(ev => {
      if(ev.type === 'goal'){
        byYear[year].goalCounts[ev.playerId] = (byYear[year].goalCounts[ev.playerId] || 0) + 1;
      }
      if(ev.type === 'assist'){
        byYear[year].assistCounts[ev.playerId] = (byYear[year].assistCounts[ev.playerId] || 0) + 1;
      }
    });
  });

  const years = Object.keys(byYear).map(Number).sort((a, b) => b - a);
  return years.map(year => ({
    year,
    matches: byYear[year].matches,
    ballonDor: pointsRanking(byYear[year].matches),
    greatWall: defenceRanking(byYear[year].matches),
    mvpHoarder: topPlayers(byYear[year].mvpCounts),
    goldenBoot: topPlayers(byYear[year].goalCounts),
    playmaker: topPlayers(byYear[year].assistCounts)
  }));
}

/* Player card with that season's numbers, same columns as the Leaderboard */
function winnerCardHtml(id, row){
  const player = state.data.players.find(p => p.id === id);
  if(!player) return '<div class="award-note">(removed player)</div>';
  const bio = player.profile && player.profile.bio;
  const cells = [['MP', row.matches], ['G', row.goals], ['A', row.assists], ['G+A', row.goals + row.assists], ['Pts', row.points]];
  return `
    <div class="fpl-card">
      <div class="fpl-photo-wrap">${avatarHtml(player, 96)}</div>
      <div class="fpl-name">${escapeHtml(player.name)}</div>
      <div class="fpl-secondary-stats">
        ${cells.map(([label, value]) => `<div><span>${value}</span>${label}</div>`).join('')}
      </div>
      ${bio ? `<div class="fpl-bio">“${escapeHtml(bio)}”</div>` : ''}
    </div>
  `;
}

const AWARDS = [
  { key: 'ballonDor',  title: "Ballon d'Or",           emoji: '🏆', unit: 'point' },
  { key: 'goldenBoot', title: 'Golden Boot',           emoji: '👟', unit: 'goal' },
  { key: 'playmaker',  title: 'Maestro Award',         emoji: '🎯', unit: 'assist' },
  { key: 'greatWall',  title: 'Great Wall Award',      emoji: '🧱', unit: 'Best Defender point' },
  { key: 'mvpHoarder', title: 'MVP Hoarder',           emoji: '🏅', unit: 'MVP' }
];

/* Cards the viewer has tapped open, as "year:awardKey" */
const revealed = new Set();

/* The Awards page keeps its own year and opens on last year. The admin list
   follows the season dropdown used everywhere else. */
const awardsPageYear = () => state.awardsPageSeason ?? currentYear() - 1;

function awardsPageSelectHtml(){
  const selected = awardsPageYear();
  const years = [...new Set([...seasonYears(), currentYear() - 1])].sort((a, b) => b - a);
  return `
    <label class="season-picker">Season
      <select id="awards-page-year">
        ${years.map(y => `<option value="${y}" ${y === selected ? 'selected' : ''}>${y}</option>`).join('')}
      </select>
    </label>
  `;
}

/* Awards for one year, empty if it has no matches */
function seasonAwards(year){
  return computeYearlyAwards().find(a => a.year === year) || {
    year, matches: [],
    ...Object.fromEntries(AWARDS.map(d => [d.key, { count: 0, ids: [], runnersUp: [] }]))
  };
}

/* null means nobody wins it. MVP Hoarder needs one outright leader. */
function winnerOf(data, key){
  const award = data[key];
  if(key === 'mvpHoarder') return award.ids.length === 1 ? award : null;
  return award.count > 0 ? award : null;
}

const noWinnerText = (key, award) => key === 'mvpHoarder' && award.ids.length > 1 ? 'No clear winner' : 'No winner yet';

const amount = (count, unit) => `${count} ${unit}${count === 1 ? '' : 's'}`;

function runnersUpHtml(places, unit){
  if(places.length === 0) return '';
  return `
    <div class="runners-up">
      <strong>Runners up:</strong>
      ${places.map(p => `<div>${p.ids.map(id => escapeHtml(nameOf(id))).join(', ')} · ${amount(p.count, unit)}</div>`).join('')}
    </div>
  `;
}

function awardTileHtml(def, data, stats){
  const heading = `<div class="award-emoji">${def.emoji}</div><div class="award-title display">${def.title}</div>`;
  if(!revealed.has(`${data.year}:${def.key}`)){
    return `<button type="button" class="award-tile award-hidden" data-reveal="${def.key}">${heading}<div class="award-note">Tap to reveal</div></button>`;
  }
  const award = winnerOf(data, def.key);
  const body = award
    ? `<div class="award-note">${award.count} ${def.unit}${award.count === 1 ? '' : 's'}</div>${award.ids.map(id => winnerCardHtml(id, stats[id])).join('')}${runnersUpHtml(award.runnersUp, def.unit)}`
    : `<div class="award-note">${noWinnerText(def.key, data[def.key])}</div>`;
  return `<div class="award-tile">${heading}${body}</div>`;
}

function awardsPageHtml(){
  if(!state.currentUser){
    return '<div class="empty-state"><span class="display">Sign in</span>Sign in to see the awards.</div>';
  }
  if(!canViewData()) return pendingApprovalHtml();

  const data = seasonAwards(awardsPageYear());
  const stats = computePlayerStats(data.matches);
  return `
    ${awardsPageSelectHtml()}
    <div class="award-grid">${AWARDS.map(def => awardTileHtml(def, data, stats)).join('')}</div>
  `;
}

function adminListHtml(){
  const data = seasonAwards(getAwardsYear());
  return seasonSelectHtml({ allTime: false }) + AWARDS.map(def => {
    const award = winnerOf(data, def.key);
    const result = award
      ? `<strong>${award.ids.map(id => escapeHtml(nameOf(id))).join(', ')}</strong> (${award.count} ${def.unit}${award.count === 1 ? '' : 's'})`
      : `<span style="color:rgba(22,24,28,0.4);">${noWinnerText(def.key, data[def.key])}</span>`;
    return `<div style="font-size:13px; margin-bottom:4px;">${def.emoji} ${def.title}: ${result}</div>`;
  }).join('');
}

export function renderYearlyAwards(){
  document.getElementById('awards-content').innerHTML = awardsPageHtml();
  document.getElementById('yearly-awards-content').innerHTML = state.isAdmin ? adminListHtml() : '';
}

export function initAwards(){
  document.getElementById('open-awards-btn').addEventListener('click', () => {
    revealed.clear(); // cards start face down on every visit
    state.awardsPageSeason = null; // and on last year
    renderYearlyAwards();
    switchPanel('awards');
    document.querySelector('nav').scrollIntoView(); // skip past the tall header
  });
  document.getElementById('awards-back-btn').addEventListener('click', () => switchPanel('squad'));

  document.getElementById('awards-content').addEventListener('change', (e) => {
    if(e.target.id !== 'awards-page-year') return;
    state.awardsPageSeason = Number(e.target.value);
    renderYearlyAwards();
  });

  document.getElementById('awards-content').addEventListener('click', (e) => {
    const tile = e.target.closest('[data-reveal]');
    if(!tile) return;
    const data = seasonAwards(awardsPageYear());
    const key = tile.getAttribute('data-reveal');
    revealed.add(`${data.year}:${key}`);
    renderYearlyAwards();
    if(winnerOf(data, key)) launchFireworks();
  });
}
