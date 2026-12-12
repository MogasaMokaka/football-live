import { DurableObject, WorkerEntrypoint } from 'cloudflare:workers';
import { LEAGUES, runLeague, runSummary } from './core.js';
import { alert } from './store.js';

const seconds = () => Math.floor(Date.now() / 1000);
const nextMinute = () => (Math.floor(Date.now() / 60000) + 1) * 60000;

// Reached only through the Worker's binding to itself. Every call is a separate run with its own CPU limit.
export class Runner extends WorkerEntrypoint {
  league(league) { return runLeague(this.env, league, seconds(), (id) => this.env.SELF.summary(id)); }
  summary(id) { return runSummary(this.env, id, seconds()); }
  startClock() { return this.env.CLOCK.get(this.env.CLOCK.idFromName('main')).start(); }
}

async function tick(env) {
  const runs = await Promise.allSettled(LEAGUES.map((l) => env.SELF.league(l)));
  for (const [i, r] of runs.entries()) if (r.status === 'rejected') await alert(env, LEAGUES[i], `run failed: ${r.reason?.message || r.reason}`, seconds());
}

// One-per-minute timer. The next alarm is set first, so a failed minute never stops the clock,
// and one alarm cannot overlap the next.
export class Clock extends DurableObject {
  async start() {
    const had = await this.ctx.storage.getAlarm();
    if (!had) await this.ctx.storage.setAlarm(nextMinute());
    return { alreadyRunning: !!had, next: new Date(await this.ctx.storage.getAlarm()).toISOString() };
  }
  async alarm() {
    await this.ctx.storage.setAlarm(nextMinute());
    try { await tick(this.env); } catch (e) { console.error('tick failed:', e.message); }
  }
}

export default { fetch: () => new Response('Not found', { status: 404 }) };
