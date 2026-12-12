import { DurableObject, WorkerEntrypoint } from 'cloudflare:workers';
import { LEAGUES, runBoard, runLeague, runSummary, runTable } from './core.js';
import { firstReport, resultsFeed, webhook } from './control.js';
import { flush } from './sender.js';
import { alert, meter } from './store.js';
import { isDry, tellOwner } from './telegram.js';
import { watch } from './watch.js';

const seconds = () => Math.floor(Date.now() / 1000);
const nextMinute = () => (Math.floor(Date.now() / 60000) + 1) * 60000;
const clock = (env) => env.CLOCK.get(env.CLOCK.idFromName('main'));
const io = { now: () => Date.now() / 1000, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };

// Reached only through the Worker's binding to itself. Every call is a separate run with its own CPU limit.
export class Runner extends WorkerEntrypoint {
  league(league) {
    const { SELF } = this.env;
    return runLeague(this.env, league, seconds(), { summary: (id) => SELF.summary(id), kick: (l) => this.env.SENDER.get(this.env.SENDER.idFromName(l)).kick(l), report: (id) => SELF.report(id) });
  }
  summary(id) { return runSummary(this.env, id, seconds()); }
  async report(id) { await firstReport(this.env, id, await clock(this.env).usage(), seconds()); }
  table(league) { return runTable(this.env, league, seconds()); }
  board(clocks, before) { return runBoard(this.env, clocks, before, seconds()); }
  startClock() { return clock(this.env).start(); }
}

// One-per-minute timer. The next alarm is set first, so a failed minute never stops the clock,
// and one alarm cannot overlap the next.
export class Clock extends DurableObject {
  async start() {
    const mon = (await this.ctx.storage.get('mon')) || {};
    await this.ctx.storage.put('mon', { ...mon, wake: {}, tables: Object.fromEntries(LEAGUES.map((l) => [l, [0]])) }); // also makes every league look at the database again and checks every table
    const had = await this.ctx.storage.getAlarm();
    if (!had) await this.ctx.storage.setAlarm(nextMinute());
    return { alreadyRunning: !!had, next: new Date(await this.ctx.storage.getAlarm()).toISOString() };
  }
  async usage() { return (await this.ctx.storage.get('usage')) || null; }
  async alarm() {
    await this.ctx.storage.setAlarm(nextMinute());
    try { await this.tick(); } catch (e) {
      console.error('tick failed:', e.message);
      // Reached when even the database is down, so the 30-minute rule is kept here instead.
      const last = (await this.ctx.storage.get('tickAlert')) || 0;
      if (isDry(this.env) || seconds() - last < 1800) return;
      await this.ctx.storage.put('tickAlert', seconds());
      await tellOwner(this.env, `⚠️ Football Live: a whole minute failed: ${String(e.message).slice(0, 300)}`);
    }
  }
  // Daily totals for /status. Cloudflare's limits reset at midnight UTC.
  async record(r, w, espn = {}, error = 0) {
    const day = new Date().toISOString().slice(0, 10), old = await this.usage();
    const u = old?.day === day ? old : { day, r: 0, w: 0, espn: old?.espn };
    const now = { day, r: u.r + r, w: u.w + w, espn: { ...u.espn, ...espn }, told: u.told || '', errors: [...(old?.errors || []), ...(error ? [seconds()] : [])].slice(-20) };
    // Told once a day for each limit.
    const high = [['r', 'reads', 5e6], ['w', 'writes', 1e5]].filter(([k, , max]) => now[k] >= max * 0.7 && !now.told.includes(k));
    now.told += high.map(([k]) => k).join('');
    await this.ctx.storage.put('usage', now);
    for (const [k, name, max] of high) await alert(this.env, 'general', `D1 ${name} today are over 70% of the free limit: ${now[k].toLocaleString('en-US')} of ${max.toLocaleString('en-US')}. The limit resets at 03:00.`, seconds());
  }
  async tick() {
    // mon is everything the clock remembers: when each league is needed again (wake), which tables are due, the board
    // and what the alerts need. Leagues with nothing on are not run at all, so they cost no D1 reads.
    const mon = { wake: {}, state: {}, tables: Object.fromEntries(LEAGUES.map((l) => [l, [0]])), board: {}, watch: {}, ...(await this.ctx.storage.get('mon')) };
    const now = seconds(), { SELF } = this.env;
    const due = LEAGUES.filter((l) => !(mon.wake[l] > now));
    const table = LEAGUES.find((l) => mon.tables[l]?.some((t) => t <= now)); // one table a minute
    if (!due.length && !table && !mon.board.live) return;
    const runs = await Promise.allSettled(due.map((l) => SELF.league(l)));
    let r = 0, w = 0;
    const espn = {}, failed = [], clocks = {}, seen = {};
    const count = (u) => { r += u.r; w += u.w; };
    for (const [i, x] of runs.entries()) {
      const l = due[i];
      if (x.status === 'rejected') { failed.push([l, `run failed: ${x.reason?.message || x.reason}`]); delete mon.wake[l]; continue; }
      const v = (seen[l] = x.value);
      count(v.usage);
      if (v.espn) espn[l] = v.espn;
      if (v.wake) mon.wake[l] = v.wake; else delete mon.wake[l];
      Object.assign(clocks, v.clocks);
      // Tables: before a match day starts, and twice after each full-time because ESPN needs a moment.
      if (v.state === 'active' && mon.state[l] !== 'active') (mon.tables[l] ??= []).push(now);
      if (v.ended) (mon.tables[l] ??= []).push(now + 180, now + 900);
      if (v.state !== 'error') mon.state[l] = v.state;
    }
    if (table) {
      mon.tables[table] = mon.tables[table].filter((t) => t > now);
      try { const t = await SELF.table(table); count(t.usage); if (t.queued) await this.kick(table); } catch (e) {
        mon.tables[table].push(now + 600);
        if (!/^ESPN/.test(e.message)) failed.push([table, `table: ${e.message}`]);
      }
    }
    const live = Object.values(seen).some((v) => v.live);
    if ((live || mon.board.live) && now - (mon.board.at || 0) >= 290) {
      try {
        const b = await SELF.board(clocks, mon.board.hash);
        count(b.usage);
        mon.board = { live: b.live, hash: b.hash, at: now };
        if (b.queued) await this.kick('general');
      } catch (e) { failed.push(['general', `scores board: ${e.message}`]); }
    }
    const usage = await this.usage();
    const alerts = [...failed, ...watch(mon.watch, seen, now, (usage?.errors || []).concat(failed.map(() => now)))];
    await this.ctx.storage.put('mon', mon);
    await this.record(r, w, espn, failed.length);
    for (const [l, text] of alerts) await alert(this.env, l, text, seconds());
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
    let next = 60; // after an unexpected problem, look again in a minute
    let failed = 0;
    try { next = await flush(env, league, io); } catch (e) { failed = 1; await alert(env, league, `sending: ${e.message}`, seconds()); }
    if (next !== null && !(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + next * 1000);
    await clock(this.env).record(env.usage.r, env.usage.w, {}, failed);
  }
}

export default {
  async fetch(req, rawEnv, ctx) {
    const env = meter(rawEnv);
    const res = new URL(req.url).pathname === '/results' ? await resultsFeed(req, env) : await webhook(req, env, () => clock(env).usage(), seconds());
    if (env.usage.r) ctx.waitUntil(clock(env).record(env.usage.r, env.usage.w));
    return res;
  },
};
