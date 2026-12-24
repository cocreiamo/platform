# What a repository made stays its own when the repository gets another name.
#
# Learnt on 2026-12-24: a mark used to name the repository, and a record was of the repository only when its comment
# was that mark. A repository was renamed, and its next plan refused every one of its own records as "not of" it.
# Its state had never moved: it is kept under the number of the repository, which a rename does not change. So the
# state says whose a record is, and the comment is not read for it.
#
# The mark still gives the name, beside the number, for the people who read a record. So a rename costs one plan
# that writes the new name on each record, as it is: these runs prove that it is that and nothing more.
mock_provider "cloudflare" {
  # Cloudflare gives each record an id; here each gets the one that the runs below expect to find online.
  override_resource {
    target = cloudflare_dns_record.this["shop"]
    values = { id = "1" }
  }
  override_resource {
    target = cloudflare_dns_record.this["mail"]
    values = { id = "2" }
  }
}

override_module {
  target  = module.online
  outputs = { zone_id = "zone", records = [] }
}

variables {
  repository      = "42"
  repository_name = "cocreiamo/example-as-it-was-called"
  held            = []
  name            = "example.com"
  records = {
    shop = { host = "shop", type = "CNAME", content = "shops.example.net" }
    mail = { type = "TXT", content = "v=spf1 -all" }
  }
}

run "makes_its_records" {
  command = apply
}

# From here on the state holds both records, as provide.ts would read it, and the repository has another name. The
# records are online with the marks of before: one as this run wrote it, with the old name beside the number; one as
# it was written until 2026-12, with the old name alone. One was taken over from a person, and still says
# `existing: true`.
run "keeps_its_records_after_a_rename" {
  command = plan
  variables {
    repository_name = "cocreiamo/example"
    held            = ["1", "2"]
    records = {
      shop = { host = "shop", type = "CNAME", content = "shops.example.net", existing = true }
      mail = { type = "TXT", content = "v=spf1 -all" }
    }
  }
  override_module {
    target = module.online
    outputs = { zone_id = "zone", records = [
      { id = "1", name = "shop.example.com", type = "CNAME", content = "shops.example.net", comment = "Managed by cocreiamo/example-as-it-was-called (repository 42)", automatic = false },
      { id = "2", name = "example.com", type = "TXT", content = "\"v=spf1 -all\"", comment = "Managed by cocreiamo/example-as-it-was-called", automatic = false },
    ] }
  }
  # An id that the plan knows is the id of the record that is there: one made again would get its id at the apply.
  assert {
    condition     = cloudflare_dns_record.this["shop"].id == "1" && cloudflare_dns_record.this["mail"].id == "2"
    error_message = "A record of the repository is kept, never deleted and made again: the mail and the sites must not stop."
  }
  assert {
    condition     = alltrue([for record in cloudflare_dns_record.this : record.comment == "Managed by cocreiamo/example (repository 42)"])
    error_message = "The comment is brought to the name of today, on the record as it is."
  }
}

# The same two records, when the state does not hold them, are of somebody else: the name in a mark opens nothing.
run "refuses_them_without_the_state" {
  command = plan
  override_module {
    target = module.online
    outputs = { zone_id = "zone", records = [
      { id = "1", name = "shop.example.com", type = "CNAME", content = "shops.example.net", comment = "Managed by cocreiamo/example-as-it-was-called (repository 42)", automatic = false },
      { id = "2", name = "example.com", type = "TXT", content = "\"v=spf1 -all\"", comment = "Managed by cocreiamo/example-as-it-was-called", automatic = false },
    ] }
  }
  expect_failures = [cloudflare_dns_record.this["shop"], cloudflare_dns_record.this["mail"]]
}
