# The DNS records of a domain that we already administer. The domain itself is only read: no plan can delete it.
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
  description = "The repository that asks, written on each record: nobody else may change it."
}

variable "name" {
  type        = string
  description = "The domain, for example example.com."
}

variable "records" {
  description = "The records, each under a name of your choice."
  type = map(object({
    host    = optional(string, "@")
    type    = string
    content = string
    ttl     = optional(number, 1)
    proxied = optional(bool, false)
    # Only for MX.
    priority = optional(number)
    # The record is in Cloudflare already, made by hand: take it over as it is.
    existing = optional(bool, false)
  }))
  default = {}
}

locals {
  mark = "Managed by ${var.owner}"
  records = { for key, record in var.records : key => merge(record, {
    fqdn = record.host == "@" ? var.name : "${record.host}.${var.name}"
    # A text goes between quotes, in pieces of 255 characters at most: the keys of the mail are longer.
    written = record.type == "TXT" ? join(" ", [for piece in regexall(".{1,255}", record.content) : "\"${piece}\""]) : record.content
  }) }
  online = { for key, record in local.records : key => [
    for found in module.online.records : found
    if found.name == record.fqdn && found.type == record.type && (!contains(["TXT", "MX"], record.type) || trim(replace(found.content, "\" \"", ""), "\"") == record.content)
  ] }
}

locals {
  declared = [for found in flatten(values(local.online)) : found.id]
  undeclared = sort([for found in module.online.records : "${found.type} ${found.name}"
  if !found.automatic && !startswith(found.comment, "Managed by ") && !contains(local.declared, found.id)])
}

module "online" {
  source = "./online"
  name   = var.name
}

import {
  # Once taken over it carries the mark, and there is nothing left to import.
  for_each = { for key, record in local.records : key => local.online[key][0].id
  if record.existing && length(local.online[key]) == 1 && !startswith(local.online[key][0].comment, "Managed by ") }
  to = cloudflare_dns_record.this[each.key]
  id = "${module.online.zone_id}/${each.value}"
}

resource "cloudflare_dns_record" "this" {
  for_each = local.records
  zone_id  = module.online.zone_id
  name     = each.value.fqdn
  type     = each.value.type
  content  = each.value.written
  priority = each.value.priority
  ttl      = each.value.ttl
  proxied  = each.value.proxied
  comment  = local.mark

  lifecycle {
    precondition {
      condition     = module.online.zone_id != null
      error_message = "The domain ${var.name} is not yours, or is not in Cloudflare yet."
    }
    precondition {
      condition     = alltrue([for found in local.online[each.key] : found.comment == local.mark || (each.value.existing && !startswith(found.comment, "Managed by "))])
      error_message = "The record ${each.value.type} ${each.value.fqdn} exists already and is not of ${var.owner}. If it was made by hand and you want to take it over, add `existing: true`."
    }
    precondition {
      condition     = !each.value.existing || length(local.online[each.key]) == 1
      error_message = "`existing: true` needs exactly one record ${each.value.type} ${each.value.fqdn} in Cloudflare; found ${length(local.online[each.key])}."
    }
  }
}

# A warning on the plan, not an error: the record may be of somebody who has not declared it yet.
check "every_record_is_declared" {
  assert {
    condition     = length(local.undeclared) == 0
    error_message = "In Cloudflare, but in no resources.yaml: ${join(", ", local.undeclared)}."
  }
}
