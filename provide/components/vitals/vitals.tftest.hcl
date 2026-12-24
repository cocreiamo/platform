mock_provider "cloudflare" {}

override_module {
  target  = module.online
  outputs = { zone_id = "zone", records = [] }
}

variables {
  repository      = "42"
  repository_name = "cocreiamo/example"
  held            = []
  name            = "example.com"
  enabled         = true
}

run "gives_the_site_its_host" {
  command = plan
  assert {
    condition     = cloudflare_workers_route.this["vitals.example.com"].pattern == "vitals.example.com/*" && cloudflare_dns_record.this["vitals.example.com"].proxied
    error_message = "The host goes through Cloudflare to the service."
  }
  assert {
    condition     = cloudflare_dns_record.this["vitals.example.com"].comment == "Managed by cocreiamo/example (repository 42)"
    error_message = "The record says whose it is: the name of today for people, and the number that a repository keeps when it is renamed."
  }
}

run "makes_nothing_when_not_asked" {
  command = plan
  variables {
    enabled = false
  }
  assert {
    condition     = length(cloudflare_workers_route.this) == 0 && length(cloudflare_dns_record.this) == 0
    error_message = "Without vitals there is no host."
  }
}

run "refuses_a_host_that_is_taken" {
  command = plan
  override_module {
    target  = module.online
    outputs = { zone_id = "zone", records = [{ id = "1", name = "vitals.example.com", type = "A", content = "192.0.2.1", comment = "", automatic = false }] }
  }
  expect_failures = [cloudflare_dns_record.this["vitals.example.com"]]
}

# As for the records of a domain: the state says whose the host is, and the comment is not read for it. It may still
# name the repository as it was called before a rename (learnt on 2026-12-24, see ../domain/rename.tftest.hcl).
run "keeps_its_host_after_a_rename" {
  command = plan
  variables {
    held = ["1"]
  }
  override_module {
    target  = module.online
    outputs = { zone_id = "zone", records = [{ id = "1", name = "vitals.example.com", type = "AAAA", content = "100::", comment = "Managed by cocreiamo/example-as-it-was-called (repository 42)", automatic = false }] }
  }
  assert {
    condition     = cloudflare_dns_record.this["vitals.example.com"].comment == "Managed by cocreiamo/example (repository 42)"
    error_message = "The comment is brought to the name of today."
  }
}

run "refuses_a_host_of_another_repository" {
  command = plan
  override_module {
    target  = module.online
    outputs = { zone_id = "zone", records = [{ id = "1", name = "vitals.example.com", type = "AAAA", content = "100::", comment = "Managed by cocreiamo/example (repository 7)", automatic = false }] }
  }
  expect_failures = [cloudflare_dns_record.this["vitals.example.com"]]
}
