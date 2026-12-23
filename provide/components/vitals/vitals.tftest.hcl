mock_provider "cloudflare" {}

override_module {
  target  = module.online
  outputs = { zone_id = "zone", records = [] }
}

variables {
  owner   = "cocreiamo/example"
  name    = "example.com"
  enabled = true
}

run "gives_the_site_its_host" {
  command = plan
  assert {
    condition     = cloudflare_workers_route.this["vitals.example.com"].pattern == "vitals.example.com/*" && cloudflare_dns_record.this["vitals.example.com"].proxied
    error_message = "The host goes through Cloudflare to the service."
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
