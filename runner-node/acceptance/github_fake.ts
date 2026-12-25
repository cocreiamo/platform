// A fake of GitHub, for GARM in scale set mode. It is the written contract of how we believe GitHub behaves.
//
// It answers exactly the calls that GARM v0.2.2 makes to register an organization and a scale set, to listen for
// jobs, to make a just-in-time runner and to remove one that is left behind. Each call is in CONTRACT below with
// the belief behind it and where the belief was read. A call that is not in CONTRACT is answered 404 and kept in
// `unknown`: the acceptance test fails on it, because GARM then does something that this contract does not describe.
//
// Where it stops, on purpose. The runner agent in the job VM talks to the Actions service with a protocol that
// GitHub does not publish. This fake does not speak it, and a guess would prove nothing. So the just-in-time
// configuration that the fake returns is invented: the agent starts, and cannot open a session. What the fake proves
// ends at "GARM asks the provider for a VM, the VM appears, and it disappears when the job is over". That a real job
// runs is proven by the canary workflow, on the real GitHub.
//
// What it cannot check: the permissions of the GitHub App, the plan of the organization, and whether a runner group
// exists. Those are of the real GitHub alone.
//
// Only what Node brings, so that it runs on a node that has nothing else.
import { createVerify, randomUUID } from "node:crypto";
import { type IncomingMessage, type Server, type ServerResponse, createServer } from "node:http";
import type { AddressInfo } from "node:net";

// How long the queue holds a poll that has no message. GitHub holds about 50 seconds (actions/scaleset README:
// "above the ~50 second hold"). The fake holds less, so that a test is not slow; the client cannot tell.
const HOLD_SECONDS = 5;

type Who = "app" | "installation" | "registration" | "admin" | "queue";
type Call = { method: string; path: RegExp; who: Who; belief: string };
type Json = Record<string, any>;
type Reply = [status: number, body: Json | Json[] | null];

const base = "/_services/actions/_apis";

