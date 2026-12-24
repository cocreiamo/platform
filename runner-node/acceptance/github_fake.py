"""A fake of GitHub, for GARM in scale set mode. It is the written contract of how we believe GitHub behaves.

It answers exactly the calls that GARM v0.2.2 makes to register an organization and a scale set, to listen for
jobs, to make a just-in-time runner and to remove one that is left behind. Each call is in CONTRACT below with the belief behind it and
where the belief was read. A call that is not in CONTRACT is answered 404 and kept in `unknown`: the acceptance test
fails on it, because GARM then does something that this contract does not describe.

Where it stops, on purpose. The runner agent in the job VM talks to the Actions service with a protocol that
GitHub does not publish. This fake does not speak it, and a guess would prove nothing. So the just-in-time
configuration that the fake returns is invented: the agent starts, and cannot open a session. What the fake proves
ends at "GARM asks the provider for a VM, the VM appears, and it disappears when the job is over". That a real job
runs is proven by the canary workflow, on the real GitHub.

What it cannot check: the permissions of the GitHub App, the plan of the organization, and whether a runner group
exists. Those are of the real GitHub alone.

Only the standard library and `openssl`, so that it runs on a node that has nothing else.
"""

from __future__ import annotations

import base64
import json
import re
import subprocess
import tempfile
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

# How long the queue holds a poll that has no message. GitHub holds about 50 seconds (actions/scaleset README:
# "above the ~50 second hold"). The fake holds less, so that a test is not slow; the client cannot tell.
HOLD_SECONDS = 5

