# The host of a site where receive-browser-telemetry takes the speed and the errors of its pages.
terraform {
  required_version = "~> 1.13"
  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.0"
    }
  }
}

variable "owner" {
  type        = string
  description = "The repository that asks, written on the record."
}

variable "name" {
  type        = string
  description = "The domain, for example example.com."
}

variable "enabled" {
  type = bool
}

locals {
  host   = "faro.${var.name}"
  mark   = "Managed by ${var.owner}"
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
  script   = "browser-telemetry"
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
      condition     = alltrue([for found in module.online.records : found.comment == local.mark if found.name == each.key])
      error_message = "${each.key} is already used for something else."
    }
  }
}
