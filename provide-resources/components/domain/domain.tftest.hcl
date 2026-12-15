mock_provider "cloudflare" {}

override_module {
  target  = module.online
  outputs = { zone_id = "zone", records = [] }
}

variables {
  owner = "cocreiamo/example"
  name  = "example.com"
  records = {
    shop = { host = "shop", type = "CNAME", content = "shops.example.net" }
    mail = { type = "TXT", content = "v=spf1 -all" }
  }
}

run "writes_the_owner_on_each_record" {
  command = plan
  assert {
    condition     = cloudflare_dns_record.this["shop"].name == "shop.example.com" && cloudflare_dns_record.this["mail"].name == "example.com"
    error_message = "The host goes before the domain, and @ is the domain."
  }
  assert {
    condition     = cloudflare_dns_record.this["shop"].comment == "Managed by cocreiamo/example"
    error_message = "Each record says whose it is."
  }
}

run "refuses_a_domain_that_is_not_given" {
  command = plan
  override_module {
    target  = module.online
    outputs = { zone_id = null, records = [] }
  }
  expect_failures = [cloudflare_dns_record.this["shop"], cloudflare_dns_record.this["mail"]]
}

run "refuses_a_record_of_another_repository" {
  command = plan
  variables {
    records = { shop = { host = "shop", type = "CNAME", content = "shops.example.net", existing = true } }
  }
  override_module {
    target  = module.online
    outputs = { zone_id = "zone", records = [{ id = "1", name = "shop.example.com", type = "CNAME", content = "other.example.net", comment = "Managed by cocreiamo/other" }] }
  }
  expect_failures = [cloudflare_dns_record.this["shop"]]
}

run "refuses_a_record_made_by_hand_unless_told" {
  command = plan
  variables {
    records = { shop = { host = "shop", type = "CNAME", content = "shops.example.net" } }
  }
  override_module {
    target  = module.online
    outputs = { zone_id = "zone", records = [{ id = "1", name = "shop.example.com", type = "CNAME", content = "shops.example.net", comment = "" }] }
  }
  expect_failures = [cloudflare_dns_record.this["shop"]]
}

run "refuses_to_take_over_what_is_not_there" {
  command = plan
  variables {
    records = { shop = { host = "shop", type = "CNAME", content = "shops.example.net", existing = true } }
  }
  expect_failures = [cloudflare_dns_record.this["shop"]]
}
