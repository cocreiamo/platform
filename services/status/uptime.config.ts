// Our configuration of UptimeFlare. build.ts puts it in the place of theirs, in a copy of upstream/, with sites.json
// beside it: the sites are listed by the repository that publishes the page, the rest is here.
import type { Env as Theirs } from './worker/src'
import sites from './sites.json'
import { MaintenanceConfig, MonitorTarget, PageConfig, WorkerConfig } from './types/config'

// The secret is ours, so it is declared here and their code stays as they wrote it. It is read from the Secrets
// Store of the account at each alert: publish.ts names it for the Worker.
type Env = Theirs & { ALERT_ADDRESS?: { get(): Promise<string> } }

const SECONDS_DOWN_BEFORE_ALERT = 120

// The address alerts are sent to holds its key, so it is a secret
// and not part of this file: that is why the callbacks send the alerts, not `notification`.
const sendAlert = async (env: Env, text: string) => {
  const address = await env.ALERT_ADDRESS?.get()
  if (!address) return console.log('The address of the alerts is not in the Secrets Store: no alert sent')
  const answer = await fetch(address, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify({ text }),
  })
  console.log(`The alert was answered with ${answer.status}`)
}

const site = ({ id, name, url }: { id: string; name: string; url: string }) => ({
  id,
  name,
  method: 'GET',
  target: url,
  statusPageLink: url,
  expectedCodes: [200],
  // A page cut short by an error also answers 200.
  responseKeyword: '</html>',
  timeout: 10000,
  headers: { 'User-Agent': 'UptimeFlare' },
})

const pageConfig: PageConfig = {
  title: 'Cocreiamo status',
  links: [{ link: 'https://cocreiamo.com', label: 'cocreiamo.com' }],
}

const workerConfig: WorkerConfig = {
  monitors: sites.map(site),
  callbacks: {
    // Runs at every check, once a minute, while the site is down: one alert, in the minute the limit is passed.
    onIncident: async (env, monitor: MonitorTarget, start, now, reason) => {
      const down = now - start
      if (down < SECONDS_DOWN_BEFORE_ALERT - 30 || down >= SECONDS_DOWN_BEFORE_ALERT + 30) return
      await sendAlert(env, `🔴 ${monitor.name} is down: ${reason}\nhttps://status.cocreiamo.com`)
    },
    onStatusChange: async (env, monitor: MonitorTarget, isUp, start, now) => {
      if (!isUp || now - start < SECONDS_DOWN_BEFORE_ALERT - 30) return
      await sendAlert(
        env,
        `🟢 ${monitor.name} is up again after ${Math.round((now - start) / 60)} minutes`
      )
    },
  },
}

const maintenances: MaintenanceConfig[] = []

export { maintenances, pageConfig, workerConfig }
