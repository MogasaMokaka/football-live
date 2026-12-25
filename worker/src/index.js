import { DurableObject, WorkerEntrypoint } from 'cloudflare:workers';
import { ALL_COMPS, LEAGUES, TABLE_COMPS } from './competitions.js';
import { isCpu, runBoard, runLate, runLeague, runSummary, runTable } from './core.js';
import { firstReport, resultsFeed, webhook } from './control.js';
import { dispatchDaily, healthReport, weeklyReport } from './ops.js';
import { flush } from './sender.js';
import { alert, flushUndelivered, meter, tellOnce } from './store.js';
import { isDry, tellOwner } from './telegram.js';
import { watch } from './watch.js';

const seconds = () => Math.floor(Date.now() / 1000);
const FAST = 30, SLOW = 60; // seconds between two checks: while a match is live, and otherwise
const nextCheck = (every) => (Math.floor(Date.now() / (every * 1000)) + 1) * every * 1000;
const LATE_CHECKS = [30 * 60, 2 * 3600]; // after full-time
const clock = (env) => env.CLOCK.get(env.CLOCK.idFromName('main'));
const io = { now: () => Date.now() / 1000, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };

// Reached only through the Worker's binding to itself. Every call is a separate run with its own CPU limit.
export class Runner extends WorkerEntrypoint {
  league(league, since) {
    const { SELF } = this.env;
    return runLeague(this.env, league, seconds(), { summary: (id) => SELF.summary(id), kick: (l) => this.env.SENDER.get(this.env.SENDER.idFromName(l)).kick(l), report: (id) => SELF.report(id) }, since);
  }
  summary(id) { return runSummary(this.env, id, seconds()); }
  async report(id) { await firstReport(this.env, id, await clock(this.env).usage(), seconds()); }
  late(id) { return runLate(this.env, id, seconds()); }
  table(league) { return runTable(this.env, league, seconds()); }
  board(clocks, before) { return runBoard(this.env, clocks, before, seconds()); }
  dispatch() { return dispatchDaily(this.env); }
  health(usage) { return healthReport(this.env, usage, seconds()); }
  weekly() { return weeklyReport(this.env, seconds()); }
  startClock(recheck) { return clock(this.env).start(recheck); }
}

