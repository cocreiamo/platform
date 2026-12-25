# The image of a job: the job Verify runs in it, and the other jobs that run commands will, on a runner of GitHub and on the runner of an
# organization alike. The runner brings a new machine with Docker; this image brings everything else.
#
# It holds the packages of Ubuntu that job-image/packages lists, git from the PPA of its maintainers, mise, and every
# tool of the mise.lock of the platform. No file of the repository, no secret, no tool of one project: a project installs its own tools with mise
# when its job runs. It is public, so anybody can read all of it.
#
# The same commit builds the same content: the base is named by its digest, the packages come from the snapshot of
# Ubuntu of one date, git from the snapshot of its PPA of the same date, mise is checked against its checksum, and each tool against the checksum in mise.lock.
# Renovate proposes a newer digest of the base. The date of the snapshot is moved by a person.
#
# Built from the root of the repository: mise run job-image:build. README.md, "The image of a job".
FROM ubuntu:24.04@sha256:541f4bc68ba6724c7bbf055e3f8e9fd1be134f690a5521a22e7904249ed82f09

# A date of https://snapshot.ubuntu.com: every package is the version that Ubuntu had then.
ARG SNAPSHOT=20261220T000000Z
# The version that .github/actions/mise/action.yml names, and the sha256 of this file in SHASUMS256.txt of its release.
ARG MISE_VERSION=2026.12.10
ARG MISE_SHA256=9de5b9bcd0b7e06762581ec0294a6b3bca49da30833a63256287a6ef87572470

# The snapshot answers over https alone, and the base has no certificates before this step installs them. So apt
# does not check who answers, here and nowhere else: it checks every package against the signature of Ubuntu, whose
# key the base holds, as it does over plain http.
#
# git is the one of https://launchpad.net/~git-core/+archive/ubuntu/ppa, "Git stable releases", which a runner of
# GitHub has too: Ubuntu 24.04 stays at git 2.43, and Copybara needs 2.44 (job-image/packages). apt takes the newer
# of the two by itself, reads the PPA at the same date, and checks it against git-core.asc, the key that Launchpad
# names for that PPA (fingerprint F911 AB18 4317 630C 5997 0973 E363 C90F 8F1B 6217). The source goes away with the
# snapshot: nothing in the image points at an archive without a date.
RUN --mount=type=bind,source=job-image/packages,target=/tmp/packages \
    --mount=type=bind,source=job-image/git-core.asc,target=/tmp/git-core.asc \
    printf 'APT::Snapshot "%s";\nAcquire::https::Verify-Peer "false";\n' "$SNAPSHOT" > /etc/apt/apt.conf.d/50snapshot && \
    printf 'Types: deb\nURIs: https://ppa.launchpadcontent.net/git-core/ppa/ubuntu\nSuites: noble\nComponents: main\nSigned-By: /tmp/git-core.asc\n' > /etc/apt/sources.list.d/git-core.sources && \
    apt-get update && \
    DEBIAN_FRONTEND=noninteractive apt-get install --yes --no-install-recommends $(sed -n 's/^\([a-z0-9][a-z0-9.+-]*\): .*/\1/p' /tmp/packages) && \
    rm -rf /var/lib/apt/lists/* /etc/apt/apt.conf.d/50snapshot /etc/apt/sources.list.d/git-core.sources

# The runner checks the repository out as its own user and starts the job in the container as root, so git sees a
# folder of somebody else and refuses to read it. The container holds one checkout, of the job, and is thrown away.
RUN git config --system --add safe.directory '*'

ADD --checksum=sha256:${MISE_SHA256} --chmod=755 https://github.com/jdx/mise/releases/download/v${MISE_VERSION}/mise-v${MISE_VERSION}-linux-x64 /usr/local/bin/mise

# The runner gives a job in a container another HOME, so the tools are in a folder that does not depend on it.
ENV MISE_DATA_DIR=/opt/mise

# Every tool of the platform, and only as mise.lock records it. No tool is named: a new one is here on its first day.
RUN --mount=type=bind,source=mise.toml,target=/platform/mise.toml \
    --mount=type=bind,source=mise.lock,target=/platform/mise.lock \
    --mount=type=bind,source=.mise/locks,target=/platform/.mise/locks \
    export MISE_TRUSTED_CONFIG_PATHS=/platform MISE_YES=1 && \
    MISE_LOCKED=1 mise install --cd /platform && \
    rm -rf /root/.cache /opt/mise/downloads /tmp/*

# What ties the package to its repository on GitHub.
LABEL org.opencontainers.image.source=https://github.com/cocreiamo/platform