# Each call that the fake answers: method, path, who may call it, and the belief with its source.
# GARM: https://github.com/cloudbase/garm/tree/v0.2.2/util/github/scalesets (the file is named in each line).
# SCALESET: https://github.com/actions/scaleset/blob/v0.5.0/README.md
# REST: https://docs.github.com/en/rest
CONTRACT = [
    ("POST", r"/api/v3/app/installations/(?P<installation>\d+)/access_tokens", "app",
     "An App signs a JWT with its private key and gets a token of one installation that ends in one hour. "
     "REST, Apps: 'Create an installation access token for an app'. On a server that is not github.com the API is "
     "under /api/v3: GARM's `github endpoint create --api-base-url`."),
    ("GET", r"/api/v3/rate_limit", "installation",
     "REST: 'Get rate limit status for the authenticated user'. GARM reads it for every credential (doc/credentials.md, "
     "'Rate limit usage reservation')."),
    ("GET", r"/api/v3/orgs/(?P<org>[\w.-]+)/actions/runners/downloads", "installation",
     "REST, Self-hosted runners: 'List runner applications for an organization': one entry per system, with "
     "`filename` and `download_url`. GARM gives it to the VM, which downloads the agent only when the image has not "
     "that version already (garm-provider-common, the install template: /opt/cache/actions-runner/<version>)."),
    ("GET", r"/api/v3/orgs/(?P<org>[\w.-]+)/actions/runners", "installation",
     "REST, Self-hosted runners: 'List self-hosted runners for an organization'. GARM compares it with its own list."),
    ("GET", r"/api/v3/orgs/(?P<org>[\w.-]+)/actions/runner-groups", "installation",
     "REST, Self-hosted runner groups: 'List self-hosted runner groups for an organization'. GARM finds the number "
     "of the group that a scale set names (util/github/client.go: getOrganizationRunnerGroupIDByName). A group "
     "that is not there is an error, at the registration: the group is made first."),
    ("POST", r"/api/v3/orgs/(?P<org>[\w.-]+)/actions/runners/registration-token", "installation",
     "REST, Self-hosted runners: 'Create a registration token for an organization': it ends in one hour. It needs "
     "the organization permission 'Self-hosted runners: write'. GARM token.go: CreateEntityRegistrationToken."),
    ("POST", r"/api/v3/actions/runner-registration", "registration",
     "The registration token is exchanged for the address of the Actions service of the organization and a token "
     "for it. The call is on the API address (api.github.com, or /api/v3 elsewhere). Not in the REST reference: read in GARM token.go (getActionServiceInfo: 'Authorization: RemoteAuth "
     "<token>', body {url, runner_event: register}) and SCALESET: 'The client automatically exchanges credentials "
     "for a registration token + admin token'."),
    ("GET", r"/_services/actions/_apis/runtime/runnergroups/?", "admin",
     "A runner group is found by its name (?groupName=). GARM scalesets.go: GetRunnerGroupByName. Docs, runner "
     "scale sets: 'runner scale sets can belong to only one runner group at a time'."),
    ("GET", r"/_services/actions/_apis/runtime/runnerscalesets", "admin",
     "Scale sets are listed, or found by ?runnerGroupId=&name=. GARM scalesets.go."),
    ("POST", r"/_services/actions/_apis/runtime/runnerscalesets", "admin",
     "A scale set is created with a name that is unique in its runner group. GARM scalesets.go: "
     "CreateRunnerScaleSet. SCALESET: 'Create a Runner Scale Set with a name'."),
    ("GET", r"/_services/actions/_apis/runtime/runnerscalesets/(?P<set>\d+)", "admin",
     "GARM scalesets.go: GetRunnerScaleSetByID."),
    ("PATCH", r"/_services/actions/_apis/runtime/runnerscalesets/(?P<set>\d+)", "admin",
     "GARM scalesets.go: UpdateRunnerScaleSet."),
    ("DELETE", r"/_services/actions/_apis/runtime/runnerscalesets/(?P<set>\d+)", "admin",
     "GARM scalesets.go: DeleteRunnerScaleSet expects 204."),
    ("POST", r"/_services/actions/_apis/runtime/runnerscalesets/(?P<set>\d+)/sessions", "admin",
     "One listener at a time opens a session, and gets the address of the queue and a token for it. GARM "
     "message_sessions.go: CreateMessageSession. SCALESET: 'Start a message session and poll for scaling events'."),
    ("PATCH", r"/_services/actions/_apis/runtime/runnerscalesets/(?P<set>\d+)/sessions/(?P<session>[\w-]+)", "admin",
     "The token of the queue is refreshed before it ends. GARM message_sessions.go: Refresh."),
    ("DELETE", r"/_services/actions/_apis/runtime/runnerscalesets/(?P<set>\d+)/sessions/(?P<session>[\w-]+)", "admin",
     "GARM message_sessions.go: DeleteMessageSession."),
    ("POST", r"/_services/actions/_apis/runtime/runnerscalesets/(?P<set>\d+)/generatejitconfig", "admin",
     "A runner that takes one job is made by name: the answer holds the runner and its configuration, encoded. "
     "GARM runners.go: GenerateJitRunnerConfig. SCALESET: 'Call GenerateJitRunnerConfig to get a JIT config for a "
     "new runner'. Docs, secure use: 'These self-hosted runners perform at most one job before being automatically "
     "removed'."),
    ("POST", r"/_services/actions/_apis/runtime/runnerscalesets/(?P<set>\d+)/acquirejobs", "admin",
     "GARM jobs.go: AcquireJobs, for jobs that a message calls available."),
    ("GET", r"/_services/actions/_apis/distributedtask/pools/0/agents", "admin",
     "The runners of the organization, or one by ?agentName=. GARM runners.go: ListAllRunners, GetRunnerByName."),
    ("GET", r"/_services/actions/_apis/distributedtask/pools/0/agents/(?P<runner>\d+)", "admin",
     "GARM runners.go: GetRunner."),
    ("DELETE", r"/_services/actions/_apis/distributedtask/pools/0/agents/(?P<runner>\d+)", "admin",
     "GARM runners.go: RemoveRunner. GARM removes the runner at GitHub before it deletes the VM."),
    ("GET", r"/_queue/(?P<set>\d+)/(?P<session>[\w-]+)", "queue",
     "A long poll: 200 with one message, or 202 with nothing after the hold. The client sends "
     "X-ScaleSetMaxCapacity. Each message carries `statistics`, and SCALESET says to scale on "
     "'statistics.TotalAssignedJobs', not on the job messages. GARM message_sessions.go: GetMessage."),
    ("DELETE", r"/_queue/(?P<set>\d+)/(?P<session>[\w-]+)/(?P<message>\d+)", "queue",
     "A message is acknowledged by deleting it. GARM message_sessions.go: DeleteMessage."),
]


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def _unsigned_jwt(subject: str, seconds: int) -> str:
    """A token in the form of a JWT. GARM reads the expiry of the tokens of the Actions service without verifying
    them (params/github.go: 'We can't verify its signature. We do need the expiration date')."""
    header = _b64url(json.dumps({"alg": "none", "typ": "JWT"}).encode())
    claims = _b64url(json.dumps({"sub": subject, "exp": int(time.time()) + seconds, "jti": uuid.uuid4().hex}).encode())
    return f"{header}.{claims}.{_b64url(b'fake')}"