// The timer: every 30 seconds while a match is live, every minute otherwise. At the half minute only leagues with a live
// match are run; everything else keeps its once-a-minute rhythm. The next alarm is set first, so a failed minute never stops the clock,
// and one alarm cannot overlap the next.
export class Clock extends DurableObject {
  // recheck: IDs of finished matches to look at once more for late corrections.
  async start(recheck = []) {
    const mon = (await this.ctx.storage.get('mon')) || {};
    await this.ctx.storage.put('mon', { ...mon, late: [...(mon.late || []), ...recheck.map((id) => [id, seconds(), 0])], wake: {}, tables: Object.fromEntries(TABLE_COMPS.map((l) => [l, [0]])) }); // also makes every competition look at the database again and checks every table
    const had = await this.ctx.storage.getAlarm();
    if (!had) await this.ctx.storage.setAlarm(nextCheck(SLOW));
    return { alreadyRunning: !!had, next: new Date(await this.ctx.storage.getAlarm()).toISOString() };
  }
  async usage() { return (await this.ctx.storage.get('usage')) || null; }
  async report() { const u = await this.usage(); return { ...u, every: (await this.ctx.storage.get('fast')) ? FAST : SLOW }; }
  async alarm() {
    const fast = !!(await this.ctx.storage.get('fast'));
    await this.ctx.storage.setAlarm(nextCheck(fast ? FAST : SLOW));
    try { await this.tick(); } catch (e) {
      console.error('tick failed:', e.message);
      // Reached when even the database is down, so the 30-minute rule is kept here instead.
      const last = (await this.ctx.storage.get('tickAlert')) || 0;
      if (isDry(this.env) || seconds() - last < 1800) return;
      await this.ctx.storage.put('tickAlert', seconds());
      await tellOwner(this.env, `⚠️ Football Live: a whole minute failed: ${String(e.message).slice(0, 300)}`);
    }
    // On its own, so it can never hold up or break the minute's matches.
    const minute = Math.floor(Date.now() / 60000);
    if (minute === this.minute) return;
    this.minute = minute;
    // Heartbeat once per minute (even when idle) so the backup GitHub workflow detects a dead Worker within 20 min.
    try { await this.env.DB.prepare("INSERT INTO settings (key, value) VALUES ('heartbeat', ?) ON CONFLICT (key) DO UPDATE SET value=excluded.value").bind(String(seconds())).run(); } catch (e) { console.error('heartbeat failed:', e.message); }
    try { await this.extras(seconds()); } catch (e) { console.error('extras failed:', e.message); }
  }
  // Every 15 minutes: start the daily posts on GitHub (its own timer is only the backup). At 07:30: the health report.
  async extras(now) {
    const x = (await this.ctx.storage.get('extras')) || {}, before = JSON.stringify(x);
    const slot = Math.floor(now / 900), day = Math.floor(now / 86400), { SELF } = this.env;
    if (this.env.GH_DISPATCH_TOKEN && !isDry(this.env) && x.slot !== slot) {
      const r = await SELF.dispatch().catch((e) => ({ ok: false, error: e.message }));
      x.tries = r.ok ? 0 : (x.tries || 0) + 1;
      // Two more tries in the next minutes, then the owner is told and the next quarter starts fresh.
      if (r.ok || r.final || x.tries >= 3) { x.slot = slot; x.tries = 0; if (!r.ok) await alert(this.env, 'general', `The daily posts could not be started. ${r.error}`, now); }
      await flushUndelivered(this.env, now).catch(() => {});
    }
    const since = now % 86400;
    if (!isDry(this.env) && x.health !== day && since >= 4.5 * 3600 && since < 9 * 3600) {
      const u = await this.usage(), prev = await this.ctx.storage.get('usage:prev'), want = new Date((day - 1) * 86400e3).toISOString().slice(0, 10);
      const r = await SELF.health([u, prev].find((y) => y?.day === want) || null).catch((e) => ({ ok: false, error: e.message }));
      if (r.usage) await this.record(r.usage.r, r.usage.w);
      if (r.ok) x.health = day; else await alert(this.env, 'general', `The health report failed: ${r.error}`, now);
    }
    // Monday ~07:45 EAT (04:45 UTC): weekly private summary.
    if (!isDry(this.env) && new Date(now * 1000).getUTCDay() === 1 && x.weekly !== day && since >= 4.75 * 3600 && since < 9 * 3600) {
      const r = await SELF.weekly().catch((e) => ({ ok: false, error: e.message }));
      if (r.usage) await this.record(r.usage.r, r.usage.w);
      if (r.ok) x.weekly = day; else await alert(this.env, 'general', `The weekly summary failed: ${r.error}`, now);
    }
    if (JSON.stringify(x) !== before) await this.ctx.storage.put('extras', x);
  }
  // Daily totals for /status. Cloudflare's limits reset at midnight UTC.
  async record(r, w, espn = {}, error = 0, cpu = 0, cut = 0) {
    const day = new Date().toISOString().slice(0, 10), old = await this.usage();
    const u = old?.day === day ? old : { day, r: 0, w: 0, espn: old?.espn };
    if (old && old !== u) {
      await this.ctx.storage.put('usage:prev', old); // kept for the health report
      await this.env.DB.prepare('INSERT INTO daily_usage (day, reads, writes, cpu, cut, peak_r, peak_w) VALUES (?,?,?,?,?,?,?) ON CONFLICT (day) DO UPDATE SET reads=excluded.reads, writes=excluded.writes, cpu=excluded.cpu, cut=excluded.cut, peak_r=excluded.peak_r, peak_w=excluded.peak_w')
        .bind(old.day, old.r || 0, old.w || 0, old.cpu || 0, old.cut || 0, old.peak?.r?.c || 0, old.peak?.w?.c || 0).run().catch(() => {});
    }
    // The busiest hour of the day for reads and writes.
    const h = new Date().getUTCHours(), hour = u.hour?.h === h ? { h, r: u.hour.r + r, w: u.hour.w + w } : { h, r, w };
    const peak = Object.fromEntries(['r', 'w'].map((k) => [k, hour[k] > (u.peak?.[k]?.c || 0) ? { h, c: hour[k] } : u.peak?.[k] || { h, c: 0 }]));
    const now = { hour, peak, cpu: (u.cpu || 0) + cpu, cut: (u.cut || 0) + cut, day, r: u.r + r, w: u.w + w, espn: { ...u.espn, ...espn }, told: u.told || '', errors: [...(old?.errors || []), ...(error ? [seconds()] : [])].slice(-20) };
    // Told once a day for each limit.
    const high = [['r', 'reads', 5e6], ['w', 'writes', 1e5]].filter(([k, , max]) => now[k] >= max * 0.7 && !now.told.includes(k));
    now.told += high.map(([k]) => k).join('');
    await this.ctx.storage.put('usage', now);
    for (const [k, name, max] of high) await alert(this.env, 'general', `D1 ${name} today are over 70% of the free limit: ${now[k].toLocaleString('en-US')} of ${max.toLocaleString('en-US')}. The limit resets at 03:00.`, seconds());
  }
  async tick() {
    // mon is everything the clock remembers: when each league is needed again (wake), which tables are due, the board
    // and what the alerts need. Leagues with nothing on are not run at all, so they cost no D1 reads.
    const mon = { wake: {}, state: {}, tables: Object.fromEntries(TABLE_COMPS.map((l) => [l, [0]])), board: {}, watch: {}, ...(await this.ctx.storage.get('mon')) };
    mon.on ??= {}; mon.late ??= []; mon.last ??= {}; // on: competitions with a live match; last: last tick time for fair rotation
    const now = seconds(), { SELF } = this.env, minute = Math.floor(now / 60), full = mon.minute !== minute;
    // Live competitions always run on every tick; remaining due ones rotate oldest-waiting first up to 12 total per tick.
    const allDue = ALL_COMPS.filter((l) => !(mon.wake[l] > now) && (full || mon.on[l]));
    const liveDue = allDue.filter((l) => mon.on[l]);
    const restDue = allDue.filter((l) => !mon.on[l]).sort((a, b) => (mon.last[a] || 0) - (mon.last[b] || 0) || (LEAGUES.includes(b) ? 1 : 0) - (LEAGUES.includes(a) ? 1 : 0));
    const due = [...liveDue, ...restDue.slice(0, Math.max(0, 12 - liveDue.length))];
    const table = full && TABLE_COMPS.find((l) => mon.tables[l]?.some((t) => t <= now)); // one table a minute
    const late = full && mon.late.find((x) => x[1] <= now); // one late check a minute
    if (!due.length && !table && !late && !mon.board.live) return;
    mon.minute = minute;
    for (const l of due) mon.last[l] = mon.seq = (mon.seq || 0) + 1;
    const runs = await Promise.allSettled(due.map((l) => SELF.league(l, mon.watch[l]?.live ? mon.watch[l].ok : 0)));
    let r = 0, w = 0, cpu = 0;
    const espn = {}, failed = [], clocks = {}, seen = {};
    const count = (u) => { r += u.r; w += u.w; };
    for (const [i, x] of runs.entries()) {
      const l = due[i];
      if (x.status === 'rejected') { failed.push([l, `run failed: ${x.reason?.message || x.reason}`]); if (isCpu(x.reason)) cpu++; delete mon.wake[l]; continue; }
      const v = (seen[l] = x.value);
      count(v.usage); cpu += v.cpu || 0;
      if (v.espn) espn[l] = v.espn;
      if (v.wake) mon.wake[l] = v.wake; else delete mon.wake[l];
      Object.assign(clocks, v.clocks);
      // Tables: before a match day starts, and twice after each full-time because ESPN needs a moment.
      if (TABLE_COMPS.includes(l)) {
        if (v.state === 'active' && mon.state[l] !== 'active') (mon.tables[l] ??= []).push(now);
        if (v.ended) (mon.tables[l] ??= []).push(now + 180, now + 900);
      }
      if (v.state !== 'error') mon.state[l] = v.state;
      if (v.state !== 'error' || v.live) { if (v.live) mon.on[l] = 1; else delete mon.on[l]; }
      if (v.scored) mon.board.goal = 1;
      for (const id of v.over || []) mon.late.push(...LATE_CHECKS.map((s) => [id, now + s, 0]));
    }
    const fast = Object.keys(mon.on).length > 0;
    if (fast !== !!(await this.ctx.storage.get('fast'))) {
      await this.ctx.storage.put('fast', fast);
      if (fast) await this.ctx.storage.setAlarm?.(nextCheck(FAST)); // the next check was planned a minute ahead
    }
    if (late) {
      mon.late = mon.late.filter((x) => x !== late);
      try {
        const r = await SELF.late(late[0]); count(r.usage);
        if (r.queued) await this.kick(r.bot || r.league);
        if (r.general) await this.kick('general');
      } catch (e) {
        if (late[2] < 3) mon.late.push([late[0], now + 600, late[2] + 1]); // ESPN failed: three more tries
        if (isCpu(e)) cpu++;
        if (!/^ESPN/.test(e.message)) failed.push(['general', `late check ${late[0]}: ${e.message}`]);
      }
    }
    if (table) {
      mon.tables[table] = mon.tables[table].filter((t) => t > now);
      try { const t = await SELF.table(table); count(t.usage); if (t.queued) await this.kick(t.bot || table); } catch (e) {
        mon.tables[table].push(now + 600); if (isCpu(e)) cpu++;
        if (!/^ESPN/.test(e.message)) failed.push([table, `table: ${e.message}`]);
      }
    }
    const live = Object.values(seen).some((v) => v.live);
    // Every 5 minutes, and right after a goal, but never twice within 30 seconds.
    if ((live || mon.board.live) && now - (mon.board.at || 0) >= (mon.board.goal ? 28 : 290)) {
      try {
        const b = await SELF.board(clocks, mon.board.hash);
        count(b.usage);
        mon.board = { live: b.live, hash: b.hash, at: now };
        if (b.queued) await this.kick('general');
      } catch (e) { failed.push(['general', `scores board: ${e.message}`]); if (isCpu(e)) cpu++; }
    }
    const usage = await this.usage();
    const alerts = [...failed, ...watch(mon.watch, seen, now, (usage?.errors || []).concat(failed.map(() => now)))];
    await this.ctx.storage.put('mon', mon);
    await this.record(r, w, espn, failed.length, cpu);
    for (const [l, text, once] of alerts) await (once ? tellOnce(this.env, l, once, text, seconds()) : alert(this.env, l, text, seconds()));
  }
  kick(who) { return this.env.SENDER.get(this.env.SENDER.idFromName(who)).kick(who); }
}

