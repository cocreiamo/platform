# What is in Cloudflare now. It only reads.
terraform {
  required_providers {
    cloudflare = { source = "cloudflare/cloudflare" }
  }
}

variable "name" {
  type = string
}

data "cloudflare_zones" "this" {
  name = var.name
}

data "cloudflare_dns_records" "this" {
  count   = length(data.cloudflare_zones.this.result) == 1 ? 1 : 0
  zone_id = data.cloudflare_zones.this.result[0].id
}

output "zone_id" {
  description = "Null when the credential does not see the domain."
  value       = one(data.cloudflare_zones.this.result[*].id)
}

output "records" {
  value = [for record in flatten(data.cloudflare_dns_records.this[*].result) : {
    id      = record.id
    name    = record.name
    type    = record.type
    content = record.content
    comment = record.comment == null ? "" : record.comment
    # Cloudflare writes it by itself, for example for the address of a Worker.
    automatic = try(jsondecode(record.meta).read_only, false) == true
  }]
}
