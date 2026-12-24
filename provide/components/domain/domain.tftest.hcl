mock_provider "cloudflare" {}

override_module {
  target  = module.online
  outputs = { zone_id = "zone", records = [] }
}

# The first run of a new repository, unless a run says otherwise: nothing is online, and its state holds nothing.
variables {
  repository      = "42"
  repository_name = "cocreiamo/example"
  held            = []
  name            = "example.com"
  records = {
    shop = { host = "shop", type = "CNAME", content = "shops.example.net" }
    mail = { type = "TXT", content = "v=spf1 -all" }
  }
}

run "writes_the_name_and_the_number_of_the_repository_on_each_record" {
  command = plan
  assert {
    condition     = cloudflare_dns_record.this["shop"].name == "shop.example.com" && cloudflare_dns_record.this["mail"].name == "example.com"
    error_message = "The host goes before the domain, and @ is the domain."
  }
  assert {
    condition     = cloudflare_dns_record.this["shop"].comment == "Managed by cocreiamo/example (repository 42)"
    error_message = "Each record says whose it is: the name of today for people, and the number that a repository keeps when it is renamed."
  }
}

# The number is the repository. A name in its place would make the record of nobody at the next rename.
run "refuses_the_name_of_a_repository_in_place_of_its_number" {
  command = plan
  variables {
    repository = "cocreiamo/example"
  }
  expect_failures = [var.repository]
}

run "refuses_a_name_that_is_not_the_one_github_gives" {
  command = plan
  variables {
    repository_name = "example"
  }
  expect_failures = [var.repository_name]
}

# Cloudflare keeps 100 characters of a comment on its free plan: a mark cut short would differ at every plan.
run "refuses_a_name_too_long_for_a_comment" {
  command = plan
  variables {
    repository_name = "cocreiamo/${format("%070d", 0)}"
  }
  expect_failures = [var.repository_name]
}

run "refuses_a_domain_that_is_not_given" {
  command = plan
  override_module {
    target  = module.online
    outputs = { zone_id = null, records = [] }
  }
  expect_failures = [cloudflare_dns_record.this["shop"], cloudflare_dns_record.this["mail"]]
}

# Whose a record is, the state says: a record that carries a mark and is not in the state of this repository is of
# another one, however the mark is written: any comment that starts with "Managed by ". Until 2026-12 a mark gave
# the name alone. Not even the mark of this repository, letter for letter, is enough: a comment can be written by anybody.
run "refuses_a_record_of_another_repository" {
  command = plan
  variables {
    records = {
      shop = { host = "shop", type = "CNAME", content = "shops.example.net", existing = true }
      blog = { host = "blog", type = "CNAME", content = "blogs.example.net", existing = true }
      docs = { host = "docs", type = "CNAME", content = "docs.example.net" }
      news = { host = "news", type = "CNAME", content = "news.example.net" }
    }
    held = ["9"]
  }
  override_module {
    target = module.online
    outputs = { zone_id = "zone", records = [
      { id = "1", name = "shop.example.com", type = "CNAME", content = "other.example.net", comment = "Managed by cocreiamo/other", automatic = false },
      { id = "2", name = "blog.example.com", type = "CNAME", content = "blogs.example.net", comment = "Managed by repository 7", automatic = false },
      { id = "3", name = "docs.example.com", type = "CNAME", content = "docs.example.net", comment = "Managed by cocreiamo/example (repository 42)", automatic = false },
      { id = "4", name = "news.example.com", type = "CNAME", content = "news.example.net", comment = "Managed by cocreiamo/example (repository 7)", automatic = false },
    ] }
  }
  expect_failures = [cloudflare_dns_record.this["shop"], cloudflare_dns_record.this["blog"], cloudflare_dns_record.this["docs"], cloudflare_dns_record.this["news"]]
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