// One per league. Sends that league's queue a few messages at a time; each alarm is a fresh run.
// Alarms of one Sender never overlap, so a bot's messages always go out in order.
export class Sender extends DurableObject {
  async kick(league) {
    if (!(await this.ctx.storage.get('league'))) await this.ctx.storage.put('league', league);
    const at = await this.ctx.storage.getAlarm();
    if (!at || at > Date.now()) await this.ctx.storage.setAlarm(Date.now());
  }
  async alarm() {
    const league = await this.ctx.storage.get('league'), env = meter(this.env);
    // Still marked busy means the previous run was killed before it could finish.
    const cut = (await this.ctx.storage.get('busy')) ? 1 : 0;
    await this.ctx.storage.put('busy', 1);
    let next = 60; // after an unexpected problem, look again in a minute
    let failed = 0;
    try { next = await flush(env, league, io); } catch (e) { failed = 1; await alert(env, league, `sending: ${e.message}`, seconds()); }
    if (next !== null && !(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + next * 1000);
    await clock(this.env).record(env.usage.r, env.usage.w, {}, failed, 0, cut);
    await this.ctx.storage.delete('busy');
  }
}

export default {
  async fetch(req, rawEnv, ctx) {
    const env = meter(rawEnv);
    const res = new URL(req.url).pathname === '/results' ? await resultsFeed(req, env) : await webhook(req, env, () => clock(env).report(), seconds());
    if (env.usage.w || env.usage.r > 1) ctx.waitUntil(clock(env).record(env.usage.r, env.usage.w));
    return res;
  },
};