// Each call that the fake answers: method, path, who may call it, and the belief with its source.
// GARM: https://github.com/cloudbase/garm/tree/v0.2.2/util/github/scalesets (the file is named in each line).
// SCALESET: https://github.com/actions/scaleset/blob/v0.5.0/README.md
// REST: https://docs.github.com/en/rest
const CONTRACT = {
    accessToken: { method: "POST", path: /^\/api\/v3\/app\/installations\/(?<installation>\d+)\/access_tokens$/, who: "app",
        belief: "An App signs a JWT with its private key and gets a token of one installation that ends in one hour. REST, Apps: 'Create an installation access token for an app'. On a server that is not github.com the API is under /api/v3: GARM's `github endpoint create --api-base-url`." },
    rateLimit: { method: "GET", path: /^\/api\/v3\/rate_limit$/, who: "installation",
        belief: "REST: 'Get rate limit status for the authenticated user'. GARM reads it for every credential (doc/credentials.md, 'Rate limit usage reservation')." },
    downloads: { method: "GET", path: /^\/api\/v3\/orgs\/(?<org>[\w.-]+)\/actions\/runners\/downloads$/, who: "installation",
        belief: "REST, Self-hosted runners: 'List runner applications for an organization': one entry per system, with `filename` and `download_url`. GARM gives it to the VM, which downloads the agent only when the image has not that version already (garm-provider-common, the install template: /opt/cache/actions-runner/<version>)." },
    runners: { method: "GET", path: /^\/api\/v3\/orgs\/(?<org>[\w.-]+)\/actions\/runners$/, who: "installation",
        belief: "REST, Self-hosted runners: 'List self-hosted runners for an organization'. GARM compares it with its own list." },
    runnerGroups: { method: "GET", path: /^\/api\/v3\/orgs\/(?<org>[\w.-]+)\/actions\/runner-groups$/, who: "installation",
        belief: "REST, Self-hosted runner groups: 'List self-hosted runner groups for an organization'. GARM finds the number of the group that a scale set names (util/github/client.go: getOrganizationRunnerGroupIDByName). A group that is not there is an error, at the registration: the group is made first." },
    registrationToken: { method: "POST", path: /^\/api\/v3\/orgs\/(?<org>[\w.-]+)\/actions\/runners\/registration-token$/, who: "installation",
        belief: "REST, Self-hosted runners: 'Create a registration token for an organization': it ends in one hour. It needs the organization permission 'Self-hosted runners: write'. GARM token.go: CreateEntityRegistrationToken." },
    runnerRegistration: { method: "POST", path: /^\/api\/v3\/actions\/runner-registration$/, who: "registration",
        belief: "The registration token is exchanged for the address of the Actions service of the organization and a token for it. The call is on the API address (api.github.com, or /api/v3 elsewhere). Not in the REST reference: read in GARM token.go (getActionServiceInfo: 'Authorization: RemoteAuth <token>', body {url, runner_event: register}) and SCALESET: 'The client automatically exchanges credentials for a registration token + admin token'." },
    groupByName: { method: "GET", path: /^\/_services\/actions\/_apis\/runtime\/runnergroups\/?$/, who: "admin",
        belief: "A runner group is found by its name (?groupName=). GARM scalesets.go: GetRunnerGroupByName. Docs, runner scale sets: 'runner scale sets can belong to only one runner group at a time'." },
    listScaleSets: { method: "GET", path: /^\/_services\/actions\/_apis\/runtime\/runnerscalesets$/, who: "admin",
        belief: "Scale sets are listed, or found by ?runnerGroupId=&name=. GARM scalesets.go." },
    createScaleSet: { method: "POST", path: /^\/_services\/actions\/_apis\/runtime\/runnerscalesets$/, who: "admin",
        belief: "A scale set is created with a name that is unique in its runner group. GARM scalesets.go: CreateRunnerScaleSet. SCALESET: 'Create a Runner Scale Set with a name'." },
    getScaleSet: { method: "GET", path: /^\/_services\/actions\/_apis\/runtime\/runnerscalesets\/(?<set>\d+)$/, who: "admin",
        belief: "GARM scalesets.go: GetRunnerScaleSetByID." },
    updateScaleSet: { method: "PATCH", path: /^\/_services\/actions\/_apis\/runtime\/runnerscalesets\/(?<set>\d+)$/, who: "admin",
        belief: "GARM scalesets.go: UpdateRunnerScaleSet." },
    deleteScaleSet: { method: "DELETE", path: /^\/_services\/actions\/_apis\/runtime\/runnerscalesets\/(?<set>\d+)$/, who: "admin",
        belief: "GARM scalesets.go: DeleteRunnerScaleSet expects 204." },
    createSession: { method: "POST", path: /^\/_services\/actions\/_apis\/runtime\/runnerscalesets\/(?<set>\d+)\/sessions$/, who: "admin",
        belief: "One listener at a time opens a session, and gets the address of the queue and a token for it. GARM message_sessions.go: CreateMessageSession. SCALESET: 'Start a message session and poll for scaling events'." },
    refreshSession: { method: "PATCH", path: /^\/_services\/actions\/_apis\/runtime\/runnerscalesets\/(?<set>\d+)\/sessions\/(?<session>[\w-]+)$/, who: "admin",
        belief: "The token of the queue is refreshed before it ends. GARM message_sessions.go: Refresh." },
    deleteSession: { method: "DELETE", path: /^\/_services\/actions\/_apis\/runtime\/runnerscalesets\/(?<set>\d+)\/sessions\/(?<session>[\w-]+)$/, who: "admin",
        belief: "GARM message_sessions.go: DeleteMessageSession." },
    jitConfig: { method: "POST", path: /^\/_services\/actions\/_apis\/runtime\/runnerscalesets\/(?<set>\d+)\/generatejitconfig$/, who: "admin",
        belief: "A runner that takes one job is made by name: the answer holds the runner and its configuration, encoded. GARM runners.go: GenerateJitRunnerConfig. SCALESET: 'Call GenerateJitRunnerConfig to get a JIT config for a new runner'. Docs, secure use: 'These self-hosted runners perform at most one job before being automatically removed'." },
    acquireJobs: { method: "POST", path: /^\/_services\/actions\/_apis\/runtime\/runnerscalesets\/(?<set>\d+)\/acquirejobs$/, who: "admin",
        belief: "GARM jobs.go: AcquireJobs, for jobs that a message calls available." },
    listAgents: { method: "GET", path: /^\/_services\/actions\/_apis\/distributedtask\/pools\/0\/agents$/, who: "admin",
        belief: "The runners of the organization, or one by ?agentName=. GARM runners.go: ListAllRunners, GetRunnerByName." },
    getAgent: { method: "GET", path: /^\/_services\/actions\/_apis\/distributedtask\/pools\/0\/agents\/(?<runner>\d+)$/, who: "admin",
        belief: "GARM runners.go: GetRunner." },
    deleteAgent: { method: "DELETE", path: /^\/_services\/actions\/_apis\/distributedtask\/pools\/0\/agents\/(?<runner>\d+)$/, who: "admin",
        belief: "GARM runners.go: RemoveRunner. GARM removes the runner at GitHub before it deletes the VM." },
    poll: { method: "GET", path: /^\/_queue\/(?<set>\d+)\/(?<session>[\w-]+)$/, who: "queue",
        belief: "A long poll: 200 with one message, or 202 with nothing after the hold. The client sends X-ScaleSetMaxCapacity. Each message carries `statistics`, and SCALESET says to scale on 'statistics.TotalAssignedJobs', not on the job messages. GARM message_sessions.go: GetMessage." },
    acknowledge: { method: "DELETE", path: /^\/_queue\/(?<set>\d+)\/(?<session>[\w-]+)\/(?<message>\d+)$/, who: "queue",
        belief: "A message is acknowledged by deleting it. GARM message_sessions.go: DeleteMessage." },
} satisfies Record<string, Call>;

