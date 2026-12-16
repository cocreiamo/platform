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
    outputs = { zone_id = "zone", records = [{ id = "1", name = "shop.example.com", type = "CNAME", content = "other.example.net", comment = "Managed by cocreiamo/other", automatic = false }] }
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
    outputs = { zone_id = "zone", records = [{ id = "1", name = "shop.example.com", type = "CNAME", content = "shops.example.net", comment = "", automatic = false }] }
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

run "writes_the_mail_of_a_domain" {
  command = plan
  variables {
    records = {
      mail  = { type = "MX", content = "mx1.example.net", priority = 1 }
      spare = { type = "MX", content = "mx2.example.net", priority = 5 }
      key   = { host = "key._domainkey", type = "TXT", content = format("%0300d", 0) }
    }
  }
  # One server more, made by hand for another reason, is not in the way.
  override_module {
    target  = module.online
    outputs = { zone_id = "zone", records = [{ id = "1", name = "example.com", type = "MX", content = "mx3.example.net", comment = "", automatic = false }] }
  }
  expect_failures = [check.every_record_is_declared]
  assert {
    condition     = cloudflare_dns_record.this["mail"].priority == 1 && cloudflare_dns_record.this["spare"].priority == 5
    error_message = "Each server keeps its priority."
  }
  assert {
    condition     = cloudflare_dns_record.this["key"].content == "\"${format("%0255d", 0)}\" \"${format("%045d", 0)}\""
    error_message = "A long text goes in pieces."
  }
}

run "recognizes_a_long_text_written_in_pieces" {
  command = plan
  variables {
    records = { key = { host = "key", type = "TXT", content = "first second" } }
  }
  override_module {
    target  = module.online
    outputs = { zone_id = "zone", records = [{ id = "1", name = "key.example.com", type = "TXT", content = "\"first \" \"second\"", comment = "", automatic = false }] }
  }
  expect_failures = [cloudflare_dns_record.this["key"]]
}

run "says_nothing_of_what_others_declare_or_cloudflare_writes" {
  command = plan
  override_module {
    target = module.online
    outputs = { zone_id = "zone", records = [
      { id = "1", name = "example.com", type = "AAAA", content = "100::", comment = "", automatic = true },
      { id = "2", name = "blog.example.com", type = "CNAME", content = "blogs.example.net", comment = "Managed by cocreiamo/blog", automatic = false },
    ] }
  }
}
