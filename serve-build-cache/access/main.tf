# The host of the build cache for people, build-cache.cocreiamo.com, and the Access application in front of it.
# It is applied with the other shared resources of Cloudflare, by a person: cocreiamo/organization, cloudflare/, calls it
# as a module at a release of the platform (`mise run apply cloudflare` there). The Worker is serve-build-cache/.
#
# The founder's choices (22 Dec 2026): a session of 24 hours; the sign-in the Access organization already has (Google,
# its only identity provider apart from the one-time code by e-mail, which is for clients); every person of the
# organization reads the cache of every repository.
terraform {
  required_version = "~> 1.13"
  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.0"
    }
  }
}

variable "account_id" {
  type = string
}

variable "domain" {
  type        = string
  description = "The domain of the host, in this account."
  default     = "cocreiamo.com"
}

variable "people" {
  type        = string
  description = "The e-mail domain of who may read: the people of the organization, signed in with Google."
  default     = "cocreiamo.com"
}

locals {
  host = "build-cache.${var.domain}"
  mark = "Managed by cocreiamo/platform, serve-build-cache/access"
}

module "online" {
  source = "../../provide-resources/components/domain/online"
  name   = var.domain
}

data "cloudflare_zero_trust_access_identity_providers" "all" {
  account_id = var.account_id
}

locals {
  google = [for provider in data.cloudflare_zero_trust_access_identity_providers.all.result : provider.id if provider.type == "google"]
}

# A route, not a custom domain: the deploy of the Worker then needs no permission on the zone (as receive-browser-telemetry).
resource "cloudflare_workers_route" "this" {
  zone_id = module.online.zone_id
  pattern = "${local.host}/*"
  script  = "build-cache"
}

# A route needs a name on the network. The address is never reached: the Worker answers before.
resource "cloudflare_dns_record" "this" {
  zone_id = module.online.zone_id
  name    = local.host
  type    = "AAAA"
  content = "100::"
  ttl     = 1
  proxied = true
  comment = local.mark

  lifecycle {
    precondition {
      condition     = module.online.zone_id != null
      error_message = "The domain ${var.domain} is not in this account."
    }
    precondition {
      condition     = alltrue([for found in module.online.records : found.comment == local.mark if found.name == local.host])
      error_message = "${local.host} is already used for something else."
    }
  }
}

resource "cloudflare_zero_trust_access_application" "this" {
  account_id                = var.account_id
  name                      = "build-cache"
  domain                    = local.host
  type                      = "self_hosted"
  session_duration          = "24h"
  allowed_idps              = local.google
  auto_redirect_to_identity = true
  app_launcher_visible      = false
  policies = [{
    name       = "people of ${var.people}"
    decision   = "allow"
    precedence = 1
    include    = [{ email_domain = { domain = var.people } }]
  }]

  lifecycle {
    precondition {
      condition     = length(local.google) == 1
      error_message = "Access needs one sign-in with Google, the one the organization has."
    }
  }
}

output "application" {
  description = "The tag (aud) of the application: ACCESS_APPLICATION of serve-build-cache/wrangler.jsonc."
  value       = cloudflare_zero_trust_access_application.this.aud
}