type Name = keyof typeof CONTRACT;

const b64url = (data: string | Buffer): string => Buffer.from(data).toString("base64url");
const iso = (secondsFromNow: number): string => new Date(Date.now() + secondsFromNow * 1000).toISOString().replace(/\.\d+Z$/, "Z");

/** A token in the form of a JWT. GARM reads the expiry of the tokens of the Actions service without verifying them
 *  (params/github.go: "We can't verify its signature. We do need the expiration date"). */
function unsignedJwt(subject: string, seconds: number): string {
    return [b64url(JSON.stringify({ alg: "none", typ: "JWT" })), b64url(JSON.stringify({ sub: subject, exp: Math.floor(Date.now() / 1000) + seconds, jti: randomUUID() })), b64url("fake")].join(".");
}

/** The state of the fake GitHub, and the three things a test tells it: a job is assigned, a runner took it, it is over. */
export class GitHubFake {
    readonly calls: string[] = [];
    readonly unknown: string[] = [];
    readonly refused: string[] = [];
    private readonly runnerGroups: Map<number, string>;
    private readonly installationTokens = new Set<string>();
    private readonly registrationTokens = new Set<string>();
    private readonly adminTokens = new Set<string>();
    private readonly scaleSets = new Map<number, Json>();
    private readonly sessions = new Map<string, Json>();
    private readonly runners = new Map<number, Json>();
    private messages: Json[] = [];
    private waiting: (() => void)[] = [];
    private assigned = 0;
    private nextId = 1;
    private server: Server | undefined;
    private address = "";
    private readonly appId: number;
    private readonly installationId: number;
    private readonly organization: string;
    private readonly appPublicKeyPem: string;
    private readonly runnerVersion: string;

    constructor(settings: { appId: number; installationId: number; organization: string; appPublicKeyPem: string; runnerGroup: string; runnerVersion: string }) {
        this.appId = settings.appId;
        this.installationId = settings.installationId;
        this.organization = settings.organization;
        this.appPublicKeyPem = settings.appPublicKeyPem;
        this.runnerVersion = settings.runnerVersion;
        this.runnerGroups = new Map([[1, "Default"], [2, settings.runnerGroup]]);
    }

    // --- what a test does ------------------------------------------------------------------------------------

    /** Listens on the loopback, on a free port, and gives its address. */
    async start(): Promise<string> {
        this.server = createServer((request, response) => void this.handle(request, response));
        await new Promise<void>((resolve) => this.server!.listen(0, "127.0.0.1", resolve));
        this.address = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
        return this.address;
    }

    async stop(): Promise<void> {
        this.server?.closeAllConnections();
        await new Promise<void>((resolve) => (this.server ? this.server.close(() => resolve()) : resolve()));
    }

    /** GitHub assigns a job to the scale set: one more runner is needed. */
    assignJob(): number {
        const request = this.id();
        this.assigned += 1;
        this.message([{ messageType: "JobAssigned", runnerRequestId: request, jobId: `job-${request}`, ownerName: this.organization, repositoryName: "example-repository",
            jobDisplayName: "acceptance", eventName: "push", queueTime: iso(0), scaleSetAssignTime: iso(0) }]);
        return request;
    }