def _iso(seconds_from_now: int) -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() + seconds_from_now))


class GitHubFake:
    """The state of the fake GitHub, and the two things a test tells it: a job is assigned, a job is over."""

    def __init__(self, app_id: int, installation_id: int, organization: str, app_public_key_pem: str,
                 runner_group: str, runner_version: str):
        self.app_id = app_id
        self.installation_id = installation_id
        self.organization = organization
        self.app_public_key_pem = app_public_key_pem
        self.runner_groups = {1: "Default", 2: runner_group}
        self.runner_version = runner_version
        self.lock = threading.Condition()
        self.installation_tokens: set[str] = set()
        self.registration_tokens: set[str] = set()
        self.admin_tokens: set[str] = set()
        self.scale_sets: dict[int, dict] = {}
        self.sessions: dict[str, dict] = {}
        self.runners: dict[int, dict] = {}
        self.messages: list[dict] = []
        self.assigned = 0
        self.next_id = 1
        self.calls: list[str] = []
        self.unknown: list[str] = []
        self.refused: list[str] = []
        self.server: ThreadingHTTPServer | None = None
        self.address = ""

    # --- what a test does -------------------------------------------------------------------------------------

    def start(self) -> str:
        fake = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *_):  # the calls are kept in fake.calls instead
                pass

            def _serve(self):
                fake.handle(self)

            do_GET = do_POST = do_PATCH = do_DELETE = do_PUT = _serve

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.server.daemon_threads = True
        self.address = f"http://127.0.0.1:{self.server.server_address[1]}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        return self.address

    def stop(self) -> None:
        if self.server is not None:
            self.server.shutdown()
            self.server.server_close()

    def assign_job(self) -> int:
        """GitHub assigns a job to the scale set: one more runner is needed."""
        with self.lock:
            request = self._id()
            self.assigned += 1
            self._message([{"messageType": "JobAssigned", "runnerRequestId": request, "jobId": f"job-{request}",
                            "ownerName": self.organization, "repositoryName": "example-repository",
                            "jobDisplayName": "acceptance", "eventName": "push", "queueTime": _iso(0),
                            "scaleSetAssignTime": _iso(0)}])
            return request

    def complete_job(self, request: int, runner_name: str) -> None:
        """The job is over: GitHub says which runner ran it, and one runner fewer is needed.

        A belief, not something GARM asks for: GitHub itself forgets a runner made with a just-in-time
        configuration when its one job is over (Actions documentation, "ephemeral runners"). GARM v0.2.2 counts on
        it: at this message it only destroys the VM (workers/scaleset/scaleset_helper.go, HandleJobsCompleted).
        """
        with self.lock:
            runner = next((each for each in self.runners.values() if each["name"] == runner_name), None)
            self.assigned -= 1
            if runner:
                del self.runners[runner["id"]]
            self._message([{"messageType": "JobCompleted", "runnerRequestId": request, "jobId": f"job-{request}",
                            "ownerName": self.organization, "repositoryName": "example-repository",
                            "jobDisplayName": "acceptance", "eventName": "push", "result": "succeeded",
                            "finishTime": _iso(0), "runnerName": runner_name,
                            "runnerId": runner["id"] if runner else 0}])

    def runner_names(self) -> list[str]:
        with self.lock:
            return [each["name"] for each in self.runners.values()]

    # --- the state --------------------------------------------------------------------------------------------

    def _id(self) -> int:
        self.next_id += 1
        return self.next_id

    def _statistics(self) -> dict:
        return {"totalAvailableJobs": 0, "totalAcquiredJobs": 0, "totalAssignedJobs": self.assigned,
                "totalRunningJobs": 0, "totalRegisteredRunners": len(self.runners), "totalBusyRunners": 0,
                "totalIdleRunners": len(self.runners)}

    def _message(self, jobs: list[dict]) -> None:
        self.messages.append({"messageId": self._id(), "messageType": "RunnerScaleSetJobMessages",
                              "body": json.dumps(jobs), "statistics": self._statistics()})
        self.lock.notify_all()

    def _scale_set(self, scale_set: dict) -> dict:
        return {**scale_set, "statistics": self._statistics()}

    def _session(self, session: dict) -> dict:
        session["messageQueueAccessToken"] = _unsigned_jwt("queue", 3600)
        return {**session, "runnerScaleSet": self._scale_set(self.scale_sets[session["set"]]), "statistics": self._statistics()}

    # --- who is calling ---------------------------------------------------------------------------------------

    def _app_jwt_is_ours(self, token: str) -> bool:
        """GitHub accepts a JWT that the private key of the App signed (RS256), whose issuer is the App. REST,
        'Generating a JSON Web Token (JWT) for a GitHub App'."""
        try:
            signed, _, signature = token.rpartition(".")
            claims = json.loads(base64.urlsafe_b64decode(signed.split(".")[1] + "=="))
            if str(claims.get("iss")) != str(self.app_id) or claims.get("exp", 0) < time.time():
                return False
            with tempfile.TemporaryDirectory() as folder:
                for name, content in (("key.pem", self.app_public_key_pem.encode()), ("signed", signed.encode()),
                                      ("signature", base64.urlsafe_b64decode(signature + "=="))):
                    with open(f"{folder}/{name}", "wb") as file:
                        file.write(content)
                verified = subprocess.run(["openssl", "dgst", "-sha256", "-verify", f"{folder}/key.pem", "-signature",
                                           f"{folder}/signature", f"{folder}/signed"], capture_output=True, check=False)
            return verified.returncode == 0
        except (ValueError, KeyError, IndexError, OSError):
            return False

    def _allowed(self, who: str, authorization: str) -> bool:
        scheme, _, token = authorization.partition(" ")
        if who == "app":
            return scheme == "Bearer" and self._app_jwt_is_ours(token)
        if who == "installation":
            return scheme.lower() in ("bearer", "token") and token in self.installation_tokens
        if who == "registration":
            return scheme == "RemoteAuth" and token in self.registration_tokens
        if who == "admin":
            return scheme == "Bearer" and token in self.admin_tokens
        if who == "queue":
            return scheme == "Bearer" and any(token == each.get("messageQueueAccessToken") for each in self.sessions.values())
        return False

    # --- the calls --------------------------------------------------------------------------------------------

    def handle(self, request: BaseHTTPRequestHandler) -> None:
        url = urlparse(request.path)
        query = {key: values[0] for key, values in parse_qs(url.query).items()}
        length = int(request.headers.get("Content-Length") or 0)
        raw = request.rfile.read(length) if length else b""
        try:
            body = json.loads(raw) if raw else {}
        except ValueError:
            body = {}
        line = f"{request.command} {url.path}"

        for method, pattern, who, _belief in CONTRACT:
            found = re.fullmatch(pattern, url.path)
            if method != request.command or found is None:
                continue
            with self.lock:
                self.calls.append(line)
                if not self._allowed(who, request.headers.get("Authorization", "")):
                    self.refused.append(f"{line}: not the credential of {who}")
                    return self._answer(request, 401, {"message": "Bad credentials"})
            status, answer = self._do(method, pattern, found.groupdict(), query, body, request)
            return self._answer(request, status, answer)

        with self.lock:
            self.unknown.append(line)
        return self._answer(request, 404, {"message": "Not Found: this call is not in the contract of the fake"})

    @staticmethod
    def _answer(request: BaseHTTPRequestHandler, status: int, answer) -> None:
        data = b"" if answer is None else json.dumps(answer).encode()
        try:
            request.send_response(status)
            request.send_header("Content-Type", "application/json")
            request.send_header("Content-Length", str(len(data)))
            request.end_headers()
            request.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass  # the client stopped waiting, as GARM does with a poll when a scale set is taken away

    def _do(self, method, pattern, found, query, body, request):
        route = f"{method} {pattern}"
        base = "/_services/actions/_apis"

        if "access_tokens" in pattern:
            if int(found["installation"]) != self.installation_id:
                return 404, {"message": "Not Found"}
            with self.lock:
                token = f"ghs_fake{uuid.uuid4().hex}"
                self.installation_tokens.add(token)
            return 201, {"token": token, "expires_at": _iso(3600),
                         "permissions": {"organization_self_hosted_runners": "write", "metadata": "read"}}

        if pattern.endswith("/rate_limit"):
            core = {"limit": 15000, "remaining": 14999, "reset": int(time.time()) + 3600, "used": 1}
            return 200, {"resources": {"core": core}, "rate": core}

        if "org" in found and found["org"] != self.organization:
            return 404, {"message": "Not Found"}

        if pattern.endswith("/actions/runners/downloads"):
            name = f"actions-runner-linux-x64-{self.runner_version}.tar.gz"
            return 200, [{"os": "linux", "architecture": "x64", "filename": name,
                          "download_url": f"https://github.com/actions/runner/releases/download/v{self.runner_version}/{name}"}]

        if pattern.endswith("/actions/runner-groups"):
            groups = [{"id": id, "name": name, "default": id == 1, "visibility": "all" if id == 1 else "private",
                       "allows_public_repositories": False} for id, name in self.runner_groups.items()]
            return 200, {"total_count": len(groups), "runner_groups": groups}

        if pattern.endswith("/actions/runners"):
            return 200, {"total_count": 0, "runners": []}

        if pattern.endswith("/registration-token"):
            with self.lock:
                token = f"FAKEREG{uuid.uuid4().hex.upper()}"
                self.registration_tokens.add(token)
            return 201, {"token": token, "expires_at": _iso(3600)}

        if pattern.endswith("/actions/runner-registration"):
            if not str(body.get("url", "")).rstrip("/").endswith(f"/{self.organization}"):
                return 404, {"message": "Not Found"}
            with self.lock:
                token = _unsigned_jwt("admin", 3600)
                self.admin_tokens.add(token)
            return 200, {"url": f"{self.address}/_services/actions/", "token": token}

        with self.lock:
            if route == f"GET {base}/runtime/runnergroups/?":
                groups = [{"id": id, "name": name, "isDefaultGroup": id == 1, "size": 0}
                          for id, name in self.runner_groups.items() if name == query.get("groupName", name)]
                return 200, {"count": len(groups), "value": groups}

            if route == f"GET {base}/runtime/runnerscalesets":
                sets = [self._scale_set(each) for each in self.scale_sets.values()
                        if query.get("name", each["name"]) == each["name"]
                        and int(query.get("runnerGroupId", each["runnerGroupId"])) == each["runnerGroupId"]]
                return 200, {"count": len(sets), "value": sets}

            if route == f"POST {base}/runtime/runnerscalesets":
                group = int(body.get("runnerGroupId") or 1)
                if group not in self.runner_groups:
                    return 404, {"message": "the runner group does not exist"}
                if any(each["name"] == body.get("name") and each["runnerGroupId"] == group for each in self.scale_sets.values()):
                    return 409, {"message": "a scale set of this name is in the runner group already"}
                scale_set = {**body, "id": self._id(), "runnerGroupId": group, "runnerGroupName": self.runner_groups[group],
                             "createdOn": _iso(0), "enabled": True}
                self.scale_sets[scale_set["id"]] = scale_set
                return 200, self._scale_set(scale_set)

            scale_set = self.scale_sets.get(int(found["set"])) if "set" in found else None
            if "set" in found and scale_set is None:
                return 404, {"message": "Not Found"}

            if route == f"GET {base}/runtime/runnerscalesets/(?P<set>\\d+)":
                return 200, self._scale_set(scale_set)

            if route == f"PATCH {base}/runtime/runnerscalesets/(?P<set>\\d+)":
                scale_set.update({key: value for key, value in body.items() if key not in ("id", "statistics")})
                return 200, self._scale_set(scale_set)

            if route == f"DELETE {base}/runtime/runnerscalesets/(?P<set>\\d+)":
                del self.scale_sets[scale_set["id"]]
                return 204, None

            if route == f"POST {base}/runtime/runnerscalesets/(?P<set>\\d+)/sessions":
                if any(each["set"] == scale_set["id"] for each in self.sessions.values()):
                    return 409, {"message": "the scale set has a session already"}
                session = {"sessionId": str(uuid.uuid4()), "ownerName": body.get("ownerName", ""), "set": scale_set["id"]}
                session["messageQueueUrl"] = f"{self.address}/_queue/{scale_set['id']}/{session['sessionId']}"
                self.sessions[session["sessionId"]] = session
                return 200, self._session(session)

            if "sessions/(?P<session>" in pattern:
                session = self.sessions.get(found["session"])
                if session is None:
                    return 404, {"message": "Not Found"}
                if method == "PATCH":
                    return 200, self._session(session)
                del self.sessions[found["session"]]
                return 204, None

            if pattern.endswith("/generatejitconfig"):
                name = body.get("name", "")
                if not name or any(each["name"] == name for each in self.runners.values()):
                    return 409, {"message": "a runner of this name exists already"}
                runner = {"id": self._id(), "name": name, "os": "linux", "runnerScaleSetId": scale_set["id"],
                          "runnerGroupId": scale_set["runnerGroupId"], "runnerGroupName": scale_set["runnerGroupName"],
                          "createdOn": _iso(0), "version": self.runner_version, "enabled": True, "ephemeral": True,
                          "status": "offline", "provisioningState": "Provisioned", "busy": False, "labels": []}
                self.runners[runner["id"]] = runner
                return 200, {"runner": runner, "encodedJITConfig": self._invented_jit_config(runner)}

            if pattern.endswith("/acquirejobs"):
                return 200, {"count": 0, "value": []}

            if route == f"GET {base}/distributedtask/pools/0/agents":
                runners = [each for each in self.runners.values() if query.get("agentName", each["name"]) == each["name"]]
                return 200, {"count": len(runners), "value": runners}

            if "agents/(?P<runner>" in pattern:
                runner = self.runners.get(int(found["runner"]))
                if runner is None:
                    return 404, {"message": "Not Found"}
                if method == "GET":
                    return 200, runner
                del self.runners[runner["id"]]
                return 204, None

            if route == "GET /_queue/(?P<set>\\d+)/(?P<session>[\\w-]+)":
                if found["session"] not in self.sessions:
                    return 404, {"message": "Not Found"}
                if request.headers.get("X-ScaleSetMaxCapacity") is None:
                    self.refused.append("GET /_queue: no X-ScaleSetMaxCapacity")
                last = int(query.get("lastMessageId", 0))
                deadline = time.time() + HOLD_SECONDS
                while True:
                    waiting = [each for each in self.messages if each["messageId"] > last]
                    if waiting:
                        return 200, waiting[0]
                    remaining = deadline - time.time()
                    if remaining <= 0:
                        return 202, None
                    self.lock.wait(remaining)

            if route.startswith("DELETE /_queue/"):
                self.messages = [each for each in self.messages if each["messageId"] != int(found["message"])]
                return 204, None

        return 500, {"message": f"the fake lists {route} in its contract and does not answer it"}

    def _invented_jit_config(self, runner: dict) -> str:
        """Three files of the runner agent, encoded as GitHub encodes them. They are INVENTED: the address is one
        where nothing listens, and the key opens nothing. This is where the fake stops."""
        nowhere = "http://127.0.0.1:9/"
        files = {
            ".runner": {"agentId": runner["id"], "agentName": runner["name"], "poolId": 1, "poolName": "Default",
                        "ephemeral": True, "serverUrl": nowhere, "gitHubUrl": f"{nowhere}{self.organization}",
                        "workFolder": "_work"},
            ".credentials": {"scheme": "OAuth", "data": {"clientId": str(uuid.uuid4()), "authorizationUrl": nowhere,
                                                         "requireFipsCryptography": "False"}},
            ".credentials_rsaparams": {"invented": "this key opens nothing"},
        }
        return base64.b64encode(json.dumps(
            {name: base64.b64encode(json.dumps(content).encode()).decode() for name, content in files.items()}).encode()).decode()
