import { DurableObject, WorkerEntrypoint } from 'cloudflare:workers';
import { LEAGUES, runLeague, runSummary } from './core.js';
import { firstReport, webhook } from './control.js';
import { flush } from './sender.js';
import { alert, meter } from './store.js';
import { isDry, tellOwner } from './telegram.js';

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
  startClock() { return clock(this.env).start(); }
}

// One-per-minute timer. The next alarm is set first, so a failed minute never stops the clock,
// and one alarm cannot overlap the next.
export class Clock extends DurableObject {
  async start() {
    await this.ctx.storage.delete('wake'); // also makes every league look at the database again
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
  async record(r, w, espn = {}) {
    const day = new Date().toISOString().slice(0, 10), old = await this.usage();
    const u = old?.day === day ? old : { day, r: 0, w: 0, espn: old?.espn };
    await this.ctx.storage.put('usage', { day, r: u.r + r, w: u.w + w, espn: { ...u.espn, ...espn } });
  }
  async tick() {
    // Leagues with nothing on are not run at all: their next start time is remembered here, so they cost no D1 reads.
    const wake = (await this.ctx.storage.get('wake')) || {}, now = seconds();
    const due = LEAGUES.filter((l) => !(wake[l] > now));
    if (!due.length) return;
    const runs = await Promise.allSettled(due.map((l) => this.env.SELF.league(l)));
    let r = 0, w = 0;
    const espn = {}, failed = [];
    for (const [i, x] of runs.entries()) {
      if (x.status === 'rejected') { failed.push([due[i], x.reason]); delete wake[due[i]]; continue; }
      r += x.value.usage.r; w += x.value.usage.w;
      if (x.value.espn) espn[due[i]] = x.value.espn;
      if (x.value.wake) wake[due[i]] = x.value.wake; else delete wake[due[i]];
    }
    await this.ctx.storage.put('wake', wake);
    await this.record(r, w, espn);
    for (const [l, e] of failed) await alert(this.env, l, `run failed: ${e?.message || e}`, seconds());
  }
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
    try { next = await flush(env, league, io); } catch (e) { await alert(env, league, `sending: ${e.message}`, seconds()); }
    if (next !== null && !(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + next * 1000);
    await clock(this.env).record(env.usage.r, env.usage.w);
  }
}

export default { fetch: (req, env) => webhook(req, env, () => clock(env).usage(), seconds()) };