    /**
     * A runner of the scale set took the job: GitHub says which. The job stays assigned until it is over.
     *
     * GitHub chooses the runner, among those that wait; here the test does, in its place. GARM v0.2.2 then knows
     * that the runner is busy (workers/scaleset/scaleset_helper.go, HandleJobsStarted), and no longer counts it
     * among those it may take away to keep fewer ready (scaleset.go, handleScaleDown: "Active and terminated runners
     * are not removable capacity at all").
     */
    startJob(request: number, runnerName: string): void {
        const runner = [...this.runners.values()].find((each) => each.name === runnerName);
        if (!runner) throw new Error(`the fake GitHub has no runner ${runnerName}`);
        runner.busy = true;
        this.message([{ messageType: "JobStarted", runnerRequestId: request, jobId: `job-${request}`, ownerName: this.organization, repositoryName: "example-repository",
            jobDisplayName: "acceptance", eventName: "push", runnerAssignTime: iso(0), runnerName, runnerId: runner.id }]);
    }

    /**
     * The job is over: GitHub says which runner ran it, and one runner fewer is needed.
     *
     * A belief, not something GARM asks for: GitHub itself forgets a runner made with a just-in-time configuration
     * when its one job is over (Actions documentation, "ephemeral runners"). GARM v0.2.2 counts on it: at this
     * message it only destroys the VM (workers/scaleset/scaleset_helper.go, HandleJobsCompleted).
     */
    completeJob(request: number, runnerName: string): void {
        const runner = [...this.runners.values()].find((each) => each.name === runnerName);
        this.assigned -= 1;
        if (runner) this.runners.delete(runner.id);
        this.message([{ messageType: "JobCompleted", runnerRequestId: request, jobId: `job-${request}`, ownerName: this.organization, repositoryName: "example-repository",
            jobDisplayName: "acceptance", eventName: "push", result: "succeeded", finishTime: iso(0), runnerName, runnerId: runner ? runner.id : 0 }]);
    }

    runnerNames(): string[] {
        return [...this.runners.values()].map((each) => each.name);
    }

    // --- the state -------------------------------------------------------------------------------------------

    private id(): number {
        this.nextId += 1;
        return this.nextId;
    }

    private statistics(): Json {
        return { totalAvailableJobs: 0, totalAcquiredJobs: 0, totalAssignedJobs: this.assigned, totalRunningJobs: 0, totalRegisteredRunners: this.runners.size, totalBusyRunners: 0, totalIdleRunners: this.runners.size };
    }

    private message(jobs: Json[]): void {
        this.messages.push({ messageId: this.id(), messageType: "RunnerScaleSetJobMessages", body: JSON.stringify(jobs), statistics: this.statistics() });
        for (const wake of this.waiting.splice(0)) wake();
    }

    private scaleSet(scaleSet: Json): Json {
        return { ...scaleSet, statistics: this.statistics() };
    }

    private session(session: Json): Json {
        session.messageQueueAccessToken = unsignedJwt("queue", 3600);
        return { ...session, runnerScaleSet: this.scaleSet(this.scaleSets.get(session.set)!), statistics: this.statistics() };
    }

    // --- who is calling --------------------------------------------------------------------------------------

    /** GitHub accepts a JWT that the private key of the App signed (RS256), whose issuer is the App. REST,
     *  "Generating a JSON Web Token (JWT) for a GitHub App". */
    private appJwtIsOurs(token: string): boolean {
        try {
            const [header, claims, signature] = token.split(".");
            const read = JSON.parse(Buffer.from(claims!, "base64url").toString()) as { iss?: unknown; exp?: number };
            if (String(read.iss) !== String(this.appId) || (read.exp ?? 0) < Date.now() / 1000) return false;
            return createVerify("RSA-SHA256").update(`${header}.${claims}`).verify(this.appPublicKeyPem, Buffer.from(signature!, "base64url"));
        } catch {
            return false;
        }
    }

    private allowed(who: Who, authorization: string): boolean {
        const [scheme = "", token = ""] = authorization.split(" ");
        if (who === "app") return scheme === "Bearer" && this.appJwtIsOurs(token);
        if (who === "installation") return ["bearer", "token"].includes(scheme.toLowerCase()) && this.installationTokens.has(token);
        if (who === "registration") return scheme === "RemoteAuth" && this.registrationTokens.has(token);
        if (who === "admin") return scheme === "Bearer" && this.adminTokens.has(token);
        return scheme === "Bearer" && [...this.sessions.values()].some((each) => each.messageQueueAccessToken === token);
    }

    // --- the calls -------------------------------------------------------------------------------------------

