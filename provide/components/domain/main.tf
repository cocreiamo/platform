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
  description = "What the repository is called today, with its owner: cocreiamo/example. Written on each record for the people who read it, beside the number. Nothing is decided by it."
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
  # For people who read the records, and for the other repositories, which refuse a record that carries any mark:
  # a comment that starts with "Managed by ". It does not decide whose a record is: the state does. The name is the one
  # of today, so that a person recognises the owner; after a rename the next plan writes the new one on each record.
  mark = "Managed by ${var.repository_name} (repository ${var.repository})"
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
  # Once taken over it is in the state, and there is nothing left to import.
  for_each = { for key, record in local.records : key => local.online[key][0].id
  if record.existing && length(local.online[key]) == 1 && !contains(var.held, local.online[key][0].id) && !startswith(local.online[key][0].comment, "Managed by ") }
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
    # A record is of this repository when its state holds it, and of nobody when it carries no mark. The comment of
    # a record that the state holds is not read: it may still name the repository as it was called before.
    precondition {
      condition     = alltrue([for found in local.online[each.key] : contains(var.held, found.id) || (each.value.existing && !startswith(found.comment, "Managed by "))])
      error_message = "The record ${each.value.type} ${each.value.fqdn} exists already and is not of this repository. If it was made by hand and you want to take it over, add `existing: true`."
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
