# The host of a site where services/vitals takes the speed and the errors of its pages.
terraform {
  required_version = "~> 1.13"
  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.0"
    }
  }
}

variable "repository" {
  type        = string
  description = "The number of the repository that asks. It is the repository: a repository can be renamed, and keeps its number."
  validation {
    condition     = can(regex("^[0-9]+$", var.repository))
    error_message = "The repository is named by its number, which GitHub never changes."
  }
}

variable "repository_name" {
  type        = string
  description = "What the repository is called today, with its owner: cocreiamo/example. Written on the record for the people who read it, beside the number. Nothing is decided by it."
  validation {
    condition     = can(regex("^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$", var.repository_name))
    error_message = "The name of the repository is written as GitHub gives it: owner/name."
  }
  validation {
    # Cloudflare keeps 100 characters of a comment on its free plan.
    condition     = length("Managed by ${var.repository_name} (repository ${var.repository})") <= 100
    error_message = "The name of the repository is too long for the comment of a record: the mark must fit in 100 characters."
  }
}

variable "held" {
  type        = set(string)
  description = "The ids of what the state of this repository holds for this component, read before the plan. A record among them is of this repository, whatever its comment says."
}

variable "name" {
  type        = string
  description = "The domain, for example example.com."
}

variable "enabled" {
  type = bool
}

locals {
  host   = "vitals.${var.name}"
  # As in ../domain: for people, with the name of today beside the number. The state says whose the host is.
  mark   = "Managed by ${var.repository_name} (repository ${var.repository})"
  wanted = var.enabled ? { (local.host) = true } : {}
}

module "online" {
  source = "../domain/online"
  name   = var.name
}

# A route, not a custom domain: its permission covers the domain of the client, the other one every Worker of the account.
resource "cloudflare_workers_route" "this" {
  for_each = local.wanted
  zone_id  = module.online.zone_id
  pattern  = "${each.key}/*"
  script   = "vitals"
}

# A route needs a name on the network. The address is never reached: the Worker answers before.
resource "cloudflare_dns_record" "this" {
  for_each = local.wanted
  zone_id  = module.online.zone_id
  name     = each.key
  type     = "AAAA"
  content  = "100::"
  ttl      = 1
  proxied  = true
  comment  = local.mark

  lifecycle {
    precondition {
      condition     = module.online.zone_id != null
      error_message = "The domain ${var.name} is not yours, or is not in Cloudflare yet."
    }
    precondition {
      condition     = alltrue([for found in module.online.records : contains(var.held, found.id) if found.name == each.key])
      error_message = "${each.key} is already used for something else."
    }
  }
}