    private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
        const url = new URL(request.url ?? "/", this.address);
        const pieces: Buffer[] = [];
        for await (const piece of request) pieces.push(piece as Buffer);
        let body: Json = {};
        try {
            body = pieces.length > 0 ? JSON.parse(Buffer.concat(pieces).toString()) as Json : {};
        } catch {
            body = {};
        }
        const line = `${request.method} ${url.pathname}`;
        const answer = ([status, content]: Reply): void => {
            // The client may have stopped waiting, as GARM does with a poll when a scale set is taken away.
            if (response.destroyed) return;
            const data = content === null ? "" : JSON.stringify(content);
            response.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) }).end(data);
        };

        for (const [name, call] of Object.entries(CONTRACT) as [Name, Call][]) {
            const found = call.path.exec(url.pathname);
            if (call.method !== request.method || found === null) continue;
            this.calls.push(line);
            if (!this.allowed(call.who, request.headers.authorization ?? "")) {
                this.refused.push(`${line}: not the credential of ${call.who}`);
                return answer([401, { message: "Bad credentials" }]);
            }
            return answer(await this.answerTo(name, found.groups ?? {}, Object.fromEntries(url.searchParams), body, request));
        }
        this.unknown.push(line);
        answer([404, { message: "Not Found: this call is not in the contract of the fake" }]);
    }

    private async answerTo(name: Name, found: Record<string, string>, query: Record<string, string>, body: Json, request: IncomingMessage): Promise<Reply> {
        const notFound: Reply = [404, { message: "Not Found" }];
        if (found.org !== undefined && found.org !== this.organization) return notFound;
        const scaleSet = found.set === undefined ? undefined : this.scaleSets.get(Number(found.set));
        if (found.set !== undefined && scaleSet === undefined) return notFound;

        switch (name) {
            case "accessToken": {
                if (Number(found.installation) !== this.installationId) return notFound;
                const token = `ghs_fake${randomUUID().replaceAll("-", "")}`;
                this.installationTokens.add(token);
                return [201, { token, expires_at: iso(3600), permissions: { organization_self_hosted_runners: "write", metadata: "read" } }];
            }
            case "rateLimit": {
                const core = { limit: 15000, remaining: 14999, reset: Math.floor(Date.now() / 1000) + 3600, used: 1 };
                return [200, { resources: { core }, rate: core }];
            }
            case "downloads": {
                const filename = `actions-runner-linux-x64-${this.runnerVersion}.tar.gz`;
                return [200, [{ os: "linux", architecture: "x64", filename, download_url: `https://github.com/actions/runner/releases/download/v${this.runnerVersion}/${filename}` }]];
            }
            case "runnerGroups": {
                const groups = [...this.runnerGroups].map(([id, group]) => ({ id, name: group, default: id === 1, visibility: id === 1 ? "all" : "private", allows_public_repositories: false }));
                return [200, { total_count: groups.length, runner_groups: groups }];
            }
            case "runners":
                return [200, { total_count: 0, runners: [] }];
            case "registrationToken": {
                const token = `FAKEREG${randomUUID().replaceAll("-", "").toUpperCase()}`;
                this.registrationTokens.add(token);
                return [201, { token, expires_at: iso(3600) }];
            }
            case "runnerRegistration": {
                if (!String(body.url ?? "").replace(/\/+$/, "").endsWith(`/${this.organization}`)) return notFound;
                const token = unsignedJwt("admin", 3600);
                this.adminTokens.add(token);
                return [200, { url: `${this.address}/_services/actions/`, token }];
            }
            case "groupByName": {
                const groups = [...this.runnerGroups].filter(([, group]) => group === (query.groupName ?? group)).map(([id, group]) => ({ id, name: group, isDefaultGroup: id === 1, size: 0 }));
                return [200, { count: groups.length, value: groups }];
            }
            case "listScaleSets": {
                const sets = [...this.scaleSets.values()].filter((each) => (query.name ?? each.name) === each.name && Number(query.runnerGroupId ?? each.runnerGroupId) === each.runnerGroupId).map((each) => this.scaleSet(each));
                return [200, { count: sets.length, value: sets }];
            }
            case "createScaleSet": {
                const group = Number(body.runnerGroupId || 1);
                if (!this.runnerGroups.has(group)) return [404, { message: "the runner group does not exist" }];
                if ([...this.scaleSets.values()].some((each) => each.name === body.name && each.runnerGroupId === group)) return [409, { message: "a scale set of this name is in the runner group already" }];
                const made = { ...body, id: this.id(), runnerGroupId: group, runnerGroupName: this.runnerGroups.get(group), createdOn: iso(0), enabled: true };
                this.scaleSets.set(made.id, made);
                return [200, this.scaleSet(made)];
            }
            case "getScaleSet":
                return [200, this.scaleSet(scaleSet!)];
            case "updateScaleSet": {
                for (const [key, value] of Object.entries(body)) if (key !== "id" && key !== "statistics") scaleSet![key] = value;
                return [200, this.scaleSet(scaleSet!)];
            }
            case "deleteScaleSet":
                this.scaleSets.delete(scaleSet!.id);
                return [204, null];
            case "createSession": {
                if ([...this.sessions.values()].some((each) => each.set === scaleSet!.id)) return [409, { message: "the scale set has a session already" }];
                const sessionId = randomUUID();
                const session = { sessionId, ownerName: body.ownerName ?? "", set: scaleSet!.id, messageQueueUrl: `${this.address}/_queue/${scaleSet!.id}/${sessionId}` };
                this.sessions.set(sessionId, session);
                return [200, this.session(session)];
            }
            case "refreshSession": {
                const session = this.sessions.get(found.session!);
                return session ? [200, this.session(session)] : notFound;
            }
            case "deleteSession":
                return this.sessions.delete(found.session!) ? [204, null] : notFound;
            case "jitConfig": {
                const runnerName = String(body.name ?? "");
                if (runnerName === "" || this.runnerNames().includes(runnerName)) return [409, { message: "a runner of this name exists already" }];
                const runner = { id: this.id(), name: runnerName, os: "linux", runnerScaleSetId: scaleSet!.id, runnerGroupId: scaleSet!.runnerGroupId, runnerGroupName: scaleSet!.runnerGroupName,
                    createdOn: iso(0), version: this.runnerVersion, enabled: true, ephemeral: true, status: "offline", provisioningState: "Provisioned", busy: false, labels: [] };
                this.runners.set(runner.id, runner);
                return [200, { runner, encodedJITConfig: this.inventedJitConfig(runner) }];
            }
            case "acquireJobs":
                return [200, { count: 0, value: [] }];
            case "listAgents": {
                const runners = [...this.runners.values()].filter((each) => (query.agentName ?? each.name) === each.name);
                return [200, { count: runners.length, value: runners }];
            }
            case "getAgent": {
                const runner = this.runners.get(Number(found.runner));
                return runner ? [200, runner] : notFound;
            }
            case "deleteAgent":
                return this.runners.delete(Number(found.runner)) ? [204, null] : notFound;
            case "poll": {
                if (!this.sessions.has(found.session!)) return notFound;
                if (request.headers["x-scalesetmaxcapacity"] === undefined) this.refused.push("GET /_queue: no X-ScaleSetMaxCapacity");
                const last = Number(query.lastMessageId ?? 0);
                const deadline = Date.now() + HOLD_SECONDS * 1000;
                for (;;) {
                    const next = this.messages.find((each) => each.messageId > last);
                    if (next) return [200, next];
                    const remaining = deadline - Date.now();
                    if (remaining <= 0) return [202, null];
                    await new Promise<void>((resolve) => {
                        const timer = setTimeout(resolve, remaining);
                        this.waiting.push(() => {
                            clearTimeout(timer);
                            resolve();
                        });
                    });
                }
            }
            case "acknowledge":
                this.messages = this.messages.filter((each) => each.messageId !== Number(found.message));
                return [204, null];
        }
    }

    /** Three files of the runner agent, encoded as GitHub encodes them. They are INVENTED: the address is one where
     *  nothing listens, and the key opens nothing. This is where the fake stops. */
    private inventedJitConfig(runner: Json): string {
        const nowhere = "http://127.0.0.1:9/";
        const files = {
            ".runner": { agentId: runner.id, agentName: runner.name, poolId: 1, poolName: "Default", ephemeral: true, serverUrl: nowhere, gitHubUrl: `${nowhere}${this.organization}`, workFolder: "_work" },
            ".credentials": { scheme: "OAuth", data: { clientId: randomUUID(), authorizationUrl: nowhere, requireFipsCryptography: "False" } },
            ".credentials_rsaparams": { invented: "this key opens nothing" },
        };
        return Buffer.from(JSON.stringify(Object.fromEntries(Object.entries(files).map(([name, content]) => [name, Buffer.from(JSON.stringify(content)).toString("base64")])))).toString("base64");
    }
}
