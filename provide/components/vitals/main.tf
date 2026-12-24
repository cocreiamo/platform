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
  description = "The number of the repository that asks, written on the record. Its name is not known here: a repository can be renamed, and keeps its number."
  validation {
    condition     = can(regex("^[0-9]+$", var.repository))
    error_message = "The repository is named by its number, which GitHub never changes."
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
  mark   = "Managed by repository ${var.repository}"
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
